"""Smoke-test configured sources against the live sites: list each body's
meetings, then fetch the newest meeting's page and its first few documents.

Usage:
    python -m pipeline.smoke --contact you@example.org            # every county
    python -m pipeline.smoke --kind all                            # every source
    python -m pipeline.smoke varha-aluevaltuusto pohde-aluevaltuusto

Nothing is written to the database or the raw store. Each source gets one
line in a table (OK, EMPTY or FAIL with the reason), and the exit status is 1
if any source failed, so the same command can run in CI or a cron job.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
from collections.abc import Callable
from dataclasses import dataclass

from .adapters import ADAPTERS, Source
from .backfill import IMPORTERS, load_sources
from .http import PoliteClient


@dataclass
class SmokeResult:
    source_id: str
    platform: str
    status: str  # 'ok' | 'empty' | 'fail' | 'skipped' | 'todo'
    meetings: int = 0
    newest: str = ""
    documents: int = 0
    detail: str = ""


def smoke_source(
    source_id: str, source: Source, client: PoliteClient, *, max_documents: int = 3
) -> SmokeResult:
    """List meetings of one source and fetch a few documents of the newest."""
    res = SmokeResult(source_id, source.platform, "fail")
    if not source.enabled:
        res.status, res.detail = "todo", source.note or "disabled in sources.yaml"
        return res
    if source.platform in IMPORTERS:
        res.status, res.detail = (
            "skipped",
            "structured import; use make collect one SOURCE=eduskunta-taysistunto",
        )
        return res
    adapter = ADAPTERS[source.platform](client)
    try:
        meetings = list(adapter.list_meetings(source))
    except Exception as exc:  # report and move on to the next source
        res.detail = f"listing: {_short(exc)}"
        return res
    res.meetings = len(meetings)
    if not meetings:
        res.status = "empty"
        res.detail = f"no meetings since {source.since}" if source.since else "no meetings listed"
        return res
    newest = max(meetings, key=lambda m: m.held_on)
    res.newest = f"{newest.held_on:%Y-%m-%d} {newest.status}"
    try:
        for doc in adapter.fetch_documents(newest):
            res.documents += 1
            if not doc.content:
                raise ValueError(f"empty response for {doc.ref.source_url}")
            if res.documents >= 1 + max_documents:
                break
    except Exception as exc:
        res.detail = f"{newest.source_url}: {_short(exc)}"
        return res
    if res.documents < 2:
        res.status = "empty"
        res.detail = f"meeting page has no documents or items: {newest.source_url}"
        return res
    res.status = "ok"
    return res


def _short(exc: Exception) -> str:
    text = " ".join(str(exc).split()) or type(exc).__name__
    return f"{type(exc).__name__}: {text[:200]}"


def select(sources: dict[str, Source], ids: list[str], kind: str) -> list[str]:
    if ids:
        return ids
    return [sid for sid, s in sources.items() if kind == "all" or s.org_kind == kind]


def format_table(results: list[SmokeResult]) -> str:
    rows = [("source", "platform", "result", "meetings", "newest", "docs", "detail")]
    for r in results:
        rows.append(
            (
                r.source_id,
                r.platform,
                r.status.upper(),
                str(r.meetings),
                r.newest,
                str(r.documents),
                r.detail,
            )
        )
    widths = [max(len(row[i]) for row in rows) for i in range(6)]
    lines = []
    for row in rows:
        cells = [row[i].ljust(widths[i]) for i in range(6)] + [row[6]]
        lines.append("  ".join(cells).rstrip())
    return "\n".join(lines)


def run(
    ids: list[str],
    sources: dict[str, Source],
    client: PoliteClient,
    *,
    max_documents: int = 3,
    progress: Callable[[str], None] = lambda line: None,
) -> list[SmokeResult]:
    results = []
    for sid in ids:
        progress(f"{sid} ...")
        r = smoke_source(sid, sources[sid], client, max_documents=max_documents)
        progress(f"{sid}: {r.status.upper()} {r.detail}".rstrip())
        results.append(r)
    return results


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    p.add_argument("sources", nargs="*", help="source ids (default: every source of --kind)")
    p.add_argument(
        "--kind",
        default="county",
        choices=["county", "municipality", "parliament", "all"],
        help="which sources to test when none are named (default: county)",
    )
    p.add_argument("--contact", default=os.environ.get("VAHTI_CONTACT"))
    p.add_argument("--config", help="alternative sources.yaml")
    p.add_argument(
        "--documents", type=int, default=3, help="documents to fetch after the meeting page"
    )
    p.add_argument("-v", "--verbose", action="store_true")
    args = p.parse_args(argv)

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.WARNING,
        format="%(asctime)s %(levelname)s %(message)s",
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)
    if not args.contact:
        p.error("set a contact email with --contact or VAHTI_CONTACT")
    sources = load_sources(args.config)
    ids = select(sources, args.sources, args.kind)
    unknown = [s for s in ids if s not in sources]
    if unknown:
        p.error(f"unknown source(s): {', '.join(unknown)}")

    with PoliteClient(args.contact) as client:
        results = run(
            ids,
            sources,
            client,
            max_documents=args.documents,
            progress=lambda line: print(line, file=sys.stderr, flush=True),
        )
    print()
    print(format_table(results))
    failed = [r for r in results if r.status == "fail"]
    empty = [r for r in results if r.status == "empty"]
    ok = sum(r.status == "ok" for r in results)
    todo = sum(r.status == "todo" for r in results)
    print(
        f"\n{ok} OK, {len(empty)} empty, {len(failed)} failed,"
        f" {todo} without an adapter yet, of {len(results)}."
    )
    if failed:
        print("Failed: " + ", ".join(r.source_id for r in failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
