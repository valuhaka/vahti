"""Build step 2a: turn raw documents into plain text, page by page.

Reads the queue (``document.extracted_at IS NULL``), writes the pages to
the local text store (pipeline/text_store.py) and one ``extraction`` row per
document to the database, then sets ``document.extracted_at``. Raw files are never modified.

Formats:

- HTML: block-aware text (one line per paragraph, heading, list item or
  table row; table cells separated by tabs). Navigation, scripts and lists
  that only link to other agenda items are dropped. One page.
- PDF: pymupdf text layer, one row per page. Pages with no text layer are
  OCR'd with the local Tesseract if ``ocr=True`` and Tesseract is installed;
  otherwise the document is marked ``needs_ocr`` so it can be redone later.
- DOCX: paragraphs from ``word/document.xml``. TXT: decoded as is.
- Anything else (images, spreadsheets, old .doc): ``unsupported``.
"""

from __future__ import annotations

import datetime as dt
import logging
import re
import shutil
import zipfile
from collections.abc import Iterable
from dataclasses import dataclass, field
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree

from selectolax.lexbor import LexborHTMLParser as HTMLParser

from . import text_store
from .adapters.base import decode_html
from .adapters.cloudnc import ITEM_HREF
from .console import Progress
from .db import Connection, Row

log = logging.getLogger(__name__)

# A PDF page with fewer characters than this is treated as having no text layer.
MIN_PAGE_CHARS = 20

_BLOCK_TAGS = {
    "address", "article", "aside", "blockquote", "dd", "div", "dl", "dt",
    "fieldset", "figcaption", "figure", "form", "h1", "h2", "h3", "h4", "h5",
    "h6", "hr", "li", "main", "ol", "p", "pre", "section", "table", "tbody",
    "thead", "tfoot", "tr", "ul", "caption",
}  # fmt: skip
_DROP_TAGS = {"script", "style", "noscript", "nav", "header", "footer", "template", "head"}


@dataclass
class Extracted:
    status: str  # 'ok' | 'empty' | 'needs_ocr' | 'unsupported' | 'error'
    method: str  # 'html' | 'pdf' | 'pdf+ocr' | 'docx' | 'txt' | ''
    pages: list[str] = field(default_factory=list)
    error: str | None = None


# --- HTML -------------------------------------------------------------------


def _is_item_link_list(node) -> bool:
    """A <ul>/<ol> whose every item is just a link to an agenda item (§)."""
    items = [c for c in node.iter() if c.tag == "li"]
    if not items:
        return False
    for li in items:
        links = li.css("a[href]")
        if len(links) != 1 or not ITEM_HREF.search(links[0].attributes.get("href") or ""):
            return False
        if _squash(li.text()) != _squash(links[0].text()):
            return False
    return True


def _squash(text: str) -> str:
    return " ".join(text.split())


def _walk(node, out: list[str]) -> None:
    for child in node.iter(include_text=True):
        tag = child.tag
        if tag == "-text":
            out.append(child.text_content or "")
            continue
        if tag in _DROP_TAGS or tag == "-comment":
            continue
        if tag in ("ul", "ol") and _is_item_link_list(child):
            continue
        if tag == "br":
            out.append("\n")
            continue
        if tag in ("td", "th"):
            out.append("\t")
            _walk(child, out)
            continue
        block = tag in _BLOCK_TAGS
        if block:
            out.append("\n")
        _walk(child, out)
        if block:
            out.append("\n")


def _tidy(raw: str) -> str:
    lines = []
    for line in raw.split("\n"):
        cells = [_squash(c) for c in line.split("\t")]
        cells = [c for c in cells if c]
        lines.append("\t".join(cells))
    text = "\n".join(lines)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def html_to_text(html: str) -> str:
    tree = HTMLParser(html)
    root = tree.body or tree.root
    if root is None:
        return ""
    out: list[str] = []
    _walk(root, out)
    # One line per block; blank lines between blocks carry no meaning in HTML.
    return re.sub(r"\n{2,}", "\n", _tidy("".join(out)))


# --- PDF --------------------------------------------------------------------


def tesseract_available() -> bool:
    return shutil.which("tesseract") is not None


def _quiet_mupdf():
    """pymupdf, with MuPDF's own messages kept from the terminal.

    MuPDF prints what it repairs in a broken PDF ("format error: No default
    Layer config", "FT_New_Memory_Face(...): unknown file format" for a
    damaged embedded font) straight to stderr, with no document named. The
    text is usually fine, so they go to the debug log (``-v``) instead.
    """
    import pymupdf

    pymupdf.TOOLS.mupdf_display_errors(False)
    pymupdf.TOOLS.mupdf_display_warnings(False)
    return pymupdf


def _mupdf_messages(pymupdf) -> None:
    messages = pymupdf.TOOLS.mupdf_warnings(reset=True)
    if messages:
        log.debug("MuPDF: %s", " | ".join(messages.splitlines()))


def pdf_to_pages(content: bytes, ocr: bool = False, ocr_language: str = "fin+swe") -> Extracted:
    pymupdf = _quiet_mupdf()
    try:
        return _pdf_to_pages(pymupdf, content, ocr, ocr_language)
    finally:
        _mupdf_messages(pymupdf)


def _pdf_to_pages(pymupdf, content: bytes, ocr: bool, ocr_language: str) -> Extracted:
    try:
        doc = pymupdf.open(stream=content, filetype="pdf")
    except Exception as exc:  # noqa: BLE001 - pymupdf raises several types
        return Extracted("error", "pdf", error=f"cannot open PDF: {exc}")
    pages: list[str] = []
    blank: list[int] = []
    used_ocr = False
    with doc:
        for page in doc:
            text = page.get_text("text", sort=True)
            if len(text.strip()) < MIN_PAGE_CHARS and ocr:
                try:
                    tp = page.get_textpage_ocr(language=ocr_language, dpi=300, full=True)
                    text = page.get_text("text", textpage=tp, sort=True)
                    used_ocr = True
                except Exception as exc:  # noqa: BLE001
                    log.warning("OCR failed on page %d: %s", page.number + 1, exc)
            if len(text.strip()) < MIN_PAGE_CHARS:
                blank.append(page.number + 1)
            pages.append(_tidy(text))
    method = "pdf+ocr" if used_ocr else "pdf"
    if len(blank) == len(pages):
        return Extracted("empty" if ocr else "needs_ocr", method, pages)
    if blank:
        # Some pages have text, some are scans (e.g. a signed vote list).
        note = f"pages without text: {blank}"
        return Extracted("ok" if ocr else "needs_ocr", method, pages, error=note)
    return Extracted("ok", method, pages)


# --- Other formats ----------------------------------------------------------

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def docx_to_text(content: bytes) -> str:
    with zipfile.ZipFile(BytesIO(content)) as zf:
        xml = zf.read("word/document.xml")
    root = ElementTree.fromstring(xml)
    paras = []
    for p in root.iter(f"{_W}p"):
        parts = []
        for node in p.iter():
            if node.tag == f"{_W}t" and node.text:
                parts.append(node.text)
            elif node.tag == f"{_W}tab":
                parts.append("\t")
        paras.append("".join(parts))
    return _tidy("\n".join(paras))


def extract_bytes(content: bytes, ext: str, ocr: bool = False) -> Extracted:
    ext = ext.lower()
    try:
        if ext == "pdf" or content.startswith(b"%PDF"):
            return pdf_to_pages(content, ocr=ocr)
        if ext in ("html", "htm"):
            text = html_to_text(decode_html(content))
            return Extracted("ok" if text else "empty", "html", [text])
        if ext == "docx":
            text = docx_to_text(content)
            return Extracted("ok" if text else "empty", "docx", [text])
        if ext == "txt":
            text = _tidy(content.decode("utf-8", errors="replace"))
            return Extracted("ok" if text else "empty", "txt", [text])
    except Exception as exc:  # noqa: BLE001 - one bad file must not stop the run
        return Extracted("error", ext, error=f"{type(exc).__name__}: {exc}")
    return Extracted("unsupported", "")


# --- Queue ------------------------------------------------------------------


def _now() -> str:
    return dt.datetime.now(dt.UTC).isoformat(timespec="seconds")


@dataclass
class ExtractStats:
    done: int = 0
    by_status: dict[str, int] = field(default_factory=dict)


def pending_documents(
    db: Connection, redo: Iterable[str] = (), limit: int | None = None
) -> list[Row]:
    """Documents in the queue, plus any whose last status is in ``redo``."""
    redo = list(redo)
    sql = (
        "SELECT d.* FROM document d LEFT JOIN extraction e ON e.document_id = d.id"
        " WHERE d.extracted_at IS NULL"
    )
    if redo:
        sql += f" OR e.status IN ({','.join('?' * len(redo))})"
    sql += " ORDER BY d.id"
    if limit:
        sql += f" LIMIT {int(limit)}"
    return db.execute(sql, redo).fetchall()


def save(db: Connection, document_id: int, result: Extracted) -> None:
    now = _now()
    text_store.save(db, document_id, result.pages)
    db.execute(
        "INSERT INTO extraction (document_id, status, method, pages, chars, error, extracted_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)"
        " ON CONFLICT(document_id) DO UPDATE SET status=excluded.status,"
        " method=excluded.method, pages=excluded.pages, chars=excluded.chars,"
        " error=excluded.error, extracted_at=excluded.extracted_at",
        (
            document_id,
            result.status,
            result.method,
            len(result.pages),
            sum(len(p) for p in result.pages),
            result.error,
            now,
        ),
    )
    db.execute("UPDATE document SET extracted_at = ? WHERE id = ?", (now, document_id))


def run(
    db: Connection,
    data_dir: Path,
    ocr: bool = False,
    redo: Iterable[str] = (),
    limit: int | None = None,
) -> ExtractStats:
    if ocr and not tesseract_available():
        log.warning("--ocr given but tesseract is not on PATH; scanned pages stay needs_ocr")
        ocr = False
    stats = ExtractStats()
    rows = pending_documents(db, redo, limit)
    with Progress("extract", len(rows), "documents") as progress:
        for row in rows:
            _extract_one(db, data_dir, row, ocr, stats)
            progress.step()
    return stats


def _extract_one(db: Connection, data_dir: Path, row: Row, ocr: bool, stats: ExtractStats) -> None:
    path = Path(data_dir) / row["r2_key"]
    if not path.exists():
        result = Extracted("error", "", error=f"missing file {row['r2_key']}")
    else:
        ext = path.suffix.lstrip(".")
        result = extract_bytes(path.read_bytes(), ext, ocr=ocr)
    save(db, row["id"], result)
    db.commit()
    stats.done += 1
    stats.by_status[result.status] = stats.by_status.get(result.status, 0) + 1
    if result.status == "error":
        log.warning("document %s: %s", row["id"], result.error)
