"""Local store of extracted page text, next to the raw files.

Build step 2 turns each raw file into plain text, page by page. Only the
pipeline reads that text (splitting into agenda items, the vote filter, vote
extraction, ``explain``); the site never does. It was 43% of the Supabase
database, so it lives here instead: a SQLite file ``<data dir>/text.sqlite``
beside ``<data dir>/raw/``, whichever database the pipeline writes to.

Text is keyed by the raw file's sha256, not by ``document.id``, so it means
the same thing for the local database and Supabase, and a file collected
twice is stored once. It is a cache: it can always be made again from the
raw file, and ``pages`` does that when a page set is missing (a new machine,
a cleared cache) and the raw file is there. What extraction found (status,
method, page and character counts) stays in the database's ``extraction``
table.

The GitHub Actions pipeline keeps this file in the Actions cache with
``data/raw`` (.github/workflows/pipeline.yml).
"""

from __future__ import annotations

import logging
import sqlite3
from collections.abc import Sequence
from pathlib import Path

from . import db as dbmod
from .db import Connection

log = logging.getLogger(__name__)

FILENAME = "text.sqlite"

_SCHEMA = """
CREATE TABLE IF NOT EXISTS page_text (
  sha256 TEXT NOT NULL,            -- of the raw file (document.sha256)
  page_no INTEGER NOT NULL,        -- 1, 2, ...; HTML and DOCX are a single page 1
  text TEXT NOT NULL,
  PRIMARY KEY (sha256, page_no)
);
"""


class TextStore:
    _open: dict[Path, TextStore] = {}

    def __init__(self, path: Path) -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.path)
        self.db.executescript(_SCHEMA)

    @classmethod
    def for_data_dir(cls, data_dir: Path) -> TextStore:
        """One shared store per data directory for the life of the process."""
        path = (Path(data_dir) / FILENAME).resolve()
        store = cls._open.get(path)
        if store is None or not path.exists():
            store = cls._open[path] = cls(path)
        return store

    def get(self, sha256: str) -> list[str] | None:
        rows = self.db.execute(
            "SELECT text FROM page_text WHERE sha256 = ? ORDER BY page_no", (sha256,)
        ).fetchall()
        return [r[0] for r in rows] if rows else None

    def put(self, sha256: str, pages: Sequence[str]) -> None:
        self.db.execute("DELETE FROM page_text WHERE sha256 = ?", (sha256,))
        self.db.executemany(
            "INSERT INTO page_text (sha256, page_no, text) VALUES (?, ?, ?)",
            [(sha256, i, text) for i, text in enumerate(pages, start=1)],
        )
        self.db.commit()

    def close(self) -> None:
        self.db.close()
        self._open.pop(self.path.resolve(), None)


def store_for(db: Connection) -> TextStore:
    data_dir = dbmod.data_dir_of(db)
    if data_dir is None:
        raise RuntimeError("this connection has no data directory; open it with db.connect")
    return TextStore.for_data_dir(data_dir)


def save(db: Connection, document_id: int, pages: Sequence[str]) -> None:
    sha = db.execute("SELECT sha256 FROM document WHERE id = ?", (document_id,)).fetchone()[0]
    store_for(db).put(sha, pages)


def pages(db: Connection, document_id: int) -> list[str]:
    """A document's extracted text, one string per page; [] if it has none.

    Missing from the store but extracted before (the store was made on
    another machine, or cleared): extracted again from the raw file, the
    same way, and kept."""
    doc = db.execute(
        "SELECT d.sha256, d.r2_key, e.status, e.method FROM document d"
        " LEFT JOIN extraction e ON e.document_id = d.id WHERE d.id = ?",
        (document_id,),
    ).fetchone()
    if doc is None:
        return []
    store = store_for(db)
    found = store.get(doc[0])
    if found is not None:
        return found
    if doc[2] not in ("ok", "needs_ocr", "empty"):
        return []
    path = store.path.parent / doc[1]
    if not path.exists():
        log.debug("document %s: no text stored and no raw file %s", document_id, doc[1])
        return []
    from .extract_text import extract_bytes, tesseract_available

    ocr = doc[3] == "pdf+ocr" and tesseract_available()
    result = extract_bytes(path.read_bytes(), path.suffix.lstrip("."), ocr=ocr)
    store.put(doc[0], result.pages)
    return result.pages


def text(db: Connection, document_id: int) -> str:
    return "\n".join(pages(db, document_id))


def move_from_database(db: Connection, store: TextStore, batch: int = 2000) -> int:
    """Copy a ``document_text`` table (the old place of this text) into the
    store, then drop it. Returns the number of pages moved. Commits."""
    if "document_text" not in dbmod.tables(db):
        return 0
    moved = 0
    last = (0, 0)
    while True:
        rows = db.execute(
            "SELECT t.document_id, t.page_no, t.text, d.sha256 FROM document_text t"
            " JOIN document d ON d.id = t.document_id"
            " WHERE t.document_id > ? OR (t.document_id = ? AND t.page_no > ?)"
            " ORDER BY t.document_id, t.page_no LIMIT ?",
            (last[0], last[0], last[1], batch),
        ).fetchall()
        if not rows:
            break
        store.db.executemany(
            "INSERT INTO page_text (sha256, page_no, text) VALUES (?, ?, ?)"
            " ON CONFLICT(sha256, page_no) DO UPDATE SET text = excluded.text",
            [(r[3], r[1], r[2]) for r in rows],
        )
        store.db.commit()
        moved += len(rows)
        last = (rows[-1][0], rows[-1][1])
    db.execute("DROP TABLE document_text")
    db.commit()
    log.info("moved %d pages of text from the database to %s", moved, store.path)
    return moved
