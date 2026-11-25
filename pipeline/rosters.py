"""Named ballots, stored packed: a roster of voters and 2 bits per voter.

A vote's named ballots used to be one ``ballot`` row each (718,000 rows and
about 115 MB in November 2026, half of it indexes). Most of that repeats: in
Eduskunta the same 199 or 200 members vote on every question of a session,
under the same names and parties, for months at a time. So the voters and
their choices are stored apart:

- ``roster``: one ordered list of voters, shared by every vote of a body
  that had exactly those voters (same printed name, party and source person
  id). ``key`` is a hash of the list (``roster_key``), so a new vote finds
  its roster again.
- ``roster_member``: one row per voter on a roster, at ``position`` 0, 1,
  2, ...: the name as printed, party, the source's person id, and the
  person it was linked to (``person_id``, ``match``; pipeline/people.py).
  When vote extraction picked the person from the body's reference roster
  (pipeline/extract_votes.py), the roster is made with that person already
  set (match ``roster``), and the person is part of the roster's key, so a
  vote whose voters were picked differently never shares it.
- ``vote.roster_id`` and ``vote.choices``: the roster, and each voter's
  choice in roster order packed 2 bits each (``pack_choices``): 0 yes, 1
  no, 2 blank, 3 absent. Voter ``i`` is in byte ``i // 4``, bits
  ``2 * (i % 4)`` and up (the low bits first). A 200-member vote is 50
  bytes.

``ballot`` is a view that unpacks them into the old shape, one row per voter
per vote (vote_id, position, name, party, person_external_id, person_id,
match, choice), so reading code, the Supabase API and SQL users see named
ballots as before. Writes go to the tables: ``save_ballots`` here, the
linking in people.py.

The SQL migration (supabase/migrations/20261125120000_pack_ballots.sql)
packs existing rows with the same key and bit layout, so a vote written
after it finds the rosters it made.
"""

from __future__ import annotations

import hashlib
from collections.abc import Iterable, Sequence

from .db import Connection

CHOICES = ("yes", "no", "blank", "absent")
CODE = {c: i for i, c in enumerate(CHOICES)}


def pack_choices(choices: Sequence[str]) -> bytes:
    """['yes', 'no', 'absent'] -> b'\\x34': 2 bits per choice, low bits first."""
    out = bytearray((len(choices) + 3) // 4)
    for i, choice in enumerate(choices):
        out[i // 4] |= CODE[choice] << (2 * (i % 4))
    return bytes(out)


def unpack_choices(data: bytes | memoryview | None, n: int) -> list[str]:
    """The first ``n`` choices of a packed value."""
    data = bytes(data or b"")
    return [CHOICES[(data[i // 4] >> (2 * (i % 4))) & 3] for i in range(n)]


# (name, party, person_external_id) or, when extraction picked the person
# from the reference roster, (name, party, person_external_id, person id).
Member = tuple[str, str | None, str | None] | tuple[str, str | None, str | None, int | None]


def _person(m: Member) -> int | None:
    return m[3] if len(m) > 3 else None  # type: ignore[misc]


def sort_members(members: Iterable[Member]) -> list[Member]:
    """Roster order: by source person id, then name, as code points (the
    migration sorts the same way, with COLLATE "C"). A fixed order lets two
    votes with the same voters share a roster whatever order the source
    listed them in."""
    return sorted(members, key=lambda m: (m[2] or "", m[0], m[1] or "", _person(m) or 0))


def roster_key(members: Sequence[Member]) -> str:
    """md5 of the sorted members, each 'external id US name US party', joined
    by RS. A member with a picked person adds 'US person id', so rosters
    without one keep the keys the migration gave them."""
    text = "\x1e".join(
        f"{m[2] or ''}\x1f{m[0]}\x1f{m[1] or ''}"
        + (f"\x1f{_person(m)}" if _person(m) is not None else "")
        for m in members
    )
    return hashlib.md5(text.encode()).hexdigest()


def vote_body(db: Connection, vote_id: int) -> int:
    return db.execute(
        "SELECT m.body_id FROM vote v JOIN agenda_item ai ON ai.id = v.agenda_item_id"
        " JOIN meeting m ON m.id = ai.meeting_id WHERE v.id = ?",
        (vote_id,),
    ).fetchone()[0]


def find_or_make_roster(db: Connection, body_id: int, members: Sequence[Member]) -> int:
    """The id of the body's roster with exactly these (sorted) members."""
    key = roster_key(members)
    row = db.execute(
        "SELECT id FROM roster WHERE body_id = ? AND key = ? ORDER BY id LIMIT 1", (body_id, key)
    ).fetchone()
    if row:
        return row[0]
    roster_id = db.execute(
        "INSERT INTO roster (body_id, key, size) VALUES (?, ?, ?) RETURNING id",
        (body_id, key, len(members)),
    ).fetchone()[0]
    db.executemany(
        "INSERT INTO roster_member (roster_id, position, name, party, person_external_id,"
        " person_id, match) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [
            (roster_id, i, m[0], m[1], m[2], _person(m), "roster" if _person(m) else None)
            for i, m in enumerate(members)
        ],
    )
    return roster_id


def save_ballots(
    db: Connection,
    vote_id: int,
    ballots: Iterable[
        tuple[str, str | None, str | None, str]
        | tuple[str, str | None, str | None, str, int | None]
    ],
) -> None:
    """Store a vote's named ballots, (name, party, person_external_id, choice)
    each, optionally followed by the person id extraction picked, replacing
    what it had. No ballots clears both columns. Does not commit."""
    rows = sorted(
        ballots, key=lambda b: (b[2] or "", b[0], b[1] or "", (b[4] if len(b) > 4 else 0) or 0)
    )
    if not rows:
        db.execute("UPDATE vote SET roster_id = NULL, choices = NULL WHERE id = ?", (vote_id,))
        return
    members: list[Member] = [
        (b[0], b[1], b[2], b[4]) if len(b) > 4 and b[4] is not None else (b[0], b[1], b[2])
        for b in rows
    ]
    roster_id = find_or_make_roster(db, vote_body(db, vote_id), members)
    db.execute(
        "UPDATE vote SET roster_id = ?, choices = ? WHERE id = ?",
        (roster_id, pack_choices([b[3] for b in rows]), vote_id),
    )


def prune(db: Connection) -> int:
    """Delete rosters no vote uses any more (after a vote was replaced or
    deleted). Returns how many. Does not commit."""
    unused = [
        r[0]
        for r in db.execute(
            "SELECT r.id FROM roster r WHERE NOT EXISTS"
            " (SELECT 1 FROM vote v WHERE v.roster_id = r.id)"
        ).fetchall()
    ]
    for roster_id in unused:
        db.execute("DELETE FROM roster_member WHERE roster_id = ?", (roster_id,))
        db.execute("DELETE FROM roster WHERE id = ?", (roster_id,))
    return len(unused)


# --- schema (SQLite; Postgres is in supabase/migrations/) --------------------------------

SQLITE_TABLES = """
CREATE TABLE IF NOT EXISTS roster (
  id INTEGER PRIMARY KEY,
  body_id INTEGER NOT NULL REFERENCES body(id),
  key TEXT NOT NULL,               -- rosters.roster_key of the members
  size INTEGER NOT NULL            -- number of members
);
CREATE INDEX IF NOT EXISTS roster_key ON roster(body_id, key);
CREATE TABLE IF NOT EXISTS roster_member (
  roster_id INTEGER NOT NULL REFERENCES roster(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,       -- 0, 1, 2, ...: the voter's 2 bits in vote.choices
  name TEXT NOT NULL,              -- as printed in the source
  party TEXT,                      -- abbreviation as printed (Eduskunta: 'kok', 'sd', ...)
  person_external_id TEXT,         -- Eduskunta henkilönumero; NULL for councils
  person_id INTEGER,               -- person.id, filled by pipeline/people.py
  -- how person_id was found: 'identifier' (source's person id), 'exact' or
  -- 'alias' (name), 'family' (family name alone, unique in the body),
  -- 'roster' (vote extraction picked it from the body's reference roster),
  -- 'new' (no match: a person was created); NULL = not linked yet
  match TEXT,
  PRIMARY KEY (roster_id, position)
);
CREATE INDEX IF NOT EXISTS roster_member_person ON roster_member(person_id);
CREATE INDEX IF NOT EXISTS roster_member_external ON roster_member(person_external_id);
"""

# The choice of voter ``position`` from ``choices``. SQLite has no function
# that reads one byte of a blob as a number, so the byte goes through hex().
_HEX = "'0123456789ABCDEF'"
_BYTE = "hex(substr(v.choices, m.position / 4 + 1, 1))"
_SQLITE_BYTE = (
    f"((instr({_HEX}, substr({_BYTE}, 1, 1)) - 1) * 16 + instr({_HEX}, substr({_BYTE}, 2, 1)) - 1)"
)
SQLITE_VIEW = f"""
CREATE VIEW IF NOT EXISTS ballot AS
SELECT v.id AS vote_id, m.position, m.name, m.party, m.person_external_id, m.person_id, m.match,
       CASE ({_SQLITE_BYTE} >> (2 * (m.position % 4))) & 3
         WHEN 0 THEN 'yes' WHEN 1 THEN 'no' WHEN 2 THEN 'blank' ELSE 'absent' END AS choice
  FROM vote v JOIN roster_member m ON m.roster_id = v.roster_id;
"""


def migrate_sqlite(db: Connection) -> int:
    """Move an old SQLite file's ``ballot`` table into rosters and create the
    view. Returns the number of votes packed. Does not commit."""
    db.executescript(SQLITE_TABLES)
    kind = db.execute("SELECT type FROM sqlite_master WHERE name = 'ballot'").fetchone()
    packed = 0
    if kind and kind[0] == "table":
        votes = [r[0] for r in db.execute("SELECT DISTINCT vote_id FROM ballot").fetchall()]
        for vote_id in votes:
            rows = db.execute(
                "SELECT name, party, person_external_id, choice, person_id, match FROM ballot"
                " WHERE vote_id = ?",
                (vote_id,),
            ).fetchall()
            save_ballots(db, vote_id, [(r[0], r[1], r[2], r[3]) for r in rows])
            roster_id = db.execute(
                "SELECT roster_id FROM vote WHERE id = ?", (vote_id,)
            ).fetchone()[0]
            for name, party, ext, _, person_id, match in rows:
                if person_id is not None:
                    db.execute(
                        "UPDATE roster_member SET person_id = ?, match = ? WHERE roster_id = ?"
                        " AND name = ? AND party IS ? AND person_external_id IS ?"
                        " AND person_id IS NULL",
                        (person_id, match, roster_id, name, party, ext),
                    )
            packed += 1
        db.execute("DROP TABLE ballot")
    db.executescript(SQLITE_VIEW)
    return packed
