"""Tweb adapter, offline against the hand-written fixtures in
tests/fixtures/tweb/ (see the README there: not saved pages)."""

import datetime as dt
from dataclasses import replace
from pathlib import Path
from urllib.parse import unquote

import httpx
import pytest
from test_sources import client_for, pdf

from pipeline import extract_text, filter_votes, item_text, split_items
from pipeline.adapters import ADAPTERS, TwebAdapter
from pipeline.adapters.tweb import parse_body_list, parse_documents, tweb_page
from pipeline.backfill import backfill_source, load_sources
from pipeline.raw_store import Index, LocalRawStore

FIX = Path(__file__).parent / "fixtures" / "tweb"
BASE = "https://hyvaep-julkaisu.tweb.fi"
ROOT = "/ktwebbin/dbisa.dll/ktwebscr/"


class FakeTweb:
    def __init__(self):
        self.requests: list[str] = []
        html = "text/html"
        self.pages = {
            "/robots.txt": (b"User-agent: *\nDisallow:\n", "text/plain"),
            ROOT + "pk_tek_tweb.htm": ((FIX / "pk_tek.html").read_bytes(), html),
            ROOT + "epj_tek_tweb.htm": ((FIX / "epj_tek.html").read_bytes(), html),
            ROOT + "pk_kokl_tweb.htm?+bid=120": ((FIX / "pk_kokl_120.html").read_bytes(), html),
            ROOT + "epj_kokl_tweb.htm?+bid=120": ((FIX / "epj_kokl_120.html").read_bytes(), html),
            ROOT + "pk_asil_tweb.htm?+bid=5521": ((FIX / "pk_asil_5521.html").read_bytes(), html),
            "/ktwebbin/ktproxy2.dll?doctype=1&docid=90000": (pdf("minutes"), "application/pdf"),
            "/ktwebbin/ktproxy2.dll?doctype=3&docid=90012": (
                (FIX / "item_90012.html").read_bytes(),
                "text/html; charset=iso-8859-1",
            ),
            "/ktwebbin/ktproxy2.dll?doctype=4&docid=91001": (pdf("att 1"), "application/pdf"),
            "/ktwebbin/dbisa.dll/ktwebscr/fileshow?doctype=4&docid=91002": (
                pdf("att 2"),
                "application/pdf",
            ),
        }
        for docid, title in ((90011, "Kokouksen avaus"), (90013, "Valtuustoaloite")):
            self.pages[f"/ktwebbin/ktproxy2.dll?doctype=3&docid={docid}"] = (
                f"<html><body><h3>{title}</h3><p>Hyväksyttiin.</p></body></html>".encode(),
                "text/html; charset=utf-8",
            )
        for bid in (5480, 5560):
            kind = "pk" if bid == 5480 else "epj"
            self.pages[ROOT + f"{kind}_asil_tweb.htm?+bid={bid}"] = (
                f'<a href="../../ktproxy2.dll?doctype=1&amp;docid={bid}0">Koko</a>'.encode(),
                html,
            )
            self.pages[f"/ktwebbin/ktproxy2.dll?doctype=1&docid={bid}0"] = (
                pdf(str(bid)),
                "application/pdf",
            )

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = unquote(request.url.raw_path.decode())
        self.requests.append(path)
        if path not in self.pages:
            return httpx.Response(404, text="not found")
        body, ctype = self.pages[path]
        return httpx.Response(200, content=body, headers={"content-type": ctype})


@pytest.fixture
def hyvaep():
    # The fixtures were recorded with the second term's start as 'since'.
    return replace(load_sources()["hyvaep-aluevaltuusto"], since=dt.date(2025, 6, 1))


def test_tweb_registered(hyvaep):
    assert ADAPTERS["tweb"] is TwebAdapter
    assert hyvaep.platform == "tweb"  # disabled for robots.txt; the adapter is still tested


def test_tweb_page_urls():
    assert tweb_page(BASE + ROOT + "pk_kokl_tweb.htm?+bid=120") == ("pk", "kokl", "120")
    assert tweb_page(BASE + ROOT + "epj_asil_tweb.htm?%2Bbid=7") == ("epj", "asil", "7")
    assert tweb_page(BASE + "/ktwebbin/ktproxy2.dll?doctype=3&docid=1") is None


def test_tweb_body_list():
    bodies = parse_body_list(
        (FIX / "pk_tek.html").read_text("utf-8"), BASE + ROOT + "pk_tek_tweb.htm"
    )
    assert [n for n, _ in bodies] == ["Aluehallitus", "Aluevaltuusto", "Tarkastuslautakunta"]
    assert bodies[1][1] == BASE + ROOT + "pk_kokl_tweb.htm?+bid=120"


def test_tweb_documents_on_meeting_page():
    refs = parse_documents(
        (FIX / "pk_asil_5521.html").read_text("utf-8"), BASE + ROOT + "pk_asil_tweb.htm?+bid=5521"
    )
    assert [(r.kind, r.section_no) for r in refs] == [
        ("minutes", None),
        ("item", "84"),
        ("item", "85"),
        ("item", "86"),
    ]
    assert refs[2].source_url == BASE + "/ktwebbin/ktproxy2.dll?doctype=3&docid=90012"


def test_tweb_lists_minutes_and_pending_agendas(hyvaep):
    site = FakeTweb()
    with client_for(site.handler) as client:
        meetings = list(TwebAdapter(client).list_meetings(hyvaep))
    # 3.2.2025 is before 'since'; 12.10.2026 has both and keeps the minutes.
    assert [(m.held_on.isoformat(), m.status) for m in meetings] == [
        ("2026-11-30", "agenda"),
        ("2026-10-12", "minutes"),
        ("2026-06-15", "minutes"),
    ]
    assert "pk_asil" in meetings[1].source_url


def test_tweb_backfill_end_to_end(tmp_path, hyvaep):
    site = FakeTweb()
    store = LocalRawStore(tmp_path)
    index = Index(tmp_path / "vahti.sqlite")
    src = hyvaep.__class__(**{**hyvaep.__dict__, "since": dt.date(2026, 10, 1)})
    with client_for(site.handler) as client:
        stats = backfill_source("hyvaep-aluevaltuusto", src, TwebAdapter(client), store, index)
    assert stats["failed"] == 0 and stats["meetings"] == 2
    db = index.db
    mid = db.execute("SELECT id FROM meeting WHERE source_url LIKE '%bid=5521'").fetchone()[0]
    docs = db.execute(
        "SELECT kind, section_no FROM document WHERE meeting_id = ? ORDER BY id", (mid,)
    ).fetchall()
    kinds = [(d["kind"], d["section_no"]) for d in docs]
    assert kinds[0] == ("meeting_page", None)
    assert ("minutes", None) in kinds
    assert [k for k in kinds if k[0] == "item"] == [("item", "84"), ("item", "85"), ("item", "86")]
    assert [k for k in kinds if k[0] == "attachment"] == [
        ("attachment", "85"),
        ("attachment", "85"),
    ]

    extract_text.run(db, tmp_path)
    split_items.run(db)
    filter_votes.run(db)
    item = db.execute(
        "SELECT text, text_z, vote_candidate FROM agenda_item"
        " WHERE meeting_id = ? AND section_no = '85'",
        (mid,),
    ).fetchone()
    assert "äänestys" in item_text.of(item)
    assert item["vote_candidate"] == 1
    index.close()


def test_tweb_body_lookup_falls_back_to_short_root(hyvaep):
    # phhyky-julkaisu.tweb.fi links its lists as /ktwebscr/..., without dbisa.dll.
    fake = FakeTweb()
    for kind in ("pk", "epj"):
        fake.pages["/ktwebscr/" + f"{kind}_tek_tweb.htm"] = fake.pages.pop(
            ROOT + f"{kind}_tek_tweb.htm"
        )
    with client_for(fake.handler) as client:
        urls = TwebAdapter(client).body_urls(hyvaep)
    assert set(urls) == {"pk", "epj"}
    assert ROOT + "pk_tek_tweb.htm" in fake.requests
    assert "/ktwebscr/pk_tek_tweb.htm" in fake.requests


def test_tweb_reports_firewall_rejection(hyvaep):
    from pipeline.adapters.tweb import SiteRejected

    rejected = (
        b"<html><head><title>Request Rejected</title></head><body>The requested URL was "
        b"rejected. Please consult with your administrator.<br><br>Your support ID is: "
        b"1562296738485925</body></html>"
    )

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(200, content=rejected, headers={"content-type": "text/html"})

    with client_for(handler) as client, pytest.raises(SiteRejected, match="firewall") as exc:
        TwebAdapter(client).body_urls(hyvaep)
    assert "1562296738485925" in str(exc.value)
