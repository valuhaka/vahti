"""Build step 2b: one ``agenda_item`` row per § of each meeting.

Two sources, in order of preference:

1. Item pages (``document.kind = 'item'``). CloudNC publishes every § as its
   own page, so the split is already done; we only cut away the page chrome
   above the § heading.
2. The whole-minutes PDF (``document.kind = 'minutes'``), split on § headings.
   Used for any § that has no item page, and to record which PDF page each §
   starts on (``minutes_page``), so the site can link to the exact page.

Re-running is safe: rows are upserted on (meeting_id, section_no), so their
ids stay stable for the votes that will reference them in step 5. When a
meeting was collected twice (unchecked, then approved minutes), the newest
download of each URL wins.

``run`` splits only the meetings with a document extracted since the
meeting was last split (or never split); ``run(db, everything=True)`` does
every meeting, after a change to the splitting itself. A meeting whose text
is not here (the database is shared but the raw files and text store are
not, as in GitHub Actions) is left as it is, never overwritten with empty
text.
"""

from __future__ import annotations

import bisect
import datetime as dt
import logging
import re
from dataclasses import dataclass, field

from . import item_text, text_store
from .console import Progress
from .db import Connection, Row

log = logging.getLogger(__name__)

# A § heading at the start of a line: "§ 104 Title", "§104", "104 § Title".
# "104 §:n" (a reference to a law section) is not a heading.
HEADING_RE = re.compile(
    r"^[ \t]*(?:§[ \t]*(?P<a>\d{1,4}[a-z]?)\b(?P<ta>[^\n]*)"
    r"|(?P<b>\d{1,4}[a-z]?)[ \t]*§(?![:\w])(?P<tb>[^\n]*))",
    re.MULTILINE,
)
SECTION_IN_TITLE = re.compile(r"§\s*(\d+[a-z]?)", re.IGNORECASE)
_TOC_PAGE = re.compile(r"[\s.]*\d{1,3}\s*$")  # "....... 12" at the end of a TOC line
PAGE_BREAK = "\n\f\n"
# Meetings split between commits, so a stopped run keeps most of its work.
COMMIT_EVERY = 20


@dataclass
class Section:
    section_no: str
    title: str
    text: str
    start_page: int  # 1-based


def section_key(no: str) -> tuple[int, str]:
    m = re.match(r"(\d+)(.*)", no)
    return (int(m.group(1)), m.group(2)) if m else (0, no)


def _clean_title(raw: str) -> str:
    title = _TOC_PAGE.sub("", raw).strip(" \t.-–:")
    return " ".join(title.split())


def _longest_increasing(items: list[tuple[int, tuple[int, str]]]) -> list[int]:
    """Indices of a longest strictly increasing subsequence of the keys."""
    if not items:
        return []
    tails: list[tuple[int, str]] = []
    tail_idx: list[int] = []
    prev = [-1] * len(items)
    for i, (_, key) in enumerate(items):
        j = bisect.bisect_left(tails, key)
        if j == len(tails):
            tails.append(key)
            tail_idx.append(i)
        else:
            tails[j] = key
            tail_idx[j] = i
        prev[i] = tail_idx[j - 1] if j else -1
    out = []
    k = tail_idx[-1]
    while k != -1:
        out.append(k)
        k = prev[k]
    return out[::-1]


def split_pages(pages: list[str]) -> list[Section]:
    """Split the pages of a minutes PDF into § sections.

    Page headers often repeat the § number on every page of an item, and the
    table of contents lists every § once more, so a heading alone is not
    enough. For each § number the longest stretch of text that follows one of
    its headings wins (TOC entries are short); headings out of order (law
    references that happen to start a line) are then dropped by keeping the
    longest increasing run of § numbers.
    """
    full = PAGE_BREAK.join(pages)
    starts = []
    pos = 0
    for p in pages:
        starts.append(pos)
        pos += len(p) + len(PAGE_BREAK)

    def page_of(offset: int) -> int:
        return bisect.bisect_right(starts, offset)

    hits = []
    for m in HEADING_RE.finditer(full):
        no = (m.group("a") or m.group("b")).lower()
        title = m.group("ta") if m.group("a") else m.group("tb")
        hits.append((m.start(), m.end(), no, title or ""))
    if not hits:
        return []

    # Chunks between consecutive headings, merging repeats of the same §.
    chunks: list[list] = []  # [start, end, no, title]
    for i, (start, _end, no, title) in enumerate(hits):
        end = hits[i + 1][0] if i + 1 < len(hits) else len(full)
        if chunks and chunks[-1][2] == no:
            chunks[-1][1] = end
        else:
            chunks.append([start, end, no, title])

    best: dict[str, list] = {}
    for c in chunks:
        if c[2] not in best or (c[1] - c[0]) > (best[c[2]][1] - best[c[2]][0]):
            best[c[2]] = c
    ordered = sorted(best.values(), key=lambda c: c[0])
    keep = [ordered[i] for i in _longest_increasing([(c[0], section_key(c[2])) for c in ordered])]

    sections = []
    for i, (start, _end, no, title) in enumerate(keep):
        end = keep[i + 1][0] if i + 1 < len(keep) else len(full)
        text = full[start:end].replace("\f", "").strip()
        clean = _clean_title(title)
        if not clean:
            # Title on the line after a bare "§ 104".
            rest = [ln for ln in text.split("\n")[1:] if ln.strip()]
            clean = _clean_title(rest[0]) if rest else ""
        sections.append(Section(no, clean, re.sub(r"\n{3,}", "\n\n", text), page_of(start)))
    return sections


# Where the list of the meeting's other items starts at the foot of an item
# page ("Käsitellyt asiat" on CloudNC; "Behandlade ärenden" in Swedish).
_ITEM_LIST_HEAD = re.compile(
    r"^[ \t]*(?:Käsitellyt asiat|Behandlade ärenden|Muut asiat|Övriga ärenden)[ \t]*$",
    re.MULTILINE | re.IGNORECASE,
)
_ITEM_LIST_LINE = re.compile(r"^[ \t]*§[ \t]*\d{1,4}[a-z]?\b.*$", re.MULTILINE)


def item_body(text: str, section_no: str) -> str:
    """Cut an item page's text to the item itself.

    Starts at the item's own § heading, which CloudNC may print as "§ 33" or
    as "§" and "33" on separate lines, and ends before the list of the
    meeting's other items at the foot of the page. That list repeats
    "§ 33 Title" too, so the first heading wins, not the last.
    """
    no = re.escape(section_no)
    pat = re.compile(rf"^[ \t]*(?:§\s*{no}\b|{no}[ \t]*§)", re.MULTILINE | re.IGNORECASE)
    heading = pat.search(text)
    start = heading.start() if heading else 0
    body = text[start:]
    if m := _ITEM_LIST_HEAD.search(body, 1):
        body = body[: m.start()]
    else:
        # No list heading: drop a trailing run of three or more "§ N Title" lines.
        lines = body.rstrip().split("\n")
        cut = len(lines)
        while cut > 1 and _ITEM_LIST_LINE.match(lines[cut - 1]):
            cut -= 1
        if len(lines) - cut >= 3:
            body = "\n".join(lines[:cut])
    body = body.strip()
    # Join a bare "§" with the number on the next line: "§\n33\nTitle" -> "§ 33 Title".
    return re.sub(rf"\A§\s*\n\s*({no})\s*\n", r"§ \1 ", body, flags=re.IGNORECASE)


def _title_without_section(title: str | None) -> str:
    return re.sub(r"^\s*§\s*\d+[a-z]?\s*", "", title or "").strip()


def _latest_docs(db: Connection, meeting_id: int, kind: str) -> list[Row]:
    """Newest successfully extracted download of each URL of this kind."""
    return db.execute(
        "SELECT d.* FROM document d JOIN extraction e ON e.document_id = d.id"
        " WHERE d.meeting_id = ? AND d.kind = ? AND e.status IN ('ok', 'needs_ocr')"
        " AND d.id = (SELECT d2.id FROM document d2 JOIN extraction e2 ON e2.document_id = d2.id"
        "             WHERE d2.meeting_id = d.meeting_id AND d2.source_url = d.source_url"
        "             AND e2.status IN ('ok', 'needs_ocr')"
        "             ORDER BY d2.fetched_at DESC, d2.id DESC LIMIT 1)"
        " ORDER BY d.id",
        (meeting_id, kind),
    ).fetchall()


class TextNotHere(Exception):
    """A document the meeting's split needs has no text on this machine."""


def _pages(db: Connection, document_id: int) -> list[str]:
    found = text_store.pages_or_none(db, document_id)
    if found is None:
        raise TextNotHere(document_id)
    return found


@dataclass
class SplitStats:
    meetings: int = 0
    from_item_pages: int = 0
    from_minutes_pdf: int = 0
    # Meetings left as they were: a document's text is not on this machine.
    no_text: int = 0
    # The meetings split this run, for the vote filter.
    meeting_ids: list[int] = field(default_factory=list)


def split_meeting(db: Connection, meeting_id: int, stats: SplitStats) -> None:
    try:
        _split_meeting(db, meeting_id, stats)
    except TextNotHere as exc:
        stats.no_text += 1
        log.debug("meeting %s: text of document %s not here; left as it is", meeting_id, exc)


def _split_meeting(db: Connection, meeting_id: int, stats: SplitStats) -> None:
    now = dt.datetime.now(dt.UTC).isoformat(timespec="seconds")

    minutes = _latest_docs(db, meeting_id, "minutes")
    pdf_doc = max(minutes, key=lambda r: (r["fetched_at"], r["id"])) if minutes else None
    pdf_sections = (
        {s.section_no: s for s in split_pages(_pages(db, pdf_doc["id"]))} if pdf_doc else {}
    )

    rows: dict[str, dict] = {}
    for doc in _latest_docs(db, meeting_id, "item"):
        no = doc["section_no"]
        if not no:
            m = SECTION_IN_TITLE.search(doc["title"] or "")
            no = m.group(1) if m else None
        if not no:
            continue
        no = no.lower()
        text = item_body("\n".join(_pages(db, doc["id"])), no)
        pdf_sec = pdf_sections.get(no)
        rows[no] = {
            "title": _title_without_section(doc["title"]) or (pdf_sec.title if pdf_sec else ""),
            "text": text,
            "document_id": doc["id"],
            "source": "item_page",
            "minutes_page": pdf_sec.start_page if pdf_sec else None,
        }
    for no, sec in pdf_sections.items():
        if no in rows:
            continue
        rows[no] = {
            "title": sec.title,
            "text": sec.text,
            "document_id": pdf_doc["id"],
            "source": "minutes_pdf",
            "minutes_page": sec.start_page,
        }

    for no, r in rows.items():
        db.execute(
            "INSERT INTO agenda_item (meeting_id, section_no, title, text, text_z, document_id,"
            " source, minutes_document_id, minutes_page, updated_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
            " ON CONFLICT(meeting_id, section_no) DO UPDATE SET title=excluded.title,"
            " text=excluded.text, text_z=excluded.text_z, document_id=excluded.document_id,"
            " source=excluded.source,"
            " minutes_document_id=excluded.minutes_document_id,"
            " minutes_page=excluded.minutes_page, updated_at=excluded.updated_at",
            (
                meeting_id,
                no,
                r["title"],
                *item_text.columns(r["text"]),
                r["document_id"],
                r["source"],
                pdf_doc["id"] if pdf_doc and r["minutes_page"] else None,
                r["minutes_page"],
                now,
            ),
        )
    for r in rows.values():
        if r["source"] == "item_page":
            stats.from_item_pages += 1
        else:
            stats.from_minutes_pdf += 1
    if rows:
        stats.meetings += 1
        stats.meeting_ids.append(meeting_id)


def meetings_to_split(db: Connection) -> list[int]:
    """Meetings with an item page or minutes PDF extracted after the
    meeting's agenda items were last written, or with no items yet."""
    return [
        row[0]
        for row in db.execute(
            "SELECT m.id FROM meeting m"
            " JOIN document d ON d.meeting_id = m.id AND d.kind IN ('item', 'minutes')"
            " JOIN extraction e ON e.document_id = d.id AND e.status IN ('ok', 'needs_ocr')"
            " LEFT JOIN (SELECT meeting_id, max(updated_at) AS split_at FROM agenda_item"
            "            GROUP BY meeting_id) s ON s.meeting_id = m.id"
            " WHERE s.split_at IS NULL OR e.extracted_at > s.split_at"
            " GROUP BY m.id, m.held_on ORDER BY m.held_on, m.id"
        ).fetchall()
    ]


def run(db: Connection, *, everything: bool = False) -> SplitStats:
    stats = SplitStats()
    if everything:
        meetings = [r[0] for r in db.execute("SELECT id FROM meeting ORDER BY held_on, id")]
    else:
        meetings = meetings_to_split(db)
    with Progress("split", len(meetings), "meetings") as progress:
        for n, meeting_id in enumerate(meetings, 1):
            split_meeting(db, meeting_id, stats)
            if n % COMMIT_EVERY == 0:
                # Keep what is done if the run is stopped (a CI time limit).
                db.commit()
            progress.step()
    db.commit()
    return stats
