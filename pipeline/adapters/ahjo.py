"""Adapter for Helsinki's decisions site, paatokset.hel.fi (Ahjo).

Helsinki keeps its decisions in Ahjo. The open Ahjo API (OpenAhjo,
dev.hel.fi/paatokset/v1) was shut down in December 2024, and the API behind
paatokset.hel.fi (its ``ahjo-proxy``) needs a key, so the open route is the
site itself, whose robots.txt lets crawlers in. It is a document platform
like Dynasty and CloudNC: this adapter collects the pages and the minutes
PDF, and step 2 and step 3 read the votes from them.

Site structure, from pages read in December 2026:

- Meeting page ``/fi/paattajat/<decision-maker>/asiakirjat/<meeting id>``,
  for example ``/fi/paattajat/kaupunginvaltuusto/asiakirjat/0290020268``
  ("Pöytäkirja Kaupunginvaltuusto 8/2026 06.05.2026"). The meeting id is the
  decision-maker's Ahjo id (city council 02900, city board 00400), the year
  and the meeting's number in that year, so meetings are found by counting
  up from 1 each year until the site has no such meeting. The page says
  "Kokousaika: 06.05.2026 - 18:00", heads its agenda "Asialista" with one
  line per item, "6. / 136 §" and the title, each linking the item's
  decision page, and links the whole minutes as "Lataa tulostusversio
  (pdf)" on ahjojulkaisu.hel.fi (the debate transcript, "keskustelupöytäkirja",
  is not collected). The page is titled "Esityslista" until the minutes are
  out; "Pöytäkirja korvaa ilmestyessään esityslistan ja päätöstiedotteen".
- Decision page ``/fi/asia/<diary number>/<uuid>`` (or ``?paatos=<uuid>``):
  the item's text and, for a vote, "Äänestystulokset": per vote the counts
  ("Jaa-äänet: 41") and the names, in the text ("Jaa-äänet: 41" followed by
  "Nita Austero, ...") and in a table (Jäsen, Valtuustoryhmä). Votes in the
  text read "N äänestys" in the order the council took them.

The parser matches URL patterns and text, not CSS classes, as the other
adapters do. The fixtures in tests/fixtures/ahjo/ are hand-written from the
structure above; replace them with saved pages after the first live run.

``body_path`` in the config is ``<decision-maker slug>/<Ahjo id>``, for
example ``kaupunginvaltuusto/02900``.
"""

from __future__ import annotations

import datetime as dt
import logging
import re
from collections.abc import Callable, Iterator
from urllib.parse import urljoin, urlsplit

from selectolax.lexbor import LexborHTMLParser as HTMLParser

from ..http import MissingDocument, PoliteClient, RobotsDisallowed
from .base import DocumentRef, FetchedDocument, Meeting, Source, decode_html, fetch_file
from .cloudnc import _filename, _text

log = logging.getLogger(__name__)

MEETING_PATH = "/fi/paattajat/{slug}/asiakirjat/{meeting_id}"
# /fi/asia/hel-2025-015831/54956c12-7e8b-45ef-8632-b61868fb42ea, or ?paatos=<uuid>;
# items with no diary number (roll call, initiatives left at the meeting) are
# /fi/asia/<uuid> alone.
DECISION_HREF = re.compile(
    r"^/(?:fi/)?asia/(?:(hel-\d{4}-\d+)(?:/([0-9a-f-]{36}))?|([0-9a-f]{8}-[0-9a-f-]{27}))/?$",
    re.I,
)
PDF_HOST = "ahjojulkaisu.hel.fi"
KOKOUSAIKA = re.compile(r"Kokousaika\s*:?\s*(\d{1,2})\.(\d{1,2})\.(\d{4})", re.I)
ANY_DATE = re.compile(r"\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b")
# "6. / 136 §", "136 §", "§ 136"
SECTION = re.compile(r"(?:^|\s|/)(\d{1,4}[a-z]?)\s*§|§\s*(\d{1,4}[a-z]?)\b", re.I)

# "6. / 136 § " before an item's title in the agenda
ITEM_PREFIX = re.compile(r"^\s*(?:\d+\.\s*/\s*)?\d{1,4}[a-z]?\s*§\s*", re.I)

# Most meetings a decision-maker holds in a year; the city board meets about
# 45 times. Counting stops here even if the site keeps answering.
MAX_PER_YEAR = 80
# Numbers in a row the site may lack before a year is taken to be over (a
# cancelled meeting can leave a gap).
MAX_GAP = 2


def body_parts(source: Source) -> tuple[str, str]:
    """(decision-maker slug, Ahjo id) from ``body_path``."""
    slug, _, ahjo_id = source.body_path.strip("/").partition("/")
    if not slug or not ahjo_id.isdigit():
        raise ValueError(
            f"{source.org}: body_path should be '<slug>/<Ahjo id>', got {source.body_path!r}"
        )
    return slug, ahjo_id


def meeting_url(source: Source, year: int, number: int) -> str:
    slug, ahjo_id = body_parts(source)
    return source.base_url.rstrip("/") + MEETING_PATH.format(
        slug=slug, meeting_id=f"{ahjo_id}{year}{number}"
    )


def _date(text: str) -> dt.date | None:
    m = KOKOUSAIKA.search(text) or ANY_DATE.search(text)
    if not m:
        return None
    try:
        return dt.date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
    except ValueError:
        return None


def _heading(tree) -> str:
    for sel in ("h1", "title"):
        node = tree.css_first(sel)
        if node is not None and _text(node):
            return _text(node)
    return ""


def status_of(heading: str) -> str:
    low = heading.lower()
    if "pöytäkirja" in low or "protokoll" in low:
        return "minutes"
    if "päätöstiedote" in low or "beslutsmeddelande" in low:
        # Decisions announced, minutes not yet checked: fetched again.
        return "minutes_unchecked"
    if "esityslista" in low or "föredragningslista" in low:
        return "agenda"
    return "unknown"


def parse_meeting_page(html: str, url: str, source: Source) -> Meeting | None:
    """The meeting a meeting page describes, or None when the page is not one
    (some sites answer an unknown id with a page instead of a 404)."""
    tree = HTMLParser(html)
    body = tree.body
    text = _text(body) if body is not None else ""
    held_on = _date(text)
    if held_on is None:
        return None
    heading = _heading(tree)
    status = status_of(heading)
    if status == "unknown":
        status = status_of(text[:2000])
    if status == "unknown":
        return None
    return Meeting(
        source=source,
        held_on=held_on,
        source_url=url,
        status=status,
        title=heading or f"{source.body_name_fi} {held_on:%d.%m.%Y}",
    )


def _row_text(node) -> str:
    """The text of the list item or table row around a link."""
    while node is not None and node.tag not in ("li", "tr", "p", "div"):
        node = node.parent
    return _text(node) if node is not None else ""


def parse_item_links(html: str, page_url: str) -> list[DocumentRef]:
    """Decision pages linked from a meeting page, in page order, with their §."""
    tree = HTMLParser(html)
    refs: dict[str, DocumentRef] = {}
    for a in tree.css("a[href]"):
        url = urljoin(page_url, a.attributes.get("href") or "")
        parts = urlsplit(url)
        if parts.netloc and parts.netloc != urlsplit(page_url).netloc:
            continue
        m = DECISION_HREF.match(parts.path)
        if not m or (m.group(1) and m.group(2) is None and "paatos=" not in parts.query):
            continue
        key = url.split("#", 1)[0]
        if key in refs:
            continue
        label = _text(a)
        sec = SECTION.search(label) or SECTION.search(_row_text(a))
        refs[key] = DocumentRef(
            kind="item",
            source_url=key,
            title=ITEM_PREFIX.sub("", label).strip() or label,
            section_no=(sec.group(1) or sec.group(2)).lower() if sec else None,
        )
    return list(refs.values())


def parse_minutes_pdf(html: str, page_url: str) -> DocumentRef | None:
    """The whole meeting's printable PDF on ahjojulkaisu.hel.fi, if linked."""
    tree = HTMLParser(html)
    found = None
    for a in tree.css("a[href]"):
        url = urljoin(page_url, a.attributes.get("href") or "")
        if urlsplit(url).netloc.lower() != PDF_HOST:
            continue
        label = _text(a)
        low = label.lower()
        if "keskustelu" in low:
            continue
        ref = DocumentRef(kind="minutes", source_url=url, title=label)
        if "tulostusversio" in low or "pöytäkirja" in low or "esityslista" in low:
            return ref
        found = found or ref
    return found


class AhjoAdapter:
    platform = "ahjo"

    def __init__(self, client: PoliteClient, today: dt.date | None = None) -> None:
        self.client = client
        self.today = today
        # Meeting pages read while listing, so fetch_documents need not fetch them again.
        self._pages: dict[str, FetchedDocument] = {}

    def _get(self, ref: DocumentRef) -> FetchedDocument:
        resp = self.client.get(ref.source_url)
        return FetchedDocument(
            ref=ref,
            content=resp.content,
            content_type=resp.headers.get("content-type", "").split(";")[0].strip(),
            filename=_filename(resp.headers.get("content-disposition")),
            extra={"charset": resp.charset_encoding},
        )

    def _meeting(self, source: Source, url: str) -> Meeting | None:
        ref = DocumentRef(kind="meeting_page", source_url=url)
        try:
            page = self._get(ref)
        except MissingDocument:
            return None
        meeting = parse_meeting_page(
            decode_html(page.content, page.extra.get("charset")), url, source
        )
        if meeting is not None:
            self._pages[url] = page
        return meeting

    def list_meetings(self, source: Source) -> Iterator[Meeting]:
        """Every meeting from ``since`` on, oldest first, found by counting
        meeting numbers up from 1 in each year."""
        today = self.today or dt.date.today()
        first = source.since.year if source.since else today.year
        for year in range(first, today.year + 1):
            missing = 0
            for number in range(1, MAX_PER_YEAR + 1):
                url = meeting_url(source, year, number)
                meeting = self._meeting(source, url)
                if meeting is None:
                    missing += 1
                    if missing > MAX_GAP:
                        break
                    continue
                missing = 0
                if source.since and meeting.held_on < source.since:
                    continue
                yield meeting

    def fetch_documents(
        self,
        meeting: Meeting,
        skip: Callable[[str], bool] = lambda url: False,
        on_missing: Callable[[DocumentRef], None] | None = None,
    ) -> Iterator[FetchedDocument]:
        """Yield the meeting page, the minutes PDF and every decision page.
        Decision pages are always fetched: they change when the minutes
        replace the agenda."""
        page = self._pages.pop(meeting.source_url, None)
        if page is None:
            page = self._get(DocumentRef(kind="meeting_page", source_url=meeting.source_url))
        page = FetchedDocument(
            ref=DocumentRef(
                kind="meeting_page", source_url=meeting.source_url, title=meeting.title
            ),
            content=page.content,
            content_type=page.content_type,
            filename=page.filename,
            extra=page.extra,
        )
        yield page
        html = decode_html(page.content, page.extra.get("charset"))
        pdf = parse_minutes_pdf(html, meeting.source_url)
        if pdf is not None and not skip(pdf.source_url):
            if meeting.status == "agenda":
                pdf = DocumentRef(kind="agenda", source_url=pdf.source_url, title=pdf.title)
            try:
                doc = fetch_file(self._get, pdf, on_missing)
            except RobotsDisallowed as exc:
                # The decision pages carry the same text; go on without the PDF.
                # Expected: ahjojulkaisu.hel.fi disallows every crawler. The
                # decision pages carry each item's text and vote results.
                log.debug("Skipped the minutes PDF: %s", exc)
                doc = None
            if doc:
                yield doc
        for ref in parse_item_links(html, meeting.source_url):
            if doc := fetch_file(self._get, ref, on_missing):
                yield doc
