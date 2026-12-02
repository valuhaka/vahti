"""Adapter for Dynasty 10 public sites ("Dynasty tietopalvelu"), e.g.
luhva-d10julk.oncloudos.com (Länsi-Uudenmaan hyvinvointialue, LUVN).

Same vendor as CloudNC, older and differently shaped. Site structure, checked
on luhva-d10julk.oncloudos.com in November 2026:

- Body list ``/cgi/DREQUEST.PHP?page=meeting_handlers``: one row per body,
  linking ``DREQUEST.PHP?page=meetings&id=<bodyId>`` (Aluevaltuusto is 3).
- Body page ``DREQUEST.PHP?page=meetings&id=<bodyId>``: every meeting, all
  years, under "Vuosi 2026" style headings. Each row is a table row with the
  date (``06.10.2026``) in one cell and a link
  ``DREQUEST.PHP?page=meeting&id=<meetingId>`` whose text is the document
  type, "Pöytäkirja" or "Esityslista".
- Meeting page ``DREQUEST.PHP?page=meeting&id=<meetingId>``: the whole PDF
  (``/kokous/<meetingId>.PDF``, "Pöytäkirja PDF-muodossa") and a table of
  agenda items linking ``DREQUEST.PHP?page=meetingitem&id=<meetingId>-<n>``.
- Item page: the item text, a PDF of the same item
  (``/kokous/<meetingId>-<n>.PDF``, skipped as a duplicate of the HTML), the
  appeal instructions (``/kokous/<meetingId>-<x>-0.PDF``, skipped) and the
  attachments ``/kokous/<meetingId>-<n>-<attachmentId>.PDF``.

As with CloudNC, the parser matches URL patterns and link text, not CSS
classes. The fixtures in tests/fixtures/dynasty/ are hand-written from the
structure above; replace them with saved pages after the first live run.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Callable, Iterator
from urllib.parse import parse_qs, urljoin, urlsplit

from selectolax.lexbor import LexborHTMLParser as HTMLParser

from ..http import PoliteClient
from .base import DocumentRef, FetchedDocument, Meeting, Source, decode_html, fetch_file, find_body
from .cloudnc import _filename, _parse_date, _status_from_label, _text

log = logging.getLogger(__name__)

# /kokous/2025458.PDF, /kokous/2025458-8.PDF, /kokous/2025458-8-102547.PDF
KOKOUS_FILE = re.compile(r"/kokous/(\d+)(?:-(\d+))?(?:-(\d+))?\.[A-Za-z0-9]+$", re.IGNORECASE)
SECTION_CELL = re.compile(r"^\s*(?:§\s*)?(\d{1,4}[a-z]?)\s*(?:§)?\s*$", re.IGNORECASE)

_STATUS_RANK = {"minutes": 3, "minutes_unchecked": 2, "agenda": 1, "unknown": 0}


def _query(url: str) -> tuple[str, dict[str, str]]:
    parts = urlsplit(url)
    q = {k.lower(): v[0] for k, v in parse_qs(parts.query).items() if v}
    return parts.path, q


def dynasty_link(url: str, page: str) -> str | None:
    """The ``id`` of a ``DREQUEST.PHP?page=<page>&id=...`` link, else None."""
    path, q = _query(url)
    if not path.lower().endswith("/drequest.php"):
        return None
    if q.get("page", "").lower() != page:
        return None
    return q.get("id") or None


def _row_of(node):
    while node is not None and node.tag != "tr":
        node = node.parent
    return node


def parse_body_page(html: str, page_url: str, source: Source) -> list[Meeting]:
    """Meetings listed on a body page, in page order (newest first)."""
    tree = HTMLParser(html)
    found: dict[str, Meeting] = {}
    order: list[str] = []
    for a in tree.css("a[href]"):
        url = urljoin(page_url, a.attributes.get("href") or "")
        if not dynasty_link(url, "meeting"):
            continue
        label = _text(a)
        row = _row_of(a)
        context = _text(row) if row is not None else label
        held_on = _parse_date(context) or _parse_date(label)
        if held_on is None:
            log.warning("No date for meeting link %r (%s)", label, url)
            continue
        status = _status_from_label(context if row is not None else label)
        meeting = Meeting(source=source, held_on=held_on, source_url=url, status=status,
                          title=f"{source.body_name_fi} {label} {held_on:%d.%m.%Y}")  # fmt: skip
        prev = found.get(url)
        if prev is None:
            order.append(url)
            found[url] = meeting
        elif _STATUS_RANK[meeting.status] > _STATUS_RANK[prev.status]:
            found[url] = meeting
    return [found[u] for u in order]


def _section_from_row(row, item_no: str) -> str:
    """The § number from the item's table row, else the item's order number."""
    if row is not None:
        for cell in row.css("td, th"):
            m = SECTION_CELL.match(_text(cell))
            if m:
                return m.group(1).lower()
    return item_no


def parse_item_links(html: str, page_url: str, meeting_id: str) -> list[DocumentRef]:
    """Agenda items of a meeting page, in page order."""
    tree = HTMLParser(html)
    refs: dict[str, DocumentRef] = {}
    for a in tree.css("a[href]"):
        url = urljoin(page_url, a.attributes.get("href") or "")
        item_id = dynasty_link(url, "meetingitem")
        if not item_id or "-" not in item_id:
            continue
        mid, _, no = item_id.partition("-")
        if mid != meeting_id or url in refs:
            continue
        label = _text(a)
        if label.lower() in ("edellinen asia", "seuraava asia"):
            continue
        refs[url] = DocumentRef(
            kind="item",
            source_url=url,
            title=label,
            section_no=_section_from_row(_row_of(a), no),
        )
    return list(refs.values())


def parse_files(
    html: str, page_url: str, meeting_id: str
) -> list[tuple[str, str, str | None, str | None]]:
    """``/kokous/`` file links as (url, title, item no, attachment id)."""
    tree = HTMLParser(html)
    out: dict[str, tuple[str, str, str | None, str | None]] = {}
    for a in tree.css("a[href]"):
        url = urljoin(page_url, a.attributes.get("href") or "")
        m = KOKOUS_FILE.search(urlsplit(url).path)
        if not m or m.group(1) != meeting_id or url in out:
            continue
        out[url] = (url, _text(a), m.group(2), m.group(3))
    return list(out.values())


def parse_body_list(html: str, page_url: str) -> list[tuple[str, str]]:
    """(name, url) of every body on a ``page=meeting_handlers`` list."""
    tree = HTMLParser(html)
    out: dict[str, str] = {}
    for a in tree.css("a[href]"):
        url = urljoin(page_url, a.attributes.get("href") or "")
        if dynasty_link(url, "meetings") and url not in out:
            out[url] = _text(a)
    return [(name, url) for url, name in out.items()]


class DynastyAdapter:
    platform = "dynasty"

    def __init__(self, client: PoliteClient) -> None:
        self.client = client

    def body_url(self, source: Source) -> str:
        """The body's meeting list. A ``body_path`` without ``page=meetings``
        (for example ``/cgi/DREQUEST.PHP``) means the body id is not known:
        it is looked up by name on that site's list of bodies."""
        url = urljoin(source.base_url.rstrip("/") + "/", source.body_path.lstrip("/"))
        if dynasty_link(url, "meetings"):
            return url
        path = urlsplit(url).path
        if not path.lower().endswith("drequest.php"):
            path = path.rstrip("/") + "/cgi/DREQUEST.PHP"
        handlers = urljoin(url, path) + "?page=meeting_handlers"
        html, final = self._html(handlers)
        bodies = parse_body_list(html, final)
        found = find_body(bodies, [source.body_name_fi, source.body_name_sv or ""])
        if not found:
            names = ", ".join(n for n, _ in bodies) or "none"
            raise LookupError(
                f"{source.org}: no body named {source.body_name_fi!r} on {handlers}"
                f" (bodies listed: {names})"
            )
        log.info("%s: %s is %s", source.org, source.body_name_fi, found)
        return found

    def _html(self, url: str) -> tuple[str, str]:
        resp = self.client.get(url)
        return decode_html(resp.content, resp.charset_encoding), str(resp.url)

    def list_meetings(self, source: Source) -> Iterator[Meeting]:
        html, url = self._html(self.body_url(source))
        for meeting in parse_body_page(html, url, source):
            if source.since and meeting.held_on < source.since:
                continue
            yield meeting

    def _get(self, ref: DocumentRef) -> FetchedDocument:
        resp = self.client.get(ref.source_url)
        return FetchedDocument(
            ref=ref,
            content=resp.content,
            content_type=resp.headers.get("content-type", "").split(";")[0].strip(),
            filename=_filename(resp.headers.get("content-disposition")),
            extra={"charset": resp.charset_encoding},
        )

    def fetch_documents(
        self,
        meeting: Meeting,
        skip: Callable[[str], bool] = lambda url: False,
        on_missing: Callable[[DocumentRef, int], None] | None = None,
    ) -> Iterator[FetchedDocument]:
        """Yield the meeting page, the whole PDF, every item page and every
        attachment. ``skip(url)`` avoids re-downloading files already held;
        HTML pages are always fetched because they list the attachments.
        """
        meeting_id = dynasty_link(meeting.source_url, "meeting")
        if not meeting_id:
            raise ValueError(f"not a Dynasty meeting URL: {meeting.source_url}")
        page = self._get(
            DocumentRef(kind="meeting_page", source_url=meeting.source_url, title=meeting.title)
        )
        yield page
        html = decode_html(page.content, page.extra.get("charset"))

        main_kind = "agenda" if meeting.status == "agenda" else "minutes"
        seen: set[str] = set()
        for url, title, item_no, _att in parse_files(html, meeting.source_url, meeting_id):
            seen.add(url)
            if item_no is None and not skip(url):
                ref = DocumentRef(kind=main_kind, source_url=url, title=title)
                if doc := fetch_file(self._get, ref, on_missing):
                    yield doc

        for ref in parse_item_links(html, meeting.source_url, meeting_id):
            item = self._get(ref)
            yield item
            item_html = decode_html(item.content, item.extra.get("charset"))
            _, q = _query(ref.source_url)
            this_no = q["id"].partition("-")[2]
            for url, title, item_no, att in parse_files(item_html, ref.source_url, meeting_id):
                # Same-item PDF duplicates the HTML; attachment id 0 is the
                # generic appeal instructions.
                if url in seen or att is None or att == "0" or item_no != this_no:
                    continue
                seen.add(url)
                if skip(url):
                    continue
                att_ref = DocumentRef(
                    kind="attachment", source_url=url, title=title, section_no=ref.section_no
                )
                if doc := fetch_file(self._get, att_ref, on_missing):
                    yield doc
