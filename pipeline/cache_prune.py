"""Keep the raw store and the page text under a size, for the GitHub Actions cache.

    uv run python -m pipeline.cache_prune --data-dir data --keep-days 30 --max-gb 6

The Actions cache holds 10 GB per repository, and one cache entry is
restored and saved whole on every run. With every municipal council the raw
files grow by several GB a month (docs/storage.md), so before the pipeline
workflow saves the cache it deletes raw files fetched more than
``--keep-days`` ago, then the oldest of the rest until they fit in
``--max-gb``, and drops the page text (``data/text.sqlite``) of every file it
deleted. Nothing in the database changes: by then each file's text has been
extracted, split and filtered, and step 3 reads vote-list text from the
database. A complete archive belongs on your own machine (or R2); this is
only for the copy in Actions.

Collection does not depend on the files: a meeting that was collected is
skipped by its database row, so a deleted file is not downloaded again.
"""

from __future__ import annotations

import argparse
import logging
import os
import sqlite3
import sys
import time
from pathlib import Path

from .text_store import FILENAME

log = logging.getLogger(__name__)


def prune(data_dir: Path, keep_days: float, max_bytes: int, now: float | None = None) -> dict:
    """Delete raw files over the age and size limits; return what was done."""
    now = time.time() if now is None else now
    raw = Path(data_dir) / "raw"
    files = []
    for path in raw.rglob("*") if raw.exists() else []:
        if path.is_file() and not path.name.endswith(".part"):
            st = path.stat()
            files.append((st.st_mtime, st.st_size, path))
    files.sort(key=lambda f: f[0], reverse=True)  # newest first
    cutoff = now - keep_days * 86400
    kept_bytes = 0
    deleted: list[Path] = []
    for mtime, size, path in files:
        if mtime >= cutoff and kept_bytes + size <= max_bytes:
            kept_bytes += size
        else:
            deleted.append(path)
    for path in deleted:
        path.unlink(missing_ok=True)
    texts = _drop_text(Path(data_dir) / FILENAME, {p.stem for p in deleted})
    return {
        "files_kept": len(files) - len(deleted),
        "bytes_kept": kept_bytes,
        "files_deleted": len(deleted),
        "bytes_deleted": sum(f[1] for f in files) - kept_bytes,
        "text_files_dropped": texts,
    }


def _drop_text(path: Path, shas: set[str]) -> int:
    """Drop the page text of these raw files (named by sha256) and compact the file."""
    if not shas or not path.exists():
        return 0
    db = sqlite3.connect(path)
    try:
        before = db.total_changes
        db.executemany("DELETE FROM page_text WHERE sha256 = ?", [(s,) for s in shas])
        db.commit()
        dropped = db.total_changes - before
        if dropped:
            db.execute("VACUUM")
        return dropped
    finally:
        db.close()


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    p.add_argument("--data-dir", type=Path, default=Path(os.environ.get("VAHTI_DATA_DIR", "data")))
    p.add_argument(
        "--keep-days", type=float, default=30, help="keep files fetched this recently (default 30)"
    )
    p.add_argument(
        "--max-gb", type=float, default=6, help="and at most this much of them (default 6)"
    )
    args = p.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    stats = prune(args.data_dir, args.keep_days, int(args.max_gb * 1024**3))
    gb = 1024**3
    print(
        f"raw store: kept {stats['files_kept']} files ({stats['bytes_kept'] / gb:.2f} GB), "
        f"deleted {stats['files_deleted']} ({stats['bytes_deleted'] / gb:.2f} GB); "
        f"page text dropped for {stats['text_files_dropped']} pages"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
