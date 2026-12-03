"""Multi-source pipeline: the Dynasty adapter (LUVN) and the Eduskunta
import, offline against the fixtures in tests/fixtures/{dynasty,eduskunta}/."""

import datetime as dt
import json
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

import httpx
import pytest

from pipeline import extract_text, filter_votes, item_text, split_items, text_store
from pipeline.adapters import ADAPTERS, DynastyAdapter
from pipeline.adapters.base import decode_html
from pipeline.adapters.dynasty import parse_body_page, parse_item_links
from pipeline.backfill import IMPORTERS, backfill_source, load_sources
from pipeline.eduskunta import EduskuntaImporter, section_no, session_date
from pipeline.http import PoliteClient
from pipeline.raw_store import Index, LocalRawStore
from pipeline.status import summary
from pipeline.votes import Ballot, Vote, check, normalise_choice, save_votes

FIX = Path(__file__).parent / "fixtures"
DYN = FIX / "dynasty"
EDU = FIX / "eduskunta"
LUVN = "https://luhva-d10julk.oncloudos.com"


def pdf(tag: str) -> bytes:
    return b"%PDF-1.7\n" + tag.encode() + b"\n%%EOF"


class NoSleep:
    def __init__(self):
        self.t = 0.0

    def clock(self):
        return self.t

    def sleep(self, s):
        self.t += s


def client_for(handler) -> PoliteClient:
    c = NoSleep()
    return PoliteClient(
        "bot@example.org", transport=httpx.MockTransport(handler), sleep=c.sleep, clock=c.clock
    )


# --- configuration ------------------------------------------------------------


def test_sources_config_has_all_regions():
    sources = load_sources()
    assert {"pirha-aluevaltuusto", "luvn-aluevaltuusto", "eduskunta-taysistunto"} <= set(sources)
    luvn = sources["luvn-aluevaltuusto"]
    assert luvn.platform in ADAPTERS and luvn.org == "luvn" and luvn.org_kind == "county"
    assert luvn.body_name_sv == "Välfärdsområdesfullmäktige"
    edu = sources["eduskunta-taysistunto"]
    assert edu.platform in IMPORTERS and edu.org_kind == "parliament"
    for s in sources.values():
        assert s.org.replace("-", "").isalnum() and s.org == s.org.lower()
        # Swedish pages fall back to Finnish without these (Pirha's council
        # was shown as "Aluevaltuusto" on /sv/).
        assert s.org_name_sv and s.body_name_sv, s


def test_unknown_platform_is_rejected(tmp_path):
    cfg = tmp_path / "s.yaml"
    cfg.write_text(
        "sources:\n  - {id: x, org: x, org_name_fi: X, org_kind: county, platform: nope,"
        " base_url: 'https://x', body_name_fi: X, body_kind: council}\n"
    )
    with pytest.raises(ValueError, match="unknown platform"):
        load_sources(cfg)


def test_decode_html_charsets():
    latin = "<meta charset='iso-8859-1'><p>Pöytäkirja</p>".encode("iso-8859-1")
    assert "Pöytäkirja" in decode_html(latin)
    assert "Pöytäkirja" in decode_html("<p>Pöytäkirja</p>".encode())
    # No declaration and not UTF-8: windows-1252 fallback.
    assert "Pöytäkirja" in decode_html("<p>Pöytäkirja</p>".encode("cp1252"))


# --- Dynasty (LUVN) -----------------------------------------------------------


class FakeDynasty:
    def __init__(self):
        self.requests: list[str] = []
        page = "/cgi/DREQUEST.PHP"
        self.pages = {
            "/robots.txt": ((DYN / "robots.txt").read_bytes(), "text/plain"),
            f"{page}?page=meetings&id=3": ((DYN / "body_3.html").read_bytes(), "text/html"),
            f"{page}?page=meeting&id=2025458": (
                (DYN / "meeting_2025458.html").read_bytes(),
                "text/html",
            ),
            "/kokous/2025458.PDF": (pdf("minutes 25.2.2025"), "application/pdf"),
            "/kokous/2025458-5-102500.PDF": (pdf("att 102500"), "application/pdf"),
            "/kokous/2025458-8-102547.PDF": (pdf("att 102547"), "application/pdf"),
            "/kokous/2025458-8-102548.PDF": (pdf("att 102548"), "application/pdf"),
        }
        for n in (1, 5, 8):
            self.pages[f"{page}?page=meetingitem&id=2025458-{n}"] = (
                (DYN / f"item_2025458-{n}.html").read_bytes(),
                "text/html",
            )
        for mid in ("2026790", "2026759", "2025602"):
            html = f'<html><body><a href="/kokous/{mid}.PDF">PDF</a></body></html>'.encode()
            self.pages[f"{page}?page=meeting&id={mid}"] = (html, "text/html")
            self.pages[f"/kokous/{mid}.PDF"] = (pdf(mid), "application/pdf")

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = unquote(request.url.raw_path.decode())
        self.requests.append(path)
        if path not in self.pages:
            return httpx.Response(404, text="not found")
        body, ctype = self.pages[path]
        headers = {"content-type": ctype}
        if ctype == "application/pdf":
            headers["content-disposition"] = 'attachment; filename="doc.pdf"'
        return httpx.Response(200, content=body, headers=headers)


@pytest.fixture
def luvn():
    return load_sources()["luvn-aluevaltuusto"]


def test_dynasty_body_page(luvn):
    html = decode_html((DYN / "body_3.html").read_bytes())
    meetings = parse_body_page(html, f"{LUVN}/cgi/DREQUEST.PHP?page=meetings&id=3", luvn)
    assert [(m.held_on.isoformat(), m.status) for m in meetings] == [
        ("2026-12-08", "agenda"),
        ("2026-10-06", "minutes"),
        ("2025-06-16", "minutes"),
        ("2025-02-25", "minutes"),
        ("2022-03-07", "minutes"),
    ]
    assert meetings[3].source_url == f"{LUVN}/cgi/DREQUEST.PHP?page=meeting&id=2025458"


def test_dynasty_item_links_use_section_column():
    html = decode_html((DYN / "meeting_2025458.html").read_bytes())
    refs = parse_item_links(html, f"{LUVN}/cgi/DREQUEST.PHP?page=meeting&id=2025458", "2025458")
    assert [(r.section_no, r.title) for r in refs] == [
        ("1", "Kokouksen avaus"),
        ("5", "Ilmasto-ohjelman hyväksyminen"),
        ("8", "Valtuustoaloite päihdepalveluiden saatavuudesta"),
    ]


def test_dynasty_backfill_end_to_end(tmp_path, luvn):
    site = FakeDynasty()
    store = LocalRawStore(tmp_path)
    index = Index(tmp_path / "vahti.sqlite")
    with client_for(site.handler) as client:
        adapter = DynastyAdapter(client)
        src = luvn.__class__(**{**luvn.__dict__, "since": dt.date(2025, 1, 1)})
        stats = backfill_source("luvn-aluevaltuusto", src, adapter, store, index)
    assert stats["failed"] == 0
    assert stats["meetings"] == 4  # 2022 is before 'since'
    db = index.db
    org = db.execute("SELECT slug, name_sv, kind, platform FROM organisation").fetchone()
    assert tuple(org) == ("luvn", "Västra Nylands välfärdsområde", "county", "dynasty")
    mid = db.execute("SELECT id FROM meeting WHERE source_url LIKE '%id=2025458'").fetchone()[0]
    docs = db.execute(
        "SELECT kind, section_no, source_url FROM document WHERE meeting_id = ? ORDER BY id",
        (mid,),
    ).fetchall()
    kinds = [(d["kind"], d["section_no"]) for d in docs]
    assert kinds.count(("item", "8")) == 1
    assert ("minutes", None) in kinds
    atts = sorted(d["source_url"].rsplit("/", 1)[1] for d in docs if d["kind"] == "attachment")
    assert atts == ["2025458-5-102500.PDF", "2025458-8-102547.PDF", "2025458-8-102548.PDF"]
    # The per-item PDF and the appeal instructions are not downloaded.
    assert "/kokous/2025458-8.PDF" not in site.requests
    assert "/kokous/2025458-291-0.PDF" not in site.requests

    # Step 2 runs unchanged on Dynasty pages, including the latin-1 meeting page.
    extract_text.run(db, tmp_path)
    split_items.run(db)
    filter_votes.run(db)
    item = db.execute(
        "SELECT title, text, text_z, vote_candidate FROM agenda_item WHERE meeting_id = ? AND"
        " section_no = '8'",
        (mid,),
    ).fetchone()
    assert item_text.of(item).startswith("§ 8")
    assert "äänestys" in item_text.of(item)
    assert item["vote_candidate"] == 1
    (doc_id,) = db.execute(
        "SELECT id FROM document WHERE kind = 'meeting_page' AND meeting_id = ?", (mid,)
    ).fetchone()
    page_text = text_store.text(db, doc_id)
    assert "Pöytäkirja 25.02.2025" in page_text
    index.close()


# --- Eduskunta ----------------------------------------------------------------


def members_for(aid: str, row: list) -> list[list]:
    """199 member rows matching the stated counts of a real vote row."""
    counts = [("Jaa", int(row[23])), ("Ei", int(row[24])), ("Tyhjää", int(row[25])),
              ("Poissa", int(row[26]))]  # fmt: skip
    out, n = [], 0
    for choice, k in counts:
        for _ in range(k):
            n += 1
            out.append([str(10_000 + n), aid, f"Etu{n}", f"Suku{n}", str(n), "kok       ",
                        f"{choice:<20}", "2022-12-20 13:00:37.1"])  # fmt: skip
    return out


class FakeApi:
    """The Eduskunta API over the fixtures. ``unstable`` mimics what the live
    API does for recent votes: the first time a vote's member rows are paged,
    page 1 repeats ``unstable`` rows of page 0 instead of the rows it should
    hold, as seen for vote 56908 (26 repeats in 100 + 99 rows)."""

    def __init__(self, per_page: int = 100, unstable: int = 0):
        self.per_page = per_page
        self.unstable = unstable
        self.paged: dict[str, int] = {}
        self.requests: list[str] = []
        self.years = {
            "2022": [json.loads((EDU / f"aanestys_2022_p{i}.json").read_text()) for i in (0, 1)],
            "2023": [json.loads((EDU / "aanestys_2023_p0.json").read_text())],
        }
        mem = json.loads((EDU / "edustaja.json").read_text())
        self.ecols = mem.pop("columnNames")
        self.members = mem
        r50001 = self.years["2022"][0]["rowData"][1]
        self.members["50001"] = members_for("50001", r50001)

    def handler(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        self.requests.append(url)
        parts = urlsplit(url)
        if parts.path == "/robots.txt":
            return httpx.Response(404)
        q = {k: v[0] for k, v in parse_qs(parts.query).items()}
        page = int(q.get("page", 0))
        if parts.path.endswith("/SaliDBAanestys/rows"):
            assert q["columnName"] == "IstuntoVPVuosi"
            pages = self.years.get(q["columnValue"], [])
            return httpx.Response(200, json=pages[page])
        if parts.path.endswith("/SaliDBAanestysEdustaja/rows"):
            assert q["columnName"] == "AanestysId"
            rows = self.members.get(q["columnValue"], [])
            per = int(q.get("perPage", self.per_page))
            chunk = rows[page * per : (page + 1) * per]
            passes = self.paged.get(q["columnValue"], 0)
            if page == 0:
                self.paged[q["columnValue"]] = passes = passes + 1
            if self.unstable and passes == 1 and page == 1:
                chunk = rows[: self.unstable] + chunk[self.unstable :]
            return httpx.Response(
                200,
                json={
                    "page": page,
                    "perPage": per,
                    "hasMore": (page + 1) * per < len(rows),
                    "tableName": "SaliDBAanestysEdustaja",
                    "columnNames": self.ecols,
                    "rowData": chunk,
                },
            )
        return httpx.Response(404)


@pytest.fixture
def eduskunta():
    src = load_sources()["eduskunta-taysistunto"]
    return src.__class__(**{**src.__dict__, "since": dt.date(2022, 12, 1)})


def test_session_date_ignores_utc_shift():
    row = {"IstuntoPvm": "2022-12-19 22:00:00", "IstuntoIlmoitettuAlkuaika": "2022-12-20 08:00:00"}
    assert session_date(row) == dt.date(2022, 12, 20)
    assert session_date({"IstuntoPvm": "2022-12-19 22:00:00"}) == dt.date(2022, 12, 20)
    assert section_no({"AliKohtaTunniste": "3.2", "KohtaTunniste": "3"}) == "3.2"
    assert (
        section_no({"AliKohtaTunniste": None, "KohtaTunniste": None, "KohtaJarjestys": "1"}) == "1"
    )


def test_eduskunta_import(tmp_path, eduskunta):
    api = FakeApi(per_page=100)
    store = LocalRawStore(tmp_path)
    index = Index(tmp_path / "vahti.sqlite")
    today = dt.date(2023, 1, 10)
    with client_for(api.handler) as client:
        importer = EduskuntaImporter(client, per_page=100)
        stats = importer.import_source(
            "eduskunta-taysistunto", eduskunta, store, index, today=today
        )
    assert stats == {"votes": 3, "skipped": 0, "meetings": 2, "needs_review": 1,
                     "rejected": 1, "failed": 0}  # fmt: skip
    db = index.db
    org = db.execute("SELECT slug, name_sv, kind FROM organisation").fetchone()
    assert tuple(org) == ("eduskunta", "Riksdagen", "parliament")

    v = db.execute("SELECT * FROM vote WHERE external_id = 'eduskunta:50001'").fetchone()
    assert v["status"] == "valid" and v["extracted_by"] == "source"
    assert (v["seq"], v["stated_yes"], v["stated_no"], v["stated_blank"], v["stated_absent"],
            v["stated_total"]) == (21, 134, 34, 0, 31, 199)  # fmt: skip
    assert v["question"] == "26.01.50, mietintö / 5"
    assert v["source_url"] == "https://www.eduskunta.fi/aanestystulos/21/144/2022"
    n = db.execute("SELECT count(*) FROM ballot WHERE vote_id = ?", (v["id"],)).fetchone()[0]
    assert n == 199

    m = db.execute(
        "SELECT m.* FROM meeting m JOIN agenda_item ai ON ai.meeting_id = m.id WHERE ai.id = ?",
        (v["agenda_item_id"],),
    ).fetchone()
    assert m["held_on"] == "2022-12-20"
    assert m["source_url"] == "https://www.eduskunta.fi/valtiopaivaasiakirjat/PTK+144/2022"
    item = db.execute("SELECT * FROM agenda_item WHERE id = ?", (v["agenda_item_id"],)).fetchone()
    assert item["section_no"] == "3.2" and item["source"] == "api"
    assert item["title"] == "Pääluokka 26 Sisäministeriön hallinnonala"
    assert "HE 154/2022 vp" in item_text.of(item)

    small = db.execute("SELECT * FROM vote WHERE external_id = 'eduskunta:60001'").fetchone()
    assert small["status"] == "needs_review"  # stated 3 yes, 2 yes ballots
    ballots = dict(
        db.execute("SELECT name, choice FROM ballot WHERE vote_id = ?", (small["id"],)).fetchall()
    )
    assert ballots == {"Aino Esimerkki": "yes", "Bertil Exempel": "yes", "Cecilia Malli": "no",
                       "Daniel Testi": "blank", "Eeva Koe": "absent"}  # fmt: skip
    party = db.execute(
        "SELECT party, person_external_id FROM ballot WHERE name = 'Bertil Exempel'"
        " AND vote_id = ?",
        (small["id"],),
    ).fetchone()
    assert tuple(party) == ("r", "9002")
    annulled = db.execute("SELECT status FROM vote WHERE external_id = 'eduskunta:60003'")
    assert annulled.fetchone()[0] == "rejected"
    # Swedish rows are not imported as votes of their own.
    assert db.execute("SELECT count(*) FROM vote").fetchone()[0] == 3

    # Raw API rows are kept and skip the text-extraction queue.
    doc = db.execute("SELECT * FROM document WHERE kind = 'vote_data' LIMIT 1").fetchone()
    assert doc["extracted_at"] is not None
    raw = json.loads((tmp_path / doc["r2_key"]).read_text())
    assert set(raw) == {"vote", "vote_sv", "ballots"}

    # Step 2 leaves imported items alone.
    filter_votes.run(db)
    assert (
        db.execute(
            "SELECT count(*) FROM agenda_item WHERE source = 'api' AND vote_candidate = 1"
        ).fetchone()[0]
        == 0
    )
    assert extract_text.run(db, tmp_path).done == 0

    # A second run skips what is held and fetches no member rows.
    before = len(api.requests)
    with client_for(api.handler) as client:
        stats = EduskuntaImporter(client).import_source(
            "eduskunta-taysistunto", eduskunta, store, index, today=today
        )
    # Vote 60001 failed its check, so it is fetched again in case its member
    # rows were incomplete; the others are skipped.
    assert stats["votes"] == 1 and stats["skipped"] == 2
    later = [u for u in api.requests[before:] if "Edustaja" in u]
    assert later and all("columnValue=60001" in u for u in later)
    assert "Votes:" in summary(tmp_path / "vahti.sqlite")
    index.close()


def test_eduskunta_member_rows_are_paged(tmp_path, eduskunta):
    api = FakeApi(per_page=50)
    index = Index(tmp_path / "vahti.sqlite")
    with client_for(api.handler) as client:
        EduskuntaImporter(client, per_page=50).import_source(
            "e", eduskunta, LocalRawStore(tmp_path), index, today=dt.date(2022, 12, 31), limit=1
        )
    assert index.db.execute("SELECT count(*) FROM ballot").fetchone()[0] == 199
    pages = [u for u in api.requests if "columnValue=50001" in u]
    assert len(pages) == 4
    index.close()


def test_eduskunta_unstable_paging(tmp_path, eduskunta):
    """Page 1 repeats 26 rows of page 0 and leaves 26 members out; the import
    pages again until it holds all 199 members, once each."""
    api = FakeApi(per_page=100, unstable=26)
    index = Index(tmp_path / "vahti.sqlite")
    with client_for(api.handler) as client:
        EduskuntaImporter(client).import_source(
            "e", eduskunta, LocalRawStore(tmp_path), index, today=dt.date(2022, 12, 31), limit=1
        )
    db = index.db
    v = db.execute("SELECT * FROM vote WHERE external_id = 'eduskunta:50001'").fetchone()
    assert v["status"] == "valid", v["problems"]
    tally = dict(
        db.execute(
            "SELECT choice, count(*) FROM ballot WHERE vote_id = ? GROUP BY choice", (v["id"],)
        ).fetchall()
    )
    assert tally == {"yes": 134, "no": 34, "absent": 31}
    pages = [u for u in api.requests if "columnValue=50001" in u]
    assert "perPage=100" in pages[0] and "perPage=99" in pages[-1]
    index.close()


def test_eduskunta_stops_paging_a_vote_short_in_the_open_data(tmp_path, eduskunta, caplog):
    """Vote 49119 has 198 member rows for 199 members under every page size;
    paging stops once two passes add nothing, and one warning says so."""
    api = FakeApi(per_page=100)
    api.members["50001"] = api.members["50001"][:-1]  # one absent member missing
    index = Index(tmp_path / "vahti.sqlite")
    caplog.set_level("INFO")
    with client_for(api.handler) as client:
        EduskuntaImporter(client).import_source(
            "e", eduskunta, LocalRawStore(tmp_path), index, today=dt.date(2022, 12, 31), limit=1
        )
    assert api.paged["50001"] == 3
    warnings = [r.getMessage() for r in caplog.records if r.levelname == "WARNING"]
    assert warnings == [
        "Vote 50001: the open data has 198 member rows for 199 members (3 passes);"
        " stored marked for review"
    ]
    v = index.db.execute("SELECT status FROM vote WHERE external_id = 'eduskunta:50001'")
    assert v.fetchone()[0] == "needs_review"
    index.close()


def test_eduskunta_reimports_flagged_votes(tmp_path, eduskunta):
    """A vote stored short of members by the old importer is fixed on the next run."""
    index = Index(tmp_path / "vahti.sqlite")
    store = LocalRawStore(tmp_path)

    class OnePass(EduskuntaImporter):  # the old behaviour: one pass, no dedupe
        def member_rows(self, source, aanestys_id, expected):
            return list(
                self.table_rows(source, "SaliDBAanestysEdustaja", "AanestysId", aanestys_id)
            )

    with client_for(FakeApi(unstable=26).handler) as client:
        OnePass(client).import_source(
            "e", eduskunta, store, index, today=dt.date(2022, 12, 31), limit=1
        )
    v = index.db.execute("SELECT status, problems FROM vote WHERE external_id = 'eduskunta:50001'")
    assert v.fetchone()[0] == "needs_review"

    with client_for(FakeApi(unstable=26).handler) as client:
        stats = EduskuntaImporter(client).import_source(
            "e", eduskunta, store, index, today=dt.date(2022, 12, 31), limit=1
        )
    assert stats["votes"] == 1
    v = index.db.execute("SELECT id, status FROM vote WHERE external_id = 'eduskunta:50001'")
    vid, status = v.fetchone()
    assert status == "valid"
    n = index.db.execute("SELECT count(*) FROM ballot WHERE vote_id = ?", (vid,)).fetchone()[0]
    assert n == 199
    index.close()


# --- shared vote helpers ------------------------------------------------------


def test_normalise_choice():
    assert normalise_choice("Jaa                 ") == "yes"
    assert normalise_choice("Nej") == "no"
    assert normalise_choice("Tyhjää") == "blank"
    assert normalise_choice("Frånvarande") == "absent"
    assert normalise_choice("maybe") is None


def test_check_and_save_votes(tmp_path):
    index = Index(tmp_path / "vahti.sqlite")
    db = index.db
    db.execute(
        "INSERT INTO organisation (slug, name_fi, kind, platform, base_url)"
        " VALUES ('x', 'X', 'county', 'cloudnc', 'https://x')"
    )
    db.execute("INSERT INTO body (organisation_id, name_fi, kind) VALUES (1, 'B', 'council')")
    db.execute("INSERT INTO meeting (body_id, held_on, source_url) VALUES (1, '2025-01-01', 'u')")
    db.execute(
        "INSERT INTO document (meeting_id, kind, source_url, r2_key, sha256, fetched_at)"
        " VALUES (1, 'item', 'u', 'k', 's', 'now')"
    )
    db.execute(
        "INSERT INTO agenda_item (meeting_id, section_no, text, document_id, source, updated_at)"
        " VALUES (1, '8', 't', 1, 'item_page', 'now')"
    )
    good = Vote(seq=1, question="q", stated_yes=1, stated_no=1,
                ballots=[Ballot("A", "yes"), Ballot("B", "no")])  # fmt: skip
    bad = Vote(seq=2, question="q2", stated_yes=2, ballots=[Ballot("A", "yes"), Ballot("A", "no")])
    assert check(good) == []
    assert len(check(bad)) == 2
    result = save_votes(db, 1, [good, bad], extracted_by="codex")
    assert [s for _, s in result] == ["valid", "needs_review"]
    # Replacing keeps only the given votes.
    save_votes(db, 1, [good], extracted_by="human")
    rows = db.execute("SELECT seq, extracted_by FROM vote").fetchall()
    assert [tuple(r) for r in rows] == [(1, "human")]
    assert db.execute("SELECT count(*) FROM ballot").fetchone()[0] == 2
    index.close()


def test_a_vote_keeps_its_uuid(tmp_path):
    """A vote's uuid is its public address: the same after the vote is
    extracted again (deleted and inserted), filled in for votes stored
    before there were uuids, and taken from the source's id when it has one."""
    from pipeline.votes import vote_identity, vote_uuid

    index = Index(tmp_path / "vahti.sqlite")
    db = index.db
    db.execute(
        "INSERT INTO organisation (slug, name_fi, kind, platform, base_url)"
        " VALUES ('x', 'X', 'county', 'cloudnc', 'https://x')"
    )
    db.execute("INSERT INTO body (organisation_id, name_fi, kind) VALUES (1, 'B', 'council')")
    db.execute(
        "INSERT INTO meeting (body_id, held_on, source_url) VALUES (1, '2025-01-01', 'https://x/k1')"
    )
    db.execute(
        "INSERT INTO document (meeting_id, kind, source_url, r2_key, sha256, fetched_at)"
        " VALUES (1, 'item', 'u', 'k', 's', 'now')"
    )
    db.execute(
        "INSERT INTO agenda_item (meeting_id, section_no, text, document_id, source, updated_at)"
        " VALUES (1, '8', 't', 1, 'item_page', 'now')"
    )
    expected = vote_uuid("https://x/k1#§8/1")
    save_votes(db, 1, [Vote(seq=1, question="q")], extracted_by="codex")
    assert db.execute("SELECT uuid FROM vote").fetchone()[0] == expected
    db.execute("DELETE FROM vote")
    save_votes(db, 1, [Vote(seq=1, question="q again")], extracted_by="codex")
    assert db.execute("SELECT uuid FROM vote").fetchone()[0] == expected
    db.execute("UPDATE vote SET uuid = NULL")
    db.commit()
    index.close()
    index = Index(tmp_path / "vahti.sqlite")
    assert index.db.execute("SELECT uuid FROM vote").fetchone()[0] == expected
    assert vote_identity("eduskunta:55560", "u", "3", 4) == "eduskunta:55560"
    assert (
        vote_uuid("eduskunta:55560") == "7fb0bca1-ebfd-57c4-ab26-57e57a57c18e"
    )  # pinned: ids are public
    index.close()
