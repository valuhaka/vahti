"""Collect meetings and documents for configured sources into the raw store.

Usage:
    python -m pipeline.backfill --contact you@example.org pirha-aluevaltuusto

Each source names a platform in config/sources.yaml. Document platforms
(CloudNC, Dynasty) go through an adapter and the raw store; structured
sources (Eduskunta) go through an importer that writes votes directly.

Running it again is safe: files are keyed by sha256 and never rewritten, and
meetings whose final minutes were already collected are skipped. Unchecked
minutes ("tarkastamaton") and agendas are fetched again on every run until the
approved minutes appear. A file the site answers 404 for (an attachment that
was withdrawn or is not published yet) is skipped with a warning and the rest
of the meeting kept; the meeting is fetched again on later runs until the file
appears or the meeting is RETRY_MISSING_DAYS old.

Each fetched meeting is logged with the reason: "not collected before" (new,
or just brought into range by an earlier ``since``), or "again: ..." with why.
"""

from __future__ import annotations

import argparse
import datetime as dt
import logging
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from importlib import resources
from pathlib import Path
from urllib.parse import urlsplit

import yaml

from . import db as dbmod
from .adapters import ADAPTERS, Source
from .eduskunta import EduskuntaImporter
from .http import SHARED_CLOUDS, Pacer, PoliteClient, RobotsDisallowed
from .raw_store import Index, LocalRawStore, guess_ext

log = logging.getLogger("vahti.backfill")

FINAL_STATUS = "minutes"

# How long after a meeting a file that 404s is looked for again. Past this the
# file is taken to be withdrawn for good and the meeting counts as complete.
RETRY_MISSING_DAYS = 60

# Sources with structured data, imported without documents or an LLM.
IMPORTERS = {"eduskunta": EduskuntaImporter}
PLATFORMS = set(ADAPTERS) | set(IMPORTERS)


# The config files read when no path is given: the national and county
# sources, then the municipal ones (made by scripts/municipal_sources.py).
CONFIG_FILES = ("config/sources.yaml", "config/municipalities.yaml")

# The organisation kinds collected when no source is named. Municipalities
# are left out unless VAHTI_KINDS adds them: they would outgrow Supabase's
# free plan (docs/storage.md). Sources marked ``pilot`` (a few cities) are
# collected anyway.
DEFAULT_KINDS = ("parliament", "county")
KINDS = ("parliament", "county", "municipality")


def collected_kinds(value: str | None = None) -> tuple[str, ...]:
    """The kinds named in VAHTI_KINDS (comma or space separated), else the default."""
    value = os.environ.get("VAHTI_KINDS", "") if value is None else value
    kinds = tuple(k for k in value.replace(",", " ").split() if k)
    unknown = [k for k in kinds if k not in KINDS]
    if unknown:
        raise ValueError(f"VAHTI_KINDS: unknown kind(s) {', '.join(unknown)}; known: {KINDS}")
    return kinds or DEFAULT_KINDS


def load_sources(path: Path | None = None) -> dict[str, Source]:
    if path is None:
        texts = [resources.files("pipeline").joinpath(f).read_text("utf-8") for f in CONFIG_FILES]
    else:
        texts = [Path(path).read_text("utf-8")]
    rows = [row for text in texts for row in yaml.safe_load(text)["sources"]]
    out: dict[str, Source] = {}
    for row in rows:
        row = dict(row)
        sid = row.pop("id")
        since = row.pop("since", None)
        if isinstance(since, str):
            since = dt.date.fromisoformat(since)
        if sid in out:
            raise ValueError(f"source {sid} is configured twice")
        source = Source(since=since, **row)
        if source.enabled and source.platform not in PLATFORMS:
            raise ValueError(
                f"source {sid}: unknown platform {source.platform!r};"
                f" known: {', '.join(sorted(PLATFORMS))}"
            )
        out[sid] = source
    return out


def _why(row, refresh: bool) -> str:
    """Why a meeting is fetched this run, for the log line: a meeting never
    collected before (new, or just brought into range by an earlier ``since``)
    reads differently from one fetched again."""
    if refresh:
        return "refresh"
    if row["collected_at"] is None:
        return "not collected before"
    if row["collected_status"] is None:
        return "again: files were missing"
    return f"again: was {row['collected_status']}"


def backfill_source(
    source_id: str,
    source: Source,
    adapter,
    store: LocalRawStore,
    index: Index,
    *,
    refresh: bool = False,
    limit: int | None = None,
    today: dt.date | None = None,
) -> dict:
    stats = {
        "meetings": 0,
        "skipped": 0,
        "documents_new": 0,
        "files_new": 0,
        "failed": 0,
        "missing": 0,
    }
    today = today or dt.date.today()
    run_id = index.start_run(source_id)
    body_id = index.body_id(source)
    error: str | None = None
    try:
        meetings = list(adapter.list_meetings(source))
        log.info("%s: %d meetings listed", source_id, len(meetings))
        for meeting in meetings:
            if limit is not None and stats["meetings"] >= limit:
                break
            row = index.upsert_meeting(body_id, meeting)
            if (
                not refresh
                and row["collected_status"] == FINAL_STATUS
                and meeting.status == FINAL_STATUS
            ):
                stats["skipped"] += 1
                continue
            stats["meetings"] += 1
            log.info(
                "%s %s (%s, %s)", source_id, meeting.held_on, meeting.status, _why(row, refresh)
            )
            try:
                # Skip files we already hold for this meeting, unless the
                # meeting's status changed (e.g. unchecked -> approved minutes),
                # in which case the same URL may now serve a new file.
                same_status = row["collected_status"] in (None, meeting.status)
                check_held = same_status and not refresh
                mid = row["id"]

                def skip(url: str, mid: int = mid, check_held: bool = check_held) -> bool:
                    return check_held and index.has_url(mid, url)

                missing: list = []

                def on_missing(ref, status: int, missing: list = missing) -> None:
                    missing.append((ref, status))

                for doc in adapter.fetch_documents(meeting, skip=skip, on_missing=on_missing):
                    ext = guess_ext(doc.content, doc.content_type, doc.filename)
                    key, sha, written = store.put(source.org, doc.content, ext)
                    stats["files_new"] += int(written)
                    stats["documents_new"] += int(index.add_document(row["id"], doc, key, sha))
                stats["missing"] += len(missing)
                retry = missing and (today - meeting.held_on).days <= RETRY_MISSING_DAYS
                index.record_missing(mid, missing, gave_up=bool(missing) and not retry)
                if retry:
                    # No collected status: the meeting is not skipped next
                    # run, and the files we now hold are not fetched again.
                    log.warning(
                        "%s %s: %d file(s) not found, will look again next run",
                        source_id,
                        meeting.held_on,
                        len(missing),
                    )
                    index.mark_collected(row["id"], None)
                else:
                    if missing:
                        log.warning(
                            "%s %s: %d file(s) still not found after %d days, giving up",
                            source_id,
                            meeting.held_on,
                            len(missing),
                            RETRY_MISSING_DAYS,
                        )
                    index.mark_collected(row["id"], meeting.status)
            except Exception as exc:  # keep going; the meeting is retried next run
                stats["failed"] += 1
                log.exception("Failed: %s", meeting.source_url)
                error = f"{meeting.source_url}: {exc!r}"
    except Exception as exc:
        error = repr(exc)
        raise
    finally:
        index.finish_run(
            run_id,
            fetched=stats["documents_new"],
            parsed=stats["meetings"],
            failed=stats["failed"],
            error=error,
        )
    return stats


# Sites collected at once by default. Each host still gets one request a
# second and each shared cloud its own limit (pipeline/http.py), so more jobs
# only means more different sites at the same time.
DEFAULT_JOBS = 6


def _took(seconds: float) -> str:
    seconds = round(seconds)
    if seconds < 60:
        return f"{seconds} s"
    minutes, seconds = divmod(seconds, 60)
    if minutes < 60:
        return f"{minutes} min {seconds} s"
    hours, minutes = divmod(minutes, 60)
    return f"{hours} h {minutes} min"


def by_host(selected: list[tuple[str, Source]]) -> list[list[tuple[str, Source]]]:
    """Sources grouped by the host they are fetched from, in their original order.
    Two jobs never share a host: a council and its board, on the same site, are
    collected one after the other. The shared ``Pacer`` holds the per-host and
    shared-cloud limits in any case."""
    groups: dict[str, list[tuple[str, Source]]] = {}
    for sid, source in selected:
        groups.setdefault(urlsplit(source.base_url).netloc.lower(), []).append((sid, source))
    return list(groups.values())


def _collect_one(sid: str, source: Source, client, store, index, args) -> int:
    """Collect one source; return its number of failed meetings or votes."""
    started = time.monotonic()
    try:
        return _collect_source(sid, source, client, store, index, args)
    finally:
        print(f"{sid}: took {_took(time.monotonic() - started)}", flush=True)


def _collect_source(sid: str, source: Source, client, store, index, args) -> int:
    if source.platform in IMPORTERS:
        importer = IMPORTERS[source.platform](client)
        stats = importer.import_source(
            sid, source, store, index, refresh=args.refresh, limit=args.limit
        )
        print(
            f"{sid}: {stats['votes']} votes imported in {stats['meetings']} sessions,"
            f" {stats['skipped']} already held, {stats['needs_review']} need review,"
            f" {stats['rejected']} annulled, {stats['failed']} failed"
        )
        return stats["failed"]
    adapter = ADAPTERS[source.platform](client)
    stats = backfill_source(
        sid, source, adapter, store, index, refresh=args.refresh, limit=args.limit
    )
    print(
        f"{sid}: {stats['meetings']} meetings collected, "
        f"{stats['skipped']} already complete, "
        f"{stats['documents_new']} new documents, "
        f"{stats['files_new']} new files, {stats['missing']} files not found,"
        f" {stats['failed']} failed"
    )
    return stats["failed"]


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    p.add_argument("sources", nargs="*", help="source ids from config/sources.yaml (default: all)")
    p.add_argument(
        "--contact",
        default=os.environ.get("VAHTI_CONTACT"),
        help="contact email for the User-Agent (or set VAHTI_CONTACT)",
    )
    p.add_argument(
        "--data-dir",
        type=Path,
        default=Path(os.environ.get("VAHTI_DATA_DIR", "data")),
        help="where raw/ and vahti.sqlite go (default: ./data)",
    )
    p.add_argument("--config", type=Path, help="alternative sources.yaml")
    p.add_argument(
        "--kind",
        choices=list(KINDS),
        help="with no source ids: only sources of this org_kind (default: the kinds in"
        " VAHTI_KINDS, else parliament and county)",
    )
    p.add_argument(
        "--since", type=dt.date.fromisoformat, help="override the earliest meeting date, YYYY-MM-DD"
    )
    p.add_argument(
        "--all-years", action="store_true", help="ignore 'since' and collect every listed meeting"
    )
    p.add_argument(
        "--limit", type=int, help="process at most N meetings (or Eduskunta votes) per source"
    )
    p.add_argument(
        "--refresh", action="store_true", help="re-download everything, even completed meetings"
    )
    p.add_argument(
        "--jobs",
        type=int,
        default=int(os.environ.get("VAHTI_JOBS", str(DEFAULT_JOBS))),
        help=f"collect up to N sites at once (default {DEFAULT_JOBS}, or VAHTI_JOBS); each site"
        " (host) still gets at most one request a second, and each shared cloud ("
        + ", ".join(f"*.{c} {n:g}" for c, n in SHARED_CLOUDS.items())
        + ") at most that many a second. Needs Postgres; a SQLite file uses 1",
    )
    p.add_argument("-v", "--verbose", action="store_true")
    args = p.parse_args(argv)

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)

    sources = load_sources(args.config)
    kinds = (args.kind,) if args.kind else collected_kinds()
    wanted = args.sources or [
        sid
        for sid, s in sources.items()
        if s.enabled and (s.org_kind in kinds or (s.pilot and not args.kind))
    ]
    unknown = [s for s in wanted if s not in sources]
    if unknown:
        p.error(f"unknown source(s): {', '.join(unknown)}; known: {', '.join(sources)}")
    disabled = [s for s in wanted if not sources[s].enabled]
    if disabled:
        p.error(
            "not collected yet: "
            + "; ".join(f"{s} ({sources[s].note or 'disabled'})" for s in disabled)
        )
    if not args.contact:
        p.error("set a contact email with --contact or VAHTI_CONTACT")

    store = LocalRawStore(args.data_dir)
    selected = []
    for sid in wanted:
        source = sources[sid]
        if args.all_years:
            source = replace(source, since=None)
        elif args.since:
            source = replace(source, since=args.since)
        selected.append((sid, source))

    pacer = Pacer()  # shared by the jobs: per-host and shared-cloud limits hold across them
    started = time.monotonic()

    def collect_group(group: list[tuple[str, Source]]) -> tuple[int, list[str]]:
        """Collect sources one after another, with this thread's own client and connection."""
        failed, failed_sources = 0, []
        index = Index.open(args.data_dir)
        try:
            with PoliteClient(args.contact, pacer=pacer) as client:
                for sid, source in group:
                    try:
                        failed += _collect_one(sid, source, client, store, index, args)
                    except RobotsDisallowed as exc:  # the site's choice, not a bug
                        failed += 1
                        failed_sources.append(sid)
                        log.warning(
                            "%s: skipped, robots.txt on %s disallows VahtiBot%s",
                            sid,
                            urlsplit(exc.url).netloc,
                            f" ({exc.rule})" if exc.rule else "",
                        )
                    except Exception as exc:  # one broken source must not stop the rest
                        failed += 1
                        failed_sources.append(sid)
                        log.error(
                            "%s: collect failed, skipping it: %s: %s",
                            sid,
                            type(exc).__name__,
                            exc,
                            exc_info=args.verbose,
                        )
        finally:
            index.close()
        return failed, failed_sources

    jobs = max(1, args.jobs)
    if jobs > 1 and not dbmod.is_postgres_url(dbmod.database_url()):
        log.info(
            "--jobs %d needs Postgres (VAHTI_DATABASE_URL); collecting one site at a time", jobs
        )
        jobs = 1
    groups = by_host(selected)
    failed = 0
    failed_sources: list[str] = []
    if jobs == 1:
        results = [collect_group(selected)]
    else:
        log.info("collecting %d sites with %d jobs", len(groups), jobs)
        Index.open(args.data_dir).close()  # applies any pending migration once, before the threads
        with ThreadPoolExecutor(max_workers=jobs) as pool:
            results = list(pool.map(collect_group, groups))
    for n, names in results:
        failed += n
        failed_sources += names
    print(
        f"Collected {len(selected)} sources in {_took(time.monotonic() - started)}, {jobs} at once"
    )
    if failed_sources:
        print(f"Sources that failed to collect: {', '.join(failed_sources)}")
    print(f"Output: {args.data_dir.resolve()}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
