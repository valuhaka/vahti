"""Helsinki's paatokset.hel.fi adapter (pipeline/adapters/ahjo.py), against
hand-written pages served by a fake site."""

import datetime as dt
from dataclasses import replace
from pathlib import Path
from urllib.parse import unquote

import httpx

from pipeline.adapters import AhjoAdapter
from pipeline.adapters.ahjo import meeting_url, parse_item_links, parse_minutes_pdf, status_of
from pipeline.backfill import backfill_source, load_sources
from pipeline.http import PoliteClient
from pipeline.raw_store import Index, LocalRawStore

FIX = Path(__file__).parent / "fixtures" / "ahjo"
SITE = "paatokset.hel.fi"
PDF = "ahjojulkaisu.hel.fi"
MEETINGS = "/fi/paattajat/kaupunginvaltuusto/asiakirjat/"


def source():
    return replace(load_sources()["helsinki-valtuusto"], since=dt.date(2025, 6, 1))


class FakeSite:
    def __init__(self):
        self.requests: list[str] = []
        html = "text/html"
        self.pages = {
            (SITE, MEETINGS + "0290020258"): ((FIX / "meeting_0290020258.html").read_bytes(), html),
            (SITE, MEETINGS + "0290020259"): ((FIX / "meeting_agenda.html").read_bytes(), html),
            (PDF, "/6966B3D2-0403-CCDD-8639-9E2A75A00000.pdf"): (
                b"%PDF-1.7 minutes",
                "application/pdf",
            ),
            (PDF, "/AAAAAAAA-0000-0000-0000-000000000009.pdf"): (
                b"%PDF-1.7 agenda",
                "application/pdf",
            ),
        }
        # Meetings 1 to 7 of 2025 were before the term began.
        for n in range(1, 8):
            page = (
                f"<html><head><title>Pöytäkirja Kaupunginvaltuusto {n}/2025</title></head>"
                f"<body><h1>Pöytäkirja Kaupunginvaltuusto {n}/2025</h1>"
                f"<p>Kokousaika: {n:02d}.0{1 + n // 2}.2025 - 18:00</p></body></html>"
            ).encode()
            self.pages[(SITE, MEETINGS + f"029002025{n}")] = (page, html)
        for uid, diary in (
            ("11111111-1111-1111-1111-111111111111", "hel-2025-000101"),
            ("22222222-2222-2222-2222-222222222222", "hel-2025-000102"),
            ("44444444-4444-4444-4444-444444444444", "hel-2025-000201"),
        ):
            body = (FIX / "decision_vote.html").read_bytes()
            self.pages[(SITE, f"/fi/asia/{diary}/{uid}")] = (body, html)
        self.pages[(SITE, "/fi/asia/eb472f32-6935-c6da-a87c-99bd22700003")] = (
            "<html><body>Kokouksessa jätetyt aloitteet</body></html>".encode(),
            html,
        )
        self.pages[(SITE, "/fi/asia/hel-2025-000103")] = (
            b"<html><body>Aloitteet</body></html>",
            html,
        )

    def handler(self, request: httpx.Request) -> httpx.Response:
        key = (request.url.host, unquote(request.url.path))
        self.requests.append(f"{key[0]}{key[1]}")
        if key not in self.pages:
            return httpx.Response(404, text="Sivua ei löytynyt")
        body, ctype = self.pages[key]
        return httpx.Response(200, content=body, headers={"content-type": ctype})


def client(site: FakeSite) -> PoliteClient:
    return PoliteClient(
        "bot@example.org",
        transport=httpx.MockTransport(site.handler),
        sleep=lambda s: None,
        clock=lambda: 0.0,
    )


def test_meeting_url():
    assert meeting_url(source(), 2026, 8) == (
        "https://paatokset.hel.fi/fi/paattajat/kaupunginvaltuusto/asiakirjat/0290020268"
    )


def test_status():
    assert status_of("Pöytäkirja Kaupunginvaltuusto 8/2026") == "minutes"
    assert status_of("Esityslista Kaupunginhallitus 30/2026") == "agenda"
    assert status_of("Päätöstiedote Kaupunginvaltuusto") == "minutes_unchecked"
    assert status_of("Protokoll Stadsfullmäktige") == "minutes"


def test_items_and_pdf():
    html = (FIX / "meeting_0290020258.html").read_text()
    url = "https://paatokset.hel.fi" + MEETINGS + "0290020258"
    items = parse_item_links(html, url)
    assert [(i.section_no, i.source_url.rsplit("/", 1)[1]) for i in items] == [
        ("201", "11111111-1111-1111-1111-111111111111"),
        ("202", "22222222-2222-2222-2222-222222222222"),
        ("203", "hel-2025-000103?paatos=33333333-3333-3333-3333-333333333333"),
        ("204", "eb472f32-6935-c6da-a87c-99bd22700003"),
    ]
    pdf = parse_minutes_pdf(html, url)
    assert pdf is not None and pdf.source_url.endswith("9E2A75A00000.pdf")


def test_list_meetings_counts_up_and_stops():
    site = FakeSite()
    with client(site) as c:
        adapter = AhjoAdapter(c, today=dt.date(2025, 10, 1))
        meetings = list(adapter.list_meetings(source()))
    assert [(m.held_on, m.status) for m in meetings] == [
        (dt.date(2025, 9, 10), "minutes"),
        (dt.date(2025, 9, 24), "agenda"),
    ]
    # Numbers 10, 11 and 12 are missing: three misses end the year.
    assert (
        sum(MEETINGS + "02900202510" in r or MEETINGS + "02900202512" in r for r in site.requests)
        == 2
    )
    assert not any(MEETINGS + "02900202513" in r for r in site.requests)


def test_backfill(tmp_path):
    site = FakeSite()
    store = LocalRawStore(tmp_path)
    index = Index.open(tmp_path)
    with client(site) as c:
        adapter = AhjoAdapter(c, today=dt.date(2025, 10, 1))
        stats = backfill_source("helsinki-valtuusto", source(), adapter, store, index)
    assert stats["meetings"] == 2 and stats["failed"] == 0
    kinds = sorted(
        (r[0], r[1])
        for r in index.db.execute(
            "SELECT d.kind, m.listed_status FROM document d JOIN meeting m ON m.id = d.meeting_id"
        )
    )
    assert kinds == sorted(
        [("meeting_page", "minutes"), ("minutes", "minutes"), ("item", "minutes"),
         ("item", "minutes"), ("item", "minutes"), ("item", "minutes"),
         ("meeting_page", "agenda"), ("agenda", "agenda"), ("item", "agenda")]
    )  # fmt: skip
    # The meeting pages read while listing are not fetched a second time.
    page = SITE + MEETINGS + "0290020258"
    assert site.requests.count(page) == 1
    # The debate transcript is not collected.
    assert not any("keskustelu" in r or "08_kvsto" in r for r in site.requests)


def test_backfill_fetches_lost_files_again(tmp_path):
    """A run that collected meetings but lost their raw files before step 2
    (a cancelled CI run whose cache was not saved) leaves meetings marked
    complete with no text. The next backfill fetches those files again and
    puts them back in the extraction queue."""
    from pipeline import extract_text

    site = FakeSite()
    store = LocalRawStore(tmp_path)
    index = Index.open(tmp_path)
    with client(site) as c:
        backfill_source(
            "helsinki-valtuusto", source(), AhjoAdapter(c, today=dt.date(2025, 10, 1)), store, index
        )
    for path in (tmp_path / "raw").rglob("*.*"):
        path.unlink()
    extract_text.run(index.db, tmp_path)
    statuses = {r[0] for r in index.db.execute("SELECT error FROM extraction")}
    assert all(s.startswith("missing file") for s in statuses)
    minutes_id = index.db.execute(
        "SELECT id FROM meeting WHERE listed_status = 'minutes'"
    ).fetchone()[0]
    assert index.textless_urls(minutes_id, store)

    site.requests.clear()
    with client(site) as c:
        stats = backfill_source(
            "helsinki-valtuusto", source(), AhjoAdapter(c, today=dt.date(2025, 10, 1)), store, index
        )
    # The complete minutes meeting is fetched again for its lost files.
    assert stats["refetched"] > 0 and stats["skipped"] == 0
    assert any("hel-2025-000101" in r for r in site.requests)
    assert not index.textless_urls(minutes_id, store)
    queued = index.db.execute(
        "SELECT count(*) FROM document WHERE meeting_id = ? AND extracted_at IS NULL",
        (minutes_id,),
    ).fetchone()[0]
    total = index.db.execute(
        "SELECT count(*) FROM document WHERE meeting_id = ?", (minutes_id,)
    ).fetchone()[0]
    assert queued == total

    # With the files here again, the complete meeting is skipped as before.
    with client(site) as c:
        stats = backfill_source(
            "helsinki-valtuusto", source(), AhjoAdapter(c, today=dt.date(2025, 10, 1)), store, index
        )
    assert stats["refetched"] == 0 and stats["skipped"] == 1


def test_a_lost_file_no_longer_linked_is_given_up(tmp_path):
    """A lost file the site no longer links is fetched for once, then given
    up on: later runs skip its complete meeting again."""
    from pipeline.adapters.base import DocumentRef, FetchedDocument

    site = FakeSite()
    store = LocalRawStore(tmp_path)
    index = Index.open(tmp_path)

    def collect():
        with client(site) as c:
            return backfill_source(
                "helsinki-valtuusto",
                source(),
                AhjoAdapter(c, today=dt.date(2025, 10, 1)),
                store,
                index,
            )

    collect()
    minutes_id = index.db.execute(
        "SELECT id FROM meeting WHERE listed_status = 'minutes'"
    ).fetchone()[0]
    gone = "https://paatokset.hel.fi/fi/poistettu-liite.pdf"
    doc = FetchedDocument(DocumentRef("attachment", gone, "Poistettu"), b"%PDF", "application/pdf")
    index.add_document(minutes_id, doc, "helsinki/never-kept.pdf", "0" * 64)
    assert index.textless_urls(minutes_id, store) == {gone}

    stats = collect()
    assert stats["refetched"] == 1 and stats["skipped"] == 0
    assert not index.textless_urls(minutes_id, store)
    assert collect()["skipped"] == 1
