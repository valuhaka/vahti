"""Fill in document.bytes, each downloaded file's size, for the files stored
before the pipeline recorded it (supabase/migrations/*_document_bytes.sql).

Reads only the sizes of the raw files on this machine (``DATA_DIR/raw/``),
never their content. A document whose file is not here (collected on another
machine, or pruned from the Actions cache) keeps NULL and is counted as
unknown on the About page; run this again where the files are.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from . import db as dbmod

BATCH = 500


@dataclass
class SizeStats:
    filled: int = 0
    not_here: int = 0


def run(db: dbmod.Connection, data_dir: Path) -> SizeStats:
    stats = SizeStats()
    rows = db.execute("SELECT id, r2_key FROM document WHERE bytes IS NULL ORDER BY id").fetchall()
    pending: list[tuple[int, int]] = []
    for doc_id, key in rows:
        path = Path(data_dir) / key
        try:
            size = path.stat().st_size
        except OSError:
            stats.not_here += 1
            continue
        pending.append((size, doc_id))
        if len(pending) >= BATCH:
            _write(db, pending)
            stats.filled += len(pending)
            pending = []
    if pending:
        _write(db, pending)
        stats.filled += len(pending)
    return stats


def _write(db: dbmod.Connection, rows: list[tuple[int, int]]) -> None:
    db.executemany("UPDATE document SET bytes = ? WHERE id = ?", rows)
    db.commit()
