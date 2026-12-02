"""Adapter for Tweb publication sites (Triplan, formerly CGI/Kuntatieto),
e.g. hyvaep-julkaisu.tweb.fi or varha-julkaisu.triplancloud.fi.

UNVERIFIED. The development sandbox could not open any Tweb site, and the
web reader used for research was refused on every Tweb host, so this adapter
is written from Tweb's long-standing public URL scheme, not from saved pages.
The fixtures in tests/fixtures/tweb/ are hand-written to that scheme. Run
``just smoke run hyvaep-aluevaltuusto`` locally; if it fails, save the
pages it names into tests/fixtures/tweb/ and adjust the patterns below.

URL scheme (the same on every Tweb host, under ``/ktwebbin/dbisa.dll/``):

- ``ktwebscr/pk_tek_tweb.htm``: minutes ("pöytäkirjat"), one row per body,
  each linking ``pk_kokl_tweb.htm?+bid=<bodyId>``. ``epj_tek_tweb.htm`` is
  the same for agendas ("esityslistat"), linking ``epj_kokl_tweb.htm``.
- ``pk_kokl_tweb.htm?+bid=<bodyId>``: the body's meetings, one table row
  each with the date (``12.10.2026``) and a link
  ``pk_asil_tweb.htm?+bid=<meetingId>`` to the meeting's list of items.
- ``pk_asil_tweb.htm?+bid=<meetingId>``: one row per item with its § number
  and a link to the item document, served by
  ``/ktwebbin/ktproxy2.dll?doctype=<n>&docid=<id>``; a link without a § is
  the whole minutes. Item documents are HTML and link their attachments the
  same way (``ktproxy2.dll`` or ``fileshow``, with a ``docid``).

As with the other adapters, the parser matches URL patterns and link text,
never CSS classes. Agendas are collected only for meetings whose minutes are
not out yet, as with CloudNC and Dynasty.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Callable, Iterator
from urllib.parse import urldefrag, urljoin, urlsplit

from selectolax.lexbor import LexborHTMLParser as HTMLParser

from ..http import PoliteClient, RobotsDisallowed
from .base import DocumentRef, FetchedDocument, Meeting, Source, decode_html, fetch_file, find_body
from .cloudnc import _filename, _parse_date, _text

log = logging.getLogger(__name__)

SCRIPT_ROOT = "/ktwebbin/dbisa.dll/ktwebscr/"
# Some hosts (phhyky-julkaisu.tweb.fi) link the lists without the dbisa.dll
# prefix. The body lookup tries SCRIPT_ROOT first, then these.
SCRIPT_ROOTS = (SCRIPT_ROOT, "/ktwebscr/")
# The F5 firewall in front of many Tweb hosts answers 200 with this page
# instead of the list when it rejects a client (in November 2026 it rejected
# the cloud sandbox's address on every Tweb host tried).
WAF_RE = re.compile(rb"The requested URL was rejected", re.IGNORECASE)
SUPPORT_ID_RE = re.compile(rb"support ID is:\s*(\d+)", re.IGNORECASE)
# pk_kokl_tweb.htm?+bid=123 (meetings of a body), pk_asil_tweb.htm?+bid=456
# (items of a meeting); epj_ for agendas. "+" may arrive encoded as %2B.
PAGE_RE = re.compile(r"/(pk|epj)_(tek|kokl|asil)_tweb\.htm$", re.IGNORECASE)
BID_RE = re.compile(r"(?:^|[?&+]|%2B)bid=(\d+)", re.IGNORECASE)
DOC_RE = re.compile(r"(ktproxy\d*\.dll|fileshow)", re.IGNORECASE)
DOCID_RE = re.compile(r"docid=([0-9A-Za-z_-]+)", re.IGNORECASE)
SECTION_RE = re.compile(r"^\s*§?\s*(\d{1,4}[a-z]?)\s*§?\s*$", re.IGNORECASE)
SECTION_IN_TEXT = re.compile(r"§\s*(\d{1,4}[a-z]?)", re.IGNORECASE)

_STATUS_RANK = {"minutes": 3, "minutes_unchecked": 2, "agenda": 1, "unknown": 0}


def tweb_page(url: str) -> tuple[str, str, str | None] | None:
    """(kind 'pk'|'epj', page 'tek'|'kokl'|'asil', bid) of a Tweb page URL."""
    parts = urlsplit(url)
    m = PAGE_RE.search(parts.path)
    if not m:
        return None
    b = BID_RE.search(parts.query)
    return m.group(1).lower(), m.group(2).lower(), b.group(1) if b else None


def _row_of(node):
    while node is not None and node.tag != "tr":
        node = node.parent
    return node


def _links(html: str, page_url: str):
    tree = HTMLParser(html)
    for a in tree.css("a[href]"):
        href = (a.attributes.get("href") or "").strip()
        if not href or href.lower().startswith(("javascript:", "mailto:")):
            continue
        yield a, urldefrag(urljoin(page_url, href)).url


def parse_body_list(html: str, page_url: str) -> list[tuple[str, str]]:
    """(name, url) of every body on a ``*_tek_tweb.htm`` page."""
    out: dict[str, str] = {}
    for a, url in _links(html, page_url):
        page = tweb_page(url)
        if page and page[1] == "kokl" and page[2] and url not in out:
            out[url] = _text(a)
    return [(name, url) for url, name in out.items()]


def parse_body_page(html: str, page_url: str, source: Source, kind: str) -> list[Meeting]:
    """Meetings on a ``*_kokl_tweb.htm`` page, in page order."""
    status = "minutes" if kind == "pk" else "agenda"
    found: dict[str, Meeting] = {}
    for a, url in _links(html, page_url):
        page = tweb_page(url)
        if not page or page[1] != "asil" or not page[2] or url in found:
            continue
        label = _text(a)
        row = _row_of(a)
        context = _text(row) if row is not None else label
        held_on = _parse_date(context) or _parse_date(label)
        if held_on is None:
            log.warning("No date for Tweb meeting link %r (%s)", label, url)
            continue
        if status == "minutes" and "tarkastamaton" in context.lower():
            st = "minutes_unchecked"
        else:
            st = status
        title = f"{source.body_name_fi} {held_on:%d.%m.%Y}"
        found[url] = Meeting(source=source, held_on=held_on, source_url=url, status=st, title=title)
    return list(found.values())


def _section(a, row) -> str | None:
    if row is not None:
        for cell in row.css("td, th"):
            m = SECTION_RE.match(_text(cell))
            if m:
                return m.group(1).lower()
    m = SECTION_IN_TEXT.search(_text(a))
    return m.group(1).lower() if m else None


def parse_documents(html: str, page_url: str) -> list[DocumentRef]:
    """Document links on a meeting (``*_asil_tweb.htm``) or item page: items
    (rows with a §) and whole-meeting files (no §), in page order."""
    refs: dict[str, DocumentRef] = {}
    for a, url in _links(html, page_url):
        parts = urlsplit(url)
        if not DOC_RE.search(parts.path) or not DOCID_RE.search(parts.query):
            continue
        if url in refs:
            continue
        sec = _section(a, _row_of(a))
        refs[url] = DocumentRef(
            kind="item" if sec else "minutes",
            source_url=url,
            title=_text(a),
            section_no=sec,
        )
    return list(refs.values())


class SiteRejected(RuntimeError):
    """The site's firewall returned its "Request Rejected" page."""


def check_rejected(content: bytes, url: str) -> None:
    if len(content) < 4096 and WAF_RE.search(content):
        m = SUPPORT_ID_RE.search(content)
        sid = f" (support ID {m.group(1).decode()})" if m else ""
        raise SiteRejected(
            f"{url}: the site's firewall rejected the request{sid}; try from another network"
        )


def _is_html(content_type: str, content: bytes) -> bool:
    if "html" in content_type:
        return True
    return content_type in ("", "application/octet-stream") and content.lstrip()[:5].lower() in (
        b"<html",
        b"<!doc",
    )


class TwebAdapter:
    platform = "tweb"

    def __init__(self, client: PoliteClient) -> None:
        self.client = client

    def _root(self, source: Source, root: str = SCRIPT_ROOT) -> str:
        return source.base_url.rstrip("/") + root

    def _html(self, url: str) -> tuple[str, str]:
        resp = self.client.get(url)
        check_rejected(resp.content, str(resp.url))
        return decode_html(resp.content, resp.charset_encoding), str(resp.url)

    def body_urls(self, source: Source) -> dict[str, str]:
        """Meeting-list URLs of the body: {'pk': minutes, 'epj': agendas}.

        ``body_path`` may name a ``pk_kokl_tweb.htm?+bid=N`` page; otherwise
        the body is looked up by name on ``pk_tek_tweb.htm`` and
        ``epj_tek_tweb.htm``. A site without one of the two lists is fine.
        """
        if source.body_path:
            url = urljoin(source.base_url.rstrip("/") + "/", source.body_path.lstrip("/"))
            page = tweb_page(url)
            if not page or page[1] != "kokl":
                raise ValueError(f"{source.org}: body_path is not a *_kokl_tweb.htm page: {url}")
            return {page[0]: url}
        out: dict[str, str] = {}
        errors: list[str] = []
        refused: list[RobotsDisallowed] = []
        for kind in ("pk", "epj"):
            for root in SCRIPT_ROOTS:
                listing = self._root(source, root) + f"{kind}_tek_tweb.htm"
                try:
                    html, final = self._html(listing)
                except SiteRejected:
                    raise  # every other page would be rejected too
                except RobotsDisallowed as exc:
                    refused.append(exc)
                    errors.append(f"{listing}: {type(exc).__name__}: {exc}")
                    continue
                except Exception as exc:  # one of the two lists may be missing
                    errors.append(f"{listing}: {type(exc).__name__}: {exc}")
                    continue
                bodies = parse_body_list(html, final)
                found = find_body(bodies, [source.body_name_fi, source.body_name_sv or ""])
                if found:
                    log.info("%s: %s %s is %s", source.org, kind, source.body_name_fi, found)
                    out[kind] = found
                    break
                names = ", ".join(n for n, _ in bodies) or "none"
                errors.append(f"no body named {source.body_name_fi!r} on {listing} ({names})")
        if not out and refused and len(refused) == len(errors):
            raise refused[0]  # robots.txt refused every list: one short reason
        if not out:
            raise LookupError(f"{source.org}: " + "; ".join(errors))
        return out

    def list_meetings(self, source: Source) -> Iterator[Meeting]:
        by_date: dict = {}
        order: list = []
        for kind, url in self.body_urls(source).items():
            html, final = self._html(url)
            for m in parse_body_page(html, final, source, kind):
                prev = by_date.get(m.held_on)
                if prev is None:
                    order.append(m.held_on)
                    by_date[m.held_on] = m
                elif _STATUS_RANK[m.status] > _STATUS_RANK[prev.status]:
                    by_date[m.held_on] = m
        for day in sorted(order, reverse=True):
            meeting = by_date[day]
            if source.since and meeting.held_on < source.since:
                continue
            yield meeting

    def _get(self, ref: DocumentRef) -> FetchedDocument:
        resp = self.client.get(ref.source_url)
        check_rejected(resp.content, str(resp.url))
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
        """Yield the meeting's item list, its whole-meeting files, every item
        document and every attachment linked from an HTML item document."""
        page = self._get(
            DocumentRef(kind="meeting_page", source_url=meeting.source_url, title=meeting.title)
        )
        yield page
        html = decode_html(page.content, page.extra.get("charset"))
        main_kind = "agenda" if meeting.status == "agenda" else "minutes"
        seen: set[str] = {meeting.source_url}
        refs = parse_documents(html, meeting.source_url)
        for ref in refs:
            seen.add(ref.source_url)
        for ref in refs:
            if ref.kind != "item":
                main = DocumentRef(kind=main_kind, source_url=ref.source_url, title=ref.title)
                if not skip(ref.source_url) and (doc := fetch_file(self._get, main, on_missing)):
                    yield doc
                continue
            item = self._get(ref)
            yield item
            if not _is_html(item.content_type, item.content):
                continue
            item_html = decode_html(item.content, item.extra.get("charset"))
            for att in parse_documents(item_html, ref.source_url):
                if att.source_url in seen:
                    continue
                seen.add(att.source_url)
                if skip(att.source_url):
                    continue
                att_ref = DocumentRef(
                    kind="attachment",
                    source_url=att.source_url,
                    title=att.title,
                    section_no=ref.section_no,
                )
                if doc := fetch_file(self._get, att_ref, on_missing):
                    yield doc
