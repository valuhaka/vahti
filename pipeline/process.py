"""Command line for build step 2: vahti-process {extract,split,filter,all,candidates}.

Works only on files already in the raw store, so it needs no network.
"""

from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

from . import db as dbmod
from . import extract_text, filter_votes, split_items
from .raw_store import Index


def _extract(index: Index, args) -> None:
    stats = extract_text.run(
        index.db, args.data_dir, ocr=args.ocr, redo=args.redo or (), limit=args.limit
    )
    summary = ", ".join(f"{k} {v}" for k, v in sorted(stats.by_status.items())) or "nothing queued"
    print(f"extract: {stats.done} documents ({summary})")


def _split(index: Index, args) -> None:
    stats = split_items.run(index.db)
    print(
        f"split: {stats.from_item_pages + stats.from_minutes_pdf} items in {stats.meetings}"
        f" meetings ({stats.from_item_pages} from item pages,"
        f" {stats.from_minutes_pdf} from minutes PDFs)"
    )


def _filter(index: Index, args) -> None:
    stats = filter_votes.run(index.db)
    print(f"filter: {stats.candidates} of {stats.items} items may contain a vote")


def candidates(db, limit: int | None = None) -> list[str]:
    sql = (
        "SELECT m.held_on, ai.section_no, ai.title, ai.vote_terms, ai.minutes_page,"
        " d.source_url"
        " FROM agenda_item ai JOIN meeting m ON m.id = ai.meeting_id"
        " JOIN document d ON d.id = ai.document_id"
        " WHERE ai.vote_candidate = 1"
        f" ORDER BY m.held_on DESC, {dbmod.section_number(db, 'ai.section_no')}"
    )
    if limit:
        sql += f" LIMIT {int(limit)}"
    out = []
    for held_on, no, title, terms, page, url in db.execute(sql):
        page_txt = f" p.{page}" if page else ""
        out.append(f"{held_on} § {no:<5} {title[:70]:<70} {terms}{page_txt}\n    {url}")
    return out


def _candidates(index: Index, args) -> None:
    lines = candidates(index.db, args.limit)
    print("\n".join(lines) if lines else "No vote candidates. Run `just process` first.")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="vahti-process", description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path("data"))
    parser.add_argument("-v", "--verbose", action="store_true")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_ex = sub.add_parser("extract", help="text from queued documents")
    p_all = sub.add_parser("all", help="extract, split and filter")
    for p in (p_ex, p_all):
        p.add_argument("--ocr", action="store_true", help="OCR scanned pages with tesseract")
        p.add_argument(
            "--redo",
            action="append",
            metavar="STATUS",
            help="also redo documents with this status (needs_ocr, error, ...); repeatable",
        )
        p.add_argument("--limit", type=int, help="at most this many documents")
    sub.add_parser("split", help="agenda items (§) from extracted text")
    sub.add_parser("filter", help="mark items that may contain a vote")
    p_c = sub.add_parser("candidates", help="list items marked as possible votes")
    p_c.add_argument("--limit", type=int)

    args = parser.parse_args(argv)
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(levelname)s %(name)s: %(message)s",
    )
    if not dbmod.exists(args.data_dir):
        print(f"No index at {dbmod.describe(args.data_dir)}. Run `just pipeline` first.",
              file=sys.stderr)  # fmt: skip
        return 1
    index = Index.open(args.data_dir)
    try:
        if args.cmd in ("extract", "all"):
            _extract(index, args)
        if args.cmd in ("split", "all"):
            _split(index, args)
        if args.cmd in ("filter", "all"):
            _filter(index, args)
        if args.cmd == "candidates":
            _candidates(index, args)
    finally:
        index.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
