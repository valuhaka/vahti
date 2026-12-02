"""Adapter for CloudNC (Dynasty) publication sites, e.g. pirha.cloudnc.fi.

Site structure (checked on pirha.cloudnc.fi, November 2026):

- Body page ``/fi-FI/Toimielimet/<Body>``: every meeting of every year on one
  page, under headings like "Pöytäkirjat 2025". Each meeting is a link
  ``/fi-FI/Toimielimet/<Body>/Kokous_<D><M><YYYY>`` with text like
  "Kokous 3.11.2025 Pöytäkirja" or "... Pöytäkirja (tarkastamaton)".
- Meeting page: a download link for the whole minutes PDF
  (``/download/noname/{GUID}/<id>``, link text "Lataa"), the attendee list,
  and the agenda items (§) as links ``/fi-FI/content/<itemId>/<meetingId>``.
- Item page: the item text (Perustelut, Ehdotus, Päätös, Kokouskäsittely ...)
  and attachment links ``/download/noname/{GUID}/<id>``.

The parser matches on URL patterns and link text only, never on CSS classes,
because the markup was not inspected in detail. If the site changes layout,
the tests in tests/test_cloudnc.py show what is expected.
"""

from __future__ import annotations

import contextlib
import datetime as dt
import logging
import re
from collections import deque
from collections.abc import Callable, Iterator
from urllib.parse import urldefrag, urljoin, urlsplit

from selectolax.lexbor import LexborHTMLParser as HTMLParser

from ..http import PoliteClient
from .base import DocumentRef, FetchedDocument, Meeting, Source, fetch_file, find_body

log = logging.getLogger(__name__)

MEETING_HREF = re.compile(r"/Toimielimet/[^/]+/Kokous_\d+/?$", re.IGNORECASE)
ITEM_HREF = re.compile(r"/content/(\d+)/(\d+)/?$")
DOWNLOAD_HREF = re.compile(r"/download/", re.IGNORECASE)
DATE_RE = re.compile(r"(\d{1,2})\.(\d{1,2})\.(\d{4})")
SLUG_DIGITS = re.compile(r"/Kokous_(\d{2,4})(\d{4})/?$", re.IGNORECASE)
SECTION_RE = re.compile(r"§\s*(\d+[a-z]?)", re.IGNORECASE)
LOCALE_SEGMENT = re.compile(r"^/([a-z]{2}-[A-Z]{2})/")


def _text(node) -> str:
    return " ".join(node.text(separator=" ").split())


def _parse_date(text: str) -> dt.date | None:
    m = DATE_RE.search(text)
    if not m:
        return None
    day, month, year = (int(g) for g in m.groups())
    try:
        return dt.date(year, month, day)
    except ValueError:
        return None


# An undated link is a fresh agenda, so a slug that reads two ways is taken
# as the date within this many days of today, when only one of them is.
FRESH_AGENDA_DAYS = 60


def _date_from_slug(url: str, near: dt.date | None = None) -> dt.date | None:
    """Date in a meeting URL ``.../Kokous_<D><M><YYYY>``. Kokous_18112026 is
    18.11.2026. Kokous_1122026 could be 1.12. or 11.2.: given ``near``
    (today), the one within FRESH_AGENDA_DAYS of it, if only one is; else None."""
    m = SLUG_DIGITS.search(urlsplit(url).path)
    if not m:
        return None
    dm, year = m.group(1), int(m.group(2))
    dates = set()
    for i in (1, 2):
        day, month = dm[:i], dm[i:]
        if not 1 <= len(month) <= 2:
            continue
        with contextlib.suppress(ValueError):
            dates.add(dt.date(year, int(month), int(day)))
    if len(dates) == 1:
        return dates.pop()
    if near is not None:
        close = [d for d in dates if abs((d - near).days) <= FRESH_AGENDA_DAYS]
        if len(close) == 1:
            return close[0]
    return None


def _status_from_label(text: str) -> str:
    low = text.lower()
    # Swedish-language sites (Pohjanmaa, Uusimaa) say Protokoll, "ojusterat"
    # (unchecked) and Föredragningslista.
    if "pöytäkirja" in low or "protokoll" in low:
        unchecked = ("tarkastamaton", "ojusterat", "ojusterad", "ogranskat")
        return "minutes_unchecked" if any(w in low for w in unchecked) else "minutes"
    if "esityslista" in low or "föredragningslista" in low:
        return "agenda"
    return "unknown"


_STATUS_RANK = {"minutes": 3, "minutes_unchecked": 2, "agenda": 1, "unknown": 0}


def parse_body_page(
    html: str, page_url: str, source: Source, today: dt.date | None = None
) -> list[Meeting]:
    """Return the meetings linked from a body page, newest first as listed."""
    tree = HTMLParser(html)
    found: dict[str, Meeting] = {}
    order: list[str] = []
    for a in tree.css("a[href]"):
        href = a.attributes.get("href") or ""
        url = urljoin(page_url, href)
        if not MEETING_HREF.search(urlsplit(url).path):
            continue
        label = _text(a)
        # Usually "Kokous 18.11.2026 Esityslista"; a fresh agenda may be
        # linked as plain "Esityslista", with the date only in the URL.
        held_on = _parse_date(label) or _date_from_slug(url, today or dt.date.today())
        if held_on is None:
            log.warning("No date in meeting link %r (%s)", label, url)
            continue
        meeting = Meeting(
            source=source,
            held_on=held_on,
            source_url=url,
            status=_status_from_label(label),
            title=label
            if DATE_RE.search(label)
            else f"Kokous {held_on.day}.{held_on.month}.{held_on.year} {label}",
        )
        prev = found.get(url)
        if prev is None:
            order.append(url)
            found[url] = meeting
        elif _STATUS_RANK[meeting.status] > _STATUS_RANK[prev.status]:
            found[url] = meeting
    return [found[u] for u in order]


def parse_item_links(html: str, page_url: str) -> list[DocumentRef]:
    """Agenda-item (§) links on a meeting or item page, in page order.

    Only links in the page's own language count. A bilingual site's item page
    links its other language version ("På svenska" to /sv-FI/content/...),
    which is a translation of the same §, and often 404s when the item was
    never translated.
    """
    tree = HTMLParser(html)
    refs: dict[str, DocumentRef] = {}
    page_locale = LOCALE_SEGMENT.match(urlsplit(page_url).path)
    for a in tree.css("a[href]"):
        # "#ContentStart" and "#<earlier handling>" anchors point into the same
        # page; without the fragment they are the same item, fetched once.
        url = urldefrag(urljoin(page_url, a.attributes.get("href") or "")).url
        path = urlsplit(url).path
        if not ITEM_HREF.search(path):
            continue
        if page_locale and not path.startswith(page_locale.group(0)):
            continue
        label = _text(a)
        sec = SECTION_RE.search(label)
        if url not in refs or (sec and refs[url].section_no is None):
            refs[url] = DocumentRef(
                kind="item",
                source_url=url,
                title=label,
                section_no=sec.group(1) if sec else None,
            )
    return list(refs.values())


def parse_download_links(html: str, page_url: str, kind: str) -> list[DocumentRef]:
    tree = HTMLParser(html)
    refs: dict[str, DocumentRef] = {}
    for a in tree.css("a[href]"):
        url = urljoin(page_url, a.attributes.get("href") or "")
        if not DOWNLOAD_HREF.search(urlsplit(url).path):
            continue
        if url not in refs:
            refs[url] = DocumentRef(kind=kind, source_url=url, title=_text(a))
    return list(refs.values())


def _filename(content_disposition: str | None) -> str | None:
    if not content_disposition:
        return None
    m = re.search(r"filename\*=(?:UTF-8'')?\"?([^\";]+)", content_disposition, re.I)
    if not m:
        m = re.search(r'filename="?([^";]+)', content_disposition, re.I)
    return m.group(1).strip() if m else None


BODY_HREF = re.compile(r"/Toimielimet/([^/]+)/?$", re.IGNORECASE)


def parse_body_list(html: str, page_url: str) -> list[tuple[str, str]]:
    """(name, url) of every body linked from a ``/fi-FI/Toimielimet`` page."""
    tree = HTMLParser(html)
    out: dict[str, str] = {}
    for a in tree.css("a[href]"):
        url = urldefrag(urljoin(page_url, a.attributes.get("href") or "")).url
        if BODY_HREF.search(urlsplit(url).path) and url not in out:
            out[url] = _text(a)
    return [(name, url) for url, name in out.items()]


class CloudNCAdapter:
    platform = "cloudnc"

    def __init__(self, client: PoliteClient) -> None:
        self.client = client

    def body_url(self, source: Source) -> str:
        """The body page. Without a ``body_path`` the body is looked up by
        name on the site's ``/fi-FI/Toimielimet`` list."""
        if source.body_path:
            return urljoin(source.base_url.rstrip("/") + "/", source.body_path.lstrip("/"))
        listing = urljoin(source.base_url.rstrip("/") + "/", "fi-FI/Toimielimet")
        resp = self.client.get(listing)
        bodies = parse_body_list(resp.text, str(resp.url))
        found = find_body(bodies, [source.body_name_fi, source.body_name_sv or ""])
        if not found:
            names = ", ".join(n for n, _ in bodies) or "none"
            raise LookupError(
                f"{source.org}: no body named {source.body_name_fi!r} on {listing}"
                f" (bodies listed: {names})"
            )
        return found

    def list_meetings(self, source: Source) -> Iterator[Meeting]:
        url = self.body_url(source)
        resp = self.client.get(url)
        for meeting in parse_body_page(resp.text, str(resp.url), source):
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
        )

    def fetch_documents(
        self,
        meeting: Meeting,
        skip: Callable[[str], bool] = lambda url: False,
        on_missing: Callable[[DocumentRef, int], None] | None = None,
    ) -> Iterator[FetchedDocument]:
        """Yield the meeting page, the whole-minutes file, every § page and
        every attachment of the meeting.

        ``skip(url)`` lets the caller avoid re-downloading binary files it
        already has. HTML pages are always fetched because they are how
        attachments are discovered. A file the server answers 404 or 410 for
        is left out and reported to ``on_missing``.
        """
        page = self._get(
            DocumentRef(kind="meeting_page", source_url=meeting.source_url, title=meeting.title)
        )
        yield page
        html = page.content.decode("utf-8", errors="replace")

        main_kind = "agenda" if meeting.status == "agenda" else "minutes"
        seen_downloads: set[str] = set()
        for ref in parse_download_links(html, meeting.source_url, main_kind):
            seen_downloads.add(ref.source_url)
            if not skip(ref.source_url) and (doc := fetch_file(self._get, ref, on_missing)):
                yield doc

        # Walk the § list. Item pages repeat the meeting's § list, so any
        # item the meeting page shows inline (not as a link) is still found.
        meeting_ids = {
            m.group(2)
            for r in parse_item_links(html, meeting.source_url)
            if (m := ITEM_HREF.search(urlsplit(r.source_url).path))
        }
        queue = deque(parse_item_links(html, meeting.source_url))
        seen_items = {r.source_url for r in queue}
        while queue:
            ref = queue.popleft()
            item = self._get(ref)
            yield item
            item_html = item.content.decode("utf-8", errors="replace")
            for nxt in parse_item_links(item_html, ref.source_url):
                m = ITEM_HREF.search(urlsplit(nxt.source_url).path)
                if nxt.source_url in seen_items:
                    continue
                if meeting_ids and m and m.group(2) not in meeting_ids:
                    continue  # links to other meetings' items
                seen_items.add(nxt.source_url)
                queue.append(nxt)
            for att in parse_download_links(item_html, ref.source_url, "attachment"):
                if att.source_url in seen_downloads:
                    continue
                seen_downloads.add(att.source_url)
                att = DocumentRef(
                    kind="attachment",
                    source_url=att.source_url,
                    title=att.title,
                    section_no=ref.section_no,
                )
                if not skip(att.source_url) and (doc := fetch_file(self._get, att, on_missing)):
                    yield doc
