"""Print a short summary of the Vahtija database.

python -m pipeline.status data/vahti.sqlite   # a SQLite file
VAHTI_DATABASE_URL=postgresql://... python -m pipeline.status   # Postgres
python -m pipeline.status --missing [--limit N]   # the files publishers did not have
"""

from __future__ import annotations

import argparse
from pathlib import Path

from . import db as dbmod


def summary(target: Path | dbmod.Connection) -> str:
    """Summary of a SQLite file, or of an open connection."""
    if isinstance(target, Path):
        if not target.exists():
            return f"No index at {target}. Run `just pipeline` first."
        db = dbmod.connect_sqlite(target)
        try:
            return _summary(db)
        finally:
            db.close()
    return _summary(target)


def _count_if(condition: str) -> str:
    return f"coalesce(sum(CASE WHEN {condition} THEN 1 ELSE 0 END), 0)"


def _summary(db: dbmod.Connection) -> str:
    out: list[str] = []
    rows = db.execute(
        "SELECT o.slug, b.name_fi, count(m.id), min(m.held_on), max(m.held_on),"
        f" {_count_if('m.collected_status IS NOT NULL')}"
        " FROM body b JOIN organisation o ON o.id = b.organisation_id"
        " LEFT JOIN meeting m ON m.body_id = b.id GROUP BY b.id, o.slug, b.name_fi"
        " ORDER BY o.slug, b.name_fi"
    ).fetchall()
    out.append("Bodies:")
    for slug, body, n, first, last, done in rows:
        out.append(f"  {slug} / {body}: {n} meetings ({first} .. {last}), {done} collected")
    kinds = db.execute(
        f"SELECT kind, count(*), {_count_if('extracted_at IS NULL')} FROM document"
        " GROUP BY kind ORDER BY kind"
    ).fetchall()
    out.append("Documents (total, waiting for extraction):")
    for kind, n, pending in kinds:
        out.append(f"  {kind:<13} {n:>6} {pending:>6}")
    tables = dbmod.tables(db)
    if "extraction" in tables:
        rows = db.execute(
            "SELECT status, count(*) FROM extraction GROUP BY status ORDER BY status"
        ).fetchall()
        if rows:
            out.append("Text extraction:")
            out.extend(f"  {status:<13} {n:>6}" for status, n in rows)
    if "agenda_item" in tables:
        n, cand = db.execute(
            "SELECT count(*), coalesce(sum(vote_candidate), 0) FROM agenda_item"
        ).fetchone()
        if n:
            out.append(f"Agenda items: {n}, of which {cand} may contain a vote")
    if "vote" in tables:
        rows = db.execute(
            f"SELECT o.slug, count(v.id), {_count_if("v.status = 'valid'")},"
            " count(DISTINCT m.id)"
            " FROM vote v JOIN agenda_item ai ON ai.id = v.agenda_item_id"
            " JOIN meeting m ON m.id = ai.meeting_id JOIN body b ON b.id = m.body_id"
            " JOIN organisation o ON o.id = b.organisation_id GROUP BY o.slug ORDER BY o.slug"
        ).fetchall()
        if rows:
            out.append("Votes:")
            for slug, n, valid, meetings in rows:
                out.append(f"  {slug}: {n} votes in {meetings} meetings, {valid} valid")
    if "vote_extraction" in tables:
        rows = db.execute(
            "SELECT status, count(*), coalesce(sum(votes), 0) FROM vote_extraction"
            " GROUP BY status ORDER BY status"
        ).fetchall()
        if rows:
            out.append("Vote extraction (items, votes):")
            out.extend(f"  {status:<15} {n:>6} {v:>6}" for status, n, v in rows)
    if "membership" in tables:
        seats, with_party = db.execute(
            f"SELECT count(*), {_count_if('party_id IS NOT NULL')} FROM membership"
            " WHERE organisation_kind = 'county' AND ends_on IS NULL"
        ).fetchone()
        elected = db.execute(
            "SELECT count(*) FROM membership WHERE source = 'election'"
        ).fetchone()[0]
        line = f"County council seats: {seats}, {with_party} with a party"
        if not elected:
            line += " (election results not imported: just people aluevaalit)"
        out.append(line)
        municipal, councils = db.execute(
            "SELECT count(*), count(DISTINCT organisation_id) FROM membership"
            " WHERE organisation_kind = 'municipality' AND source = 'election'"
            " AND role = 'member'"
        ).fetchone()
        if municipal:
            out.append(f"Municipal councillors: {municipal} in {councils} councils")
    if "missing_file" in tables:
        rows = db.execute(
            f"SELECT o.slug, count(*), {_count_if('f.gave_up_at IS NOT NULL')}"
            " FROM missing_file f JOIN meeting m ON m.id = f.meeting_id"
            " JOIN body b ON b.id = m.body_id JOIN organisation o ON o.id = b.organisation_id"
            " GROUP BY o.slug ORDER BY o.slug"
        ).fetchall()
        if rows:
            out.append("Files the publisher did not have (still looking, given up):")
            for slug, n, gave_up in rows:
                out.append(f"  {slug}: {n - gave_up}, {gave_up}")
            out.append("  (each file: just collect missing)")
    runs = db.execute(
        "SELECT started_at, source, parsed, fetched, failed, error"
        " FROM run_log ORDER BY id DESC LIMIT 5"
    ).fetchall()
    out.append("Last runs (meetings, new documents, failed):")
    for started, source, parsed, fetched, failed, error in runs:
        line = f"  {started} {source}: {parsed}, {fetched}, {failed}"
        if error:
            line += f"  error: {error[:120]}"
        out.append(line)
    return "\n".join(out)


def missing_report(db: dbmod.Connection, limit: int | None = None) -> str:
    """Every file a publisher's server said does not exist, newest first:
    the meeting, what the file is, the HTTP status, and whether collection
    still looks for it or has given up (pipeline/backfill.py)."""
    if "missing_file" not in dbmod.tables(db):
        return "No missing files recorded."
    sql = (
        "SELECT o.slug, b.name_fi, m.held_on, f.kind, f.http_status, f.first_seen,"
        " f.last_seen, f.gave_up_at, f.title, f.source_url"
        " FROM missing_file f JOIN meeting m ON m.id = f.meeting_id"
        " JOIN body b ON b.id = m.body_id JOIN organisation o ON o.id = b.organisation_id"
        " ORDER BY f.last_seen DESC, m.held_on DESC, f.id"
    )
    rows = db.execute(sql + (f" LIMIT {int(limit)}" if limit else "")).fetchall()
    if not rows:
        return "No missing files recorded."
    total = db.execute("SELECT count(*) FROM missing_file").fetchone()[0]
    head = f"Files the publisher did not have: {total}"
    out = [head + (f", newest {len(rows)}" if len(rows) < total else "")]
    for slug, body, held_on, kind, code, first, last, gave_up, title, url in rows:
        state = (
            f"given up {gave_up[:10]}"
            if gave_up
            else f"looking since {first[:10]}, last tried {last[:10]}"
        )
        name = f" {title!r}" if title else ""
        out.append(f"  {slug} / {body} {held_on}: {kind}{name}, {code}, {state}")
        out.append(f"    {url}")
    return "\n".join(out)


def main(argv: list[str] | None = None) -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("path", nargs="?", type=Path, default=Path("data/vahti.sqlite"))
    p.add_argument("--missing", action="store_true", help="list the files publishers did not have")
    p.add_argument("--limit", type=int, help="with --missing: at most N files")
    args = p.parse_args(argv)
    if dbmod.database_url():
        db = dbmod.connect(Path("data"), migrate=False)
        print(f"Database: {dbmod.describe(Path('data'))}")
    elif not args.path.exists():
        print(summary(args.path))
        return
    else:
        db = dbmod.connect_sqlite(args.path)
    try:
        print(missing_report(db, args.limit) if args.missing else _summary(db))
    finally:
        db.close()


if __name__ == "__main__":
    main()
