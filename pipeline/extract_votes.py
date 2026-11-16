"""Build step 3: structured vote records from vote-candidate agenda items.

For each item the step 2 filter flagged (``agenda_item.vote_candidate = 1``)
the item text and the text of its matching attachments are put into one
prompt, sent to a backend (``pipeline/llm_backends.py``), and the reply is
checked against the output contract and the validation rules
(``pipeline/vote_schema.py``). Results go to three tables in the same SQLite
file:

``vote_extraction``
    One row per agenda item: status, the hash of the input, backend, model,
    prompt version and cache key. This is the provenance record and the queue.
``extracted_vote`` / ``extracted_ballot``
    One row per vote found, and one per named ballot. Each vote has its own
    ``status`` (``ok`` or ``needs_review``) and list of problems. These are
    step 3 output; step 5 loads the checked ones into ``vote`` and ``ballot``.
``llm_cache``
    Every reply that parsed, keyed by backend, model, prompt version, schema
    and the full prompt. A repeat run with the same input never calls the
    backend again, so nothing is billed twice.

An item is skipped when its last extraction used the same input and prompt
version, unless its status is listed in ``redo`` or ``force`` is set. Even
then, the cache answers if backend and model are unchanged.

Item statuses: ``ok`` (every vote passed, so each is ``valid``), ``needs_review`` (at least one
vote failed a check), ``no_votes`` (the model found none), ``invalid_output``
(reply was not valid JSON for the contract), ``error`` (the backend failed),
``too_long`` (input over ``max_chars``; not sent).
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import logging
import sqlite3
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from pathlib import Path

from .llm_backends import Backend, BackendError, LLMRequest
from .vote_schema import OutputError, check_vote, parse_output, schema_sha

log = logging.getLogger(__name__)

PROMPT_VERSION = "votes-v1"
DEFAULT_MAX_CHARS = 60_000

SCHEMA = """
CREATE TABLE IF NOT EXISTS llm_cache (
  key TEXT PRIMARY KEY,
  backend TEXT NOT NULL,          -- cache id, e.g. 'codex:default', 'rules:v1'
  prompt_version TEXT NOT NULL,
  prompt_sha256 TEXT NOT NULL,
  response TEXT NOT NULL,
  duration_s REAL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vote_extraction (
  agenda_item_id INTEGER PRIMARY KEY REFERENCES agenda_item(id),
  -- 'ok' | 'needs_review' | 'no_votes' | 'invalid_output' | 'error' | 'too_long'
  status TEXT NOT NULL,
  votes INTEGER NOT NULL DEFAULT 0,
  input_sha256 TEXT NOT NULL,
  input_document_ids TEXT NOT NULL,   -- JSON list: the item's document, then attachments
  input_chars INTEGER NOT NULL,
  backend TEXT NOT NULL,
  model TEXT,
  prompt_version TEXT NOT NULL,
  cache_key TEXT,
  from_cache INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  extracted_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS extracted_vote (
  id INTEGER PRIMARY KEY,
  agenda_item_id INTEGER NOT NULL REFERENCES agenda_item(id),
  seq INTEGER NOT NULL,               -- order within the item, from 1
  question TEXT NOT NULL,
  yes_means TEXT,
  no_means TEXT,
  stated_yes INTEGER,
  stated_no INTEGER,
  stated_blank INTEGER,
  stated_absent INTEGER,
  ballot_count INTEGER NOT NULL,
  source_quote TEXT NOT NULL,
  status TEXT NOT NULL,               -- 'valid' | 'needs_review'
  problems TEXT NOT NULL,             -- JSON list of failed checks
  backend TEXT NOT NULL,
  model TEXT,
  prompt_version TEXT NOT NULL,
  cache_key TEXT NOT NULL,
  extracted_at TEXT NOT NULL,
  UNIQUE (agenda_item_id, seq)
);
CREATE TABLE IF NOT EXISTS extracted_ballot (
  vote_id INTEGER NOT NULL REFERENCES extracted_vote(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  name TEXT NOT NULL,
  choice TEXT NOT NULL,               -- 'yes' | 'no' | 'blank' | 'absent'
  PRIMARY KEY (vote_id, ordinal)
);
"""

PROMPT = """\
You read the minutes of a Finnish public body (a municipal or wellbeing-county
council or board). The text below is one agenda item (§), followed by the text
of any attachments that look like vote lists. It is in Finnish or Swedish.

Find every vote (äänestys / omröstning) recorded in it and return them as JSON
matching the given schema. Do not run commands or read files; everything you
need is below.

Rules:
- One entry in "votes" per vote actually held. A proposal that is only
  mentioned, or a decision made without a vote (yksimielisesti, ilman
  äänestystä, enhälligt), is not a vote. If there is none, return {{"votes": []}}.
- "question": what was voted on, briefly, in the language of the text.
- "yes_means" / "no_means": the proposal a JAA (ja) or EI (nej) vote supported,
  as the text states it (e.g. "pohjaehdotus", "Virtasen muutosehdotus"), or null.
- "stated_counts": the totals as written. JAA = yes, EI = no, TYHJÄ/tyhjiä =
  blank, POISSA/poissa = absent. Use null for any total the text does not give.
  Do not compute totals from the ballots.
- "ballots": every named vote if the text lists them (e.g. "Virtanen Matti JAA"),
  with the name as written. Otherwise an empty list.
- "source_quote": one sentence or line copied exactly, character for character,
  from the text, that states the result of this vote.

Agenda item: {title}

<<<TEXT
{text}
TEXT>>>
"""


def ensure_schema(db: sqlite3.Connection) -> None:
    db.executescript(SCHEMA)
    db.execute("PRAGMA foreign_keys = ON")


def _now() -> str:
    return dt.datetime.now(dt.UTC).isoformat(timespec="seconds")


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


@dataclass
class ItemInput:
    item_id: int
    title: str
    held_on: str
    section_no: str
    text: str
    document_ids: list[int]
    prompt: str

    @property
    def sha(self) -> str:
        return _sha(self.text)


def build_input(db: sqlite3.Connection, item: sqlite3.Row) -> ItemInput:
    parts = [item["text"].strip()]
    doc_ids = [item["document_id"]]
    for att_id in json.loads(item["vote_attachment_ids"] or "[]"):
        doc = db.execute("SELECT title FROM document WHERE id = ?", (att_id,)).fetchone()
        pages = db.execute(
            "SELECT text FROM document_text WHERE document_id = ? ORDER BY page_no", (att_id,)
        ).fetchall()
        if not pages:
            continue
        title = (doc["title"] if doc else None) or f"liite {att_id}"
        parts.append(f"--- Liite / Bilaga: {title} ---\n" + "\n".join(p[0] for p in pages))
        doc_ids.append(att_id)
    text = "\n\n".join(parts)
    title = f"§ {item['section_no']} {item['title'] or ''}".strip()
    if item["title"] and item["title"].lstrip().startswith("§"):
        title = item["title"].strip()
    return ItemInput(
        item_id=item["id"],
        title=title,
        held_on=item["held_on"],
        section_no=item["section_no"],
        text=text,
        document_ids=doc_ids,
        prompt=PROMPT.format(title=title, text=text),
    )


def cache_key(backend: Backend, prompt: str) -> str:
    return _sha(
        json.dumps(
            [backend.cache_id, PROMPT_VERSION, schema_sha(), _sha(prompt)], ensure_ascii=False
        )
    )


@dataclass
class VoteStats:
    queued: int = 0
    calls: int = 0
    cached: int = 0
    by_status: dict[str, int] = field(default_factory=dict)
    votes: int = 0
    chars_to_send: int = 0
    seconds: float = 0.0

    def count(self, status: str) -> None:
        self.by_status[status] = self.by_status.get(status, 0) + 1


def queue(
    db: sqlite3.Connection,
    *,
    redo: Iterable[str] = (),
    force: bool = False,
    item_ids: Iterable[int] = (),
    limit: int | None = None,
) -> list[ItemInput]:
    """Candidate items that need (re-)extraction, oldest meeting first."""
    ensure_schema(db)
    redo = set(redo)
    wanted = set(item_ids)
    rows = db.execute(
        "SELECT ai.*, m.held_on, ve.status AS ve_status, ve.input_sha256 AS ve_sha,"
        " ve.prompt_version AS ve_prompt"
        " FROM agenda_item ai JOIN meeting m ON m.id = ai.meeting_id"
        " LEFT JOIN vote_extraction ve ON ve.agenda_item_id = ai.id"
        " WHERE ai.vote_candidate = 1"
        " ORDER BY m.held_on, CAST(ai.section_no AS INTEGER), ai.id"
    ).fetchall()
    out: list[ItemInput] = []
    for row in rows:
        if wanted and row["id"] not in wanted:
            continue
        inp = build_input(db, row)
        done = (
            row["ve_status"] is not None
            and row["ve_sha"] == inp.sha
            and row["ve_prompt"] == PROMPT_VERSION
        )
        if done and not force and row["ve_status"] not in redo and not wanted:
            continue
        out.append(inp)
        if limit and len(out) >= limit:
            break
    return out


def _cached(db: sqlite3.Connection, key: str) -> str | None:
    row = db.execute("SELECT response FROM llm_cache WHERE key = ?", (key,)).fetchone()
    return row[0] if row else None


def _record(
    db: sqlite3.Connection,
    inp: ItemInput,
    backend: Backend,
    status: str,
    *,
    key: str | None,
    from_cache: bool = False,
    votes: list[tuple[dict, list[str]]] = (),  # type: ignore[assignment]
    error: str | None = None,
) -> None:
    now = _now()
    db.execute("DELETE FROM extracted_vote WHERE agenda_item_id = ?", (inp.item_id,))
    db.execute(
        "INSERT INTO vote_extraction (agenda_item_id, status, votes, input_sha256,"
        " input_document_ids, input_chars, backend, model, prompt_version, cache_key,"
        " from_cache, error, extracted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        " ON CONFLICT(agenda_item_id) DO UPDATE SET status=excluded.status,"
        " votes=excluded.votes, input_sha256=excluded.input_sha256,"
        " input_document_ids=excluded.input_document_ids, input_chars=excluded.input_chars,"
        " backend=excluded.backend, model=excluded.model,"
        " prompt_version=excluded.prompt_version, cache_key=excluded.cache_key,"
        " from_cache=excluded.from_cache, error=excluded.error,"
        " extracted_at=excluded.extracted_at",
        (
            inp.item_id,
            status,
            len(votes),
            inp.sha,
            json.dumps(inp.document_ids),
            len(inp.text),
            backend.name,
            backend.model,
            PROMPT_VERSION,
            key,
            int(from_cache),
            error,
            now,
        ),
    )
    for ordinal, (vote, problems) in enumerate(votes, start=1):
        c = vote["stated_counts"]
        vote_id = db.execute(
            "INSERT INTO extracted_vote (agenda_item_id, seq, question, yes_means, no_means,"
            " stated_yes, stated_no, stated_blank, stated_absent, ballot_count, source_quote,"
            " status, problems, backend, model, prompt_version, cache_key, extracted_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
            (
                inp.item_id,
                ordinal,
                vote["question"],
                vote["yes_means"],
                vote["no_means"],
                c["yes"],
                c["no"],
                c["blank"],
                c["absent"],
                len(vote["ballots"]),
                vote["source_quote"],
                "needs_review" if problems else "valid",
                json.dumps(problems, ensure_ascii=False),
                backend.name,
                backend.model,
                PROMPT_VERSION,
                key,
                now,
            ),
        ).fetchone()[0]
        db.executemany(
            "INSERT INTO extracted_ballot (vote_id, ordinal, name, choice) VALUES (?, ?, ?, ?)",
            [(vote_id, i, b["name"], b["choice"]) for i, b in enumerate(vote["ballots"], 1)],
        )
    db.commit()


def run(
    db: sqlite3.Connection,
    backend: Backend,
    *,
    redo: Iterable[str] = (),
    force: bool = False,
    item_ids: Iterable[int] = (),
    limit: int | None = None,
    max_chars: int = DEFAULT_MAX_CHARS,
    dry_run: bool = False,
    dump_prompts: Path | None = None,
    progress: Callable[[str], None] | None = None,
) -> VoteStats:
    stats = VoteStats()
    items = queue(db, redo=redo, force=force, item_ids=item_ids, limit=limit)
    stats.queued = len(items)
    if dump_prompts:
        dump_prompts.mkdir(parents=True, exist_ok=True)
    for n, inp in enumerate(items, 1):
        key = cache_key(backend, inp.prompt)
        cached = _cached(db, key)
        label = f"[{n}/{len(items)}] {inp.held_on} {inp.title[:60]}"
        if dump_prompts:
            (dump_prompts / f"item-{inp.item_id}.txt").write_text(inp.prompt)
        if len(inp.text) > max_chars:
            stats.count("too_long")
            if not dry_run:
                _record(db, inp, backend, "too_long", key=None, error=f"{len(inp.text)} chars")
            if progress:
                progress(f"{label}: too long ({len(inp.text)} chars), skipped")
            continue
        if dry_run:
            if cached is not None:
                stats.cached += 1
                stats.count("cached")
            else:
                stats.calls += 1
                stats.chars_to_send += len(inp.prompt)
                stats.count("would_call")
            continue

        from_cache = cached is not None
        if from_cache:
            raw = cached
            stats.cached += 1
        else:
            try:
                reply = backend.complete(LLMRequest(inp.prompt, inp.text, inp.title))
            except BackendError as e:
                stats.calls += 1
                stats.count("error")
                _record(db, inp, backend, "error", key=key, error=str(e))
                if progress:
                    progress(f"{label}: error: {e}")
                continue
            stats.calls += 1
            stats.chars_to_send += len(inp.prompt)
            stats.seconds += reply.duration_s
            raw = reply.text
        assert raw is not None
        try:
            data = parse_output(raw)
        except OutputError as e:
            stats.count("invalid_output")
            _record(db, inp, backend, "invalid_output", key=key, from_cache=from_cache,
                    error=f"{e}; reply: {raw[:300]}")  # fmt: skip
            if progress:
                progress(f"{label}: invalid output: {e}")
            continue
        if not from_cache:
            db.execute(
                "INSERT OR REPLACE INTO llm_cache (key, backend, prompt_version, prompt_sha256,"
                " response, duration_s, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    key,
                    backend.cache_id,
                    PROMPT_VERSION,
                    _sha(inp.prompt),
                    raw,
                    reply.duration_s,
                    _now(),
                ),  # fmt: skip
            )
        checked = [(v, check_vote(v, inp.text)) for v in data["votes"]]
        if not checked:
            status = "no_votes"
        elif any(problems for _, problems in checked):
            status = "needs_review"
        else:
            status = "ok"
        _record(db, inp, backend, status, key=key, from_cache=from_cache, votes=checked)
        stats.count(status)
        stats.votes += len(checked)
        if progress:
            src = " (cached)" if from_cache else ""
            progress(f"{label}: {status}, {len(checked)} vote(s){src}")
    return stats


def list_votes(db: sqlite3.Connection, status: str | None = None, limit: int | None = None):
    ensure_schema(db)
    sql = (
        "SELECT m.held_on, ai.section_no, ev.seq, ev.question, ev.stated_yes, ev.stated_no,"
        " ev.stated_blank, ev.stated_absent, ev.ballot_count, ev.status, ev.problems,"
        " ev.backend, d.source_url"
        " FROM extracted_vote ev JOIN agenda_item ai ON ai.id = ev.agenda_item_id"
        " JOIN meeting m ON m.id = ai.meeting_id JOIN document d ON d.id = ai.document_id"
    )
    params: list = []
    if status:
        sql += " WHERE ev.status = ?"
        params.append(status)
    sql += " ORDER BY m.held_on DESC, CAST(ai.section_no AS INTEGER), ev.seq"
    if limit:
        sql += f" LIMIT {int(limit)}"
    out = []
    for r in db.execute(sql, params):
        counts = "/".join("–" if r[i] is None else str(r[i]) for i in (4, 5, 6, 7))
        line = (
            f"{r[0]} § {r[1]:<5} #{r[2]} {r[3][:60]:<60} yes/no/blank/absent {counts}"
            f" ballots {r[8]} [{r[9]}, {r[11]}]"
        )
        problems = json.loads(r[10])
        if problems:
            line += "\n    " + "; ".join(problems)
        out.append(line + f"\n    {r[12]}")
    return out
