"""Print a short summary of a Vahti index: python -m pipeline.status data/vahti.sqlite"""

from __future__ import annotations

import sqlite3
import sys
from pathlib import Path


def summary(db_path: Path) -> str:
    if not db_path.exists():
        return f"No index at {db_path}. Run `make backfill` first."
    db = sqlite3.connect(db_path)
    out: list[str] = []
    rows = db.execute(
        "SELECT o.slug, b.name_fi, count(m.id), min(m.held_on), max(m.held_on),"
        " sum(m.collected_status IS NOT NULL)"
        " FROM body b JOIN organisation o ON o.id = b.organisation_id"
        " LEFT JOIN meeting m ON m.body_id = b.id GROUP BY b.id ORDER BY o.slug, b.name_fi"
    ).fetchall()
    out.append("Bodies:")
    for slug, body, n, first, last, done in rows:
        out.append(f"  {slug} / {body}: {n} meetings ({first} .. {last}), {done} collected")
    kinds = db.execute(
        "SELECT kind, count(*), sum(extracted_at IS NULL) FROM document GROUP BY kind ORDER BY kind"
    ).fetchall()
    out.append("Documents (total, waiting for extraction):")
    for kind, n, pending in kinds:
        out.append(f"  {kind:<13} {n:>6} {pending:>6}")
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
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
            "SELECT o.slug, count(v.id), coalesce(sum(v.status = 'valid'), 0),"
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
            "SELECT status, count(*), sum(votes) FROM vote_extraction"
            " GROUP BY status ORDER BY status"
        ).fetchall()
        if rows:
            out.append("Vote extraction (items, votes):")
            out.extend(f"  {status:<15} {n:>6} {v:>6}" for status, n, v in rows)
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
    db.close()
    return "\n".join(out)


def main() -> None:
    path = Path(sys.argv[1] if len(sys.argv) > 1 else "data/vahti.sqlite")
    print(summary(path))


if __name__ == "__main__":
    main()
