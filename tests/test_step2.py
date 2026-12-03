"""Build step 2: text extraction, § splitting and the vote filter, offline.

The minutes PDF is generated with pymupdf so it has a real text layer; the
item pages are the CloudNC fixtures used by test_cloudnc.py.
"""

import datetime as dt
import json
import zipfile
from io import BytesIO
from pathlib import Path

import pymupdf
import pytest

from pipeline import extract_text, filter_votes, item_text, split_items, text_store
from pipeline.adapters.base import DocumentRef, FetchedDocument, Meeting, Source
from pipeline.extract_text import extract_bytes, html_to_text
from pipeline.filter_votes import vote_terms
from pipeline.process import candidates
from pipeline.process import main as process_main
from pipeline.raw_store import Index, LocalRawStore
from pipeline.split_items import item_body, split_pages
from pipeline.status import summary

FIX = Path(__file__).parent / "fixtures" / "cloudnc"
BASE = "https://pirha.cloudnc.fi"
MEETING_URL = f"{BASE}/fi-FI/Toimielimet/Aluevaltuusto/Kokous_3112025"

SOURCE = Source(
    org="pirha",
    org_name_fi="Pirkanmaan hyvinvointialue",
    org_kind="county",
    platform="cloudnc",
    base_url=BASE,
    body_name_fi="Aluevaltuusto",
    body_kind="council",
    body_path="/fi-FI/Toimielimet/Aluevaltuusto",
)

# Pages of a minutes PDF: a table of contents, page headers that repeat the
# § number, a law reference that starts a line ("39 § ..."), and § 106 which
# has no item page of its own.
MINUTES_PAGES = [
    "Pöytäkirja 7/2025\nSisällysluettelo\n"
    "§ 98 Aluevaltuuston kokouksen avaus ........ 2\n"
    "§ 99 Kokouksen laillisuus ja päätösvaltaisuus ........ 2\n"
    "§ 104 Investointisuunnitelman täydentäminen ........ 3\n"
    "§ 105 Sosiaali- ja terveydenhuollon asiakasmaksut ........ 4\n"
    "§ 106 Valtuustoaloite ........ 5",
    "Pöytäkirja 7/2025\n§ 98\nAluevaltuuston kokouksen avaus\n"
    "Puheenjohtaja avasi kokouksen kello 13.00.\n\n"
    "§ 99 Kokouksen laillisuus ja päätösvaltaisuus\n"
    "Kokous todettiin lailliseksi ja päätösvaltaiseksi.",
    "Pöytäkirja 7/2025\n§ 104 Investointisuunnitelman täydentäminen\n"
    "Hyvinvointialuelain\n39 § mukaan aluevaltuusto hyväksyy investointisuunnitelman.\n"
    "Puheenjohtaja totesi, että asiasta on äänestettävä. JAA 52, EI 27.",
    "Pöytäkirja 7/2025\n§ 104\nJatkoa edelliseltä sivulta.\n"
    "§ 105 Sosiaali- ja terveydenhuollon asiakasmaksut\nHyväksyttiin yksimielisesti.",
    "Pöytäkirja 7/2025\n§ 106 Valtuustoaloite\nAluevaltuusto hyväksyi ehdotuksen äänin 50-29.",
]


def make_pdf(pages: list[str]) -> bytes:
    doc = pymupdf.open()
    for text in pages:
        page = doc.new_page()
        if text:
            page.insert_text((50, 60), text, fontsize=10)
    return doc.tobytes()


def make_docx(paragraphs: list[str]) -> bytes:
    ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    body = "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in paragraphs)
    xml = f'<?xml version="1.0"?><w:document xmlns:w="{ns}"><w:body>{body}</w:body></w:document>'
    buf = BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("word/document.xml", xml)
    return buf.getvalue()


# --- unit tests -------------------------------------------------------------


def test_html_drops_nav_and_item_list():
    text = html_to_text((FIX / "item_39450.html").read_text())
    assert "Kokous 3.11.2025 >" not in text  # nav
    assert "§ 98 Aluevaltuuston kokouksen avaus" not in text  # list of other items
    assert text.splitlines()[0] == "Aluevaltuusto, kokous 3.11.2025"
    assert "§ 104 Pirkanmaan hyvinvointialueen" in text
    assert "JAA 52, EI 27, tyhjiä 0, poissa 0." in text
    assert "Selvitys, Investointien rahoitus vuonna 2026.pdf" in text  # attachments kept


def test_html_table_rows_become_tab_separated_lines():
    html = (
        "<table><tr><th>Nimi</th><th>Ääni</th></tr>"
        "<tr><td>Virtanen Matti</td><td>JAA</td></tr>"
        "<tr><td>Korhonen <b>Liisa</b></td><td>EI</td></tr></table>"
    )
    assert html_to_text(html).splitlines() == [
        "Nimi\tÄäni",
        "Virtanen Matti\tJAA",
        "Korhonen Liisa\tEI",
    ]


def test_pdf_pages_and_scans():
    ok = extract_bytes(
        make_pdf(["Ensimmäinen sivu, tekstiä riittävästi.", "Toinen sivu, myös tekstiä."]), "pdf"
    )
    assert ok.status == "ok" and len(ok.pages) == 2 and ok.pages[0].startswith("Ensimmäinen")

    scan = extract_bytes(make_pdf(["Pöytäkirjan sivu, jossa on tekstiä.", ""]), "pdf")
    assert scan.status == "needs_ocr" and "[2]" in scan.error

    assert extract_bytes(make_pdf([""]), "pdf").status == "needs_ocr"
    assert extract_bytes(b"%PDF-1.7 not really", "pdf").status == "error"


def test_other_formats():
    assert extract_bytes(make_docx(["Äänestysluettelo", "Virtanen JAA"]), "docx").pages == [
        "Äänestysluettelo\nVirtanen JAA"
    ]
    assert extract_bytes(b"plain", "txt").pages == ["plain"]
    assert extract_bytes(b"\x89PNG", "png").status == "unsupported"
    assert extract_bytes(b"not a zip", "docx").status == "error"


def test_split_pages_handles_toc_headers_and_law_references():
    sections = split_pages(MINUTES_PAGES)
    assert [s.section_no for s in sections] == ["98", "99", "104", "105", "106"]
    by_no = {s.section_no: s for s in sections}
    assert by_no["98"].title == "Aluevaltuuston kokouksen avaus"
    assert by_no["98"].start_page == 2
    assert by_no["104"].start_page == 3
    assert "39 § mukaan" in by_no["104"].text  # law reference stays inside § 104
    assert "Jatkoa edelliseltä sivulta." in by_no["104"].text  # repeated header merged
    assert by_no["106"].title == "Valtuustoaloite" and by_no["106"].start_page == 5
    assert "Sisällysluettelo" not in "".join(s.text for s in sections)


def test_item_body_starts_at_heading():
    text = "Aluevaltuusto, kokous 3.11.2025\n§ 105 Asiakasmaksut\nPäätös\nHyväksyttiin."
    assert item_body(text, "105").startswith("§ 105 Asiakasmaksut")
    assert item_body("no heading here", "105") == "no heading here"


# Real CloudNC item page text (shortened): the heading is split over two
# lines, and the page ends with the list of the meeting's other items, which
# repeats "§ 33 ...". The first version cut from that list instead.
REAL_ITEM_PAGE = """Hyppää sisältöön
Etusivu
>
Kokous 23.3.2026
Aluevaltuusto, kokous 23.3.2026
Pöytäkirja on tarkastettu
§
33
Vastaus valtuustoaloitteeseen - kansainvälisen rekrytoinnin vastuullisuuden varmistamisesta
404/2025
Päätös
Aluevaltuusto päätti palauttaa asian valmisteluun.
Muutoksenhaku
Oikaisuvaatimusta ei saa tehdä päätöksestä (Laki hyvinvointialueesta 141 §).
Käsitellyt asiat
§ 32 Vastaus valtuustoaloitteeseen - Coxa Oy
§ 33 Vastaus valtuustoaloitteeseen - kansainvälisen rekrytoinnin vastuullisuuden varmistamisesta
§ 34 Vastaus valtuustoaloitteeseen - Ikäihmisten palveluiden saatavuus
§ 35 Aluevaltuutettujen aloitteet"""


def test_item_body_on_real_cloudnc_page():
    body = item_body(REAL_ITEM_PAGE, "33")
    assert body.startswith("§ 33 Vastaus valtuustoaloitteeseen - kansainvälisen")
    assert "palauttaa asian valmisteluun" in body
    assert "Käsitellyt asiat" not in body and "§ 34" not in body
    # Without the list heading, a trailing run of § lines is still dropped.
    no_head = REAL_ITEM_PAGE.replace("Käsitellyt asiat\n", "")
    assert "§ 34" not in item_body(no_head, "33")


@pytest.mark.parametrize(
    ("text", "terms"),
    [
        ("Asiasta äänestettiin. JAA 52, EI 27.", ["äänestettiin", "jaa N"]),
        ("Äänestys toimitettiin nimenhuutoäänestyksenä.", ["äänestys toimitettiin"]),
        ("hyväksyi äänin 50-29", ["äänin N-N"]),
        ("Fullmäktige röstade. Med 50 röster mot 29.", ["röstade", "med N röster mot N"]),
        ("Omröstningen verkställdes.", ["omröstningen verkställdes"]),
        (
            "Suoritetussa äänestyksessä annettiin 50 jaa-ääntä ja 29 ei-ääntä.",
            ["suoritetussa äänestyksessä", "jaa-ääntä", "ei-ääntä"],
        ),
        ("A Matti JAA\nB Liisa\tEI\nC Pekka TYHJÄ", ["jaa/ei-luettelo"]),
        ("Hyväksyttiin yksimielisesti. Ei muutoksia.", []),
        ("Valtuusto merkitsi tiedoksi.", []),
        # Rules of procedure talk about voting without recording a vote.
        ("Puheenjohtajan on tehtävä äänestysesitys. Äänestys toimitetaan nimenhuutona.", []),
        ("Toteutunut\tEI\nSuunniteltu\tJAA", []),  # a table cell, not a roll call
        ("Vaihtoehto EI ole käytössä.", []),
    ],
)
def test_vote_terms(text, terms):
    assert vote_terms(text) == terms


# --- whole step on a small store ---------------------------------------------


@pytest.fixture
def store(tmp_path):
    raw = LocalRawStore(tmp_path)
    index = Index(tmp_path / "vahti.sqlite")
    meeting = Meeting(SOURCE, dt.date(2025, 11, 3), MEETING_URL, "minutes", "Kokous 3.11.2025")
    meeting_id = index.upsert_meeting(index.body_id(SOURCE), meeting)["id"]

    def add(kind, url, content, ext, title="", section_no=None):
        key, sha, _ = raw.put("pirha", content, ext)
        ref = DocumentRef(kind=kind, source_url=url, title=title, section_no=section_no)
        index.add_document(meeting_id, FetchedDocument(ref, content, ""), key, sha)

    add("meeting_page", MEETING_URL, (FIX / "meeting_3112025.html").read_bytes(), "html")
    add("minutes", f"{BASE}/download/noname/minutes/1", make_pdf(MINUTES_PAGES), "pdf", "Lataa")
    titles = {
        39447: ("98", "§ 98 Aluevaltuuston kokouksen avaus"),
        39448: ("99", "§ 99 Kokouksen laillisuus ja päätösvaltaisuus"),
        39450: ("104", "§ 104 Pirkanmaan hyvinvointialueen investointisuunnitelman täydentäminen"),
        39451: ("105", "§ 105 Sosiaali- ja terveydenhuollon asiakasmaksut"),
    }
    for item_id, (no, title) in titles.items():
        add("item", f"{BASE}/fi-FI/content/{item_id}/14583",
            (FIX / f"item_{item_id}.html").read_bytes(), "html", title, no)  # fmt: skip
    # § 105 has no vote in its own text, but its attachment is a vote list.
    vote_list = make_docx(["Äänestysluettelo", "Virtanen JAA", "Korhonen EI", "Nieminen JAA"])
    add("attachment", f"{BASE}/download/noname/att/2", vote_list, "docx", "Äänestys.docx", "105")
    add(
        "attachment", f"{BASE}/download/noname/att/3", make_pdf(["", ""]), "pdf", "Skannattu", "104"
    )
    add("attachment", f"{BASE}/download/noname/att/4", b"\x89PNG", "png", "Kuva", "104")
    yield tmp_path, index
    index.close()


def test_full_step(store):
    data_dir, index = store
    db = index.db

    stats = extract_text.run(db, data_dir)
    assert stats.done == 9
    assert stats.by_status == {"ok": 7, "needs_ocr": 1, "unsupported": 1}
    assert db.execute("SELECT count(*) FROM document WHERE extracted_at IS NULL").fetchone()[0] == 0
    assert extract_text.run(db, data_dir).done == 0  # queue is empty
    assert extract_text.run(db, data_dir, redo=["needs_ocr"]).done == 1

    split = split_items.run(db)
    assert (split.from_item_pages, split.from_minutes_pdf) == (4, 1)
    rows = {
        r["section_no"]: r
        for r in db.execute("SELECT * FROM agenda_item ORDER BY CAST(section_no AS INTEGER)")
    }
    assert list(rows) == ["98", "99", "104", "105", "106"]
    assert rows["104"]["source"] == "item_page"
    assert item_text.of(rows["104"]).startswith("§ 104 Pirkanmaan")
    assert rows["104"]["minutes_page"] == 3
    assert rows["104"]["title"].startswith("Pirkanmaan hyvinvointialueen")
    assert rows["106"]["source"] == "minutes_pdf"
    assert rows["106"]["title"] == "Valtuustoaloite"

    ids_before = {no: r["id"] for no, r in rows.items()}
    split_items.run(db)  # idempotent, ids stable
    ids_after = {r[0]: r[1] for r in db.execute("SELECT section_no, id FROM agenda_item")}
    assert ids_after == ids_before

    fstats = filter_votes.run(db)
    assert (fstats.items, fstats.candidates) == (5, 3)
    flagged = {
        r[0]: (json.loads(r[1]), json.loads(r[2]))
        for r in db.execute(
            "SELECT section_no, vote_terms, vote_attachment_ids FROM agenda_item"
            " WHERE vote_candidate = 1"
        )
    }
    assert set(flagged) == {"104", "105", "106"}
    assert flagged["104"][0] == ["jaa N"]
    assert flagged["105"][0] == ["jaa/ei-luettelo"] and len(flagged["105"][1]) == 1
    assert flagged["106"][0] == ["äänin N-N"]

    lines = candidates(db)
    assert len(lines) == 3 and "§ 104" in lines[0] and "p.3" in lines[0]

    text = summary(data_dir / "vahti.sqlite")
    assert "Agenda items: 5, of which 3 may contain a vote" in text
    assert "needs_ocr" in text


def test_cli_all(store, capsys):
    data_dir, _ = store
    assert process_main(["--data-dir", str(data_dir), "all"]) == 0
    out = capsys.readouterr().out
    assert "extract: 9 documents" in out
    assert "split: 5 items in 1 meetings" in out
    assert "filter: 3 of 5 items may contain a vote" in out
    assert process_main(["--data-dir", str(data_dir / "missing"), "all"]) == 1


def test_mupdf_messages_stay_off_the_terminal(capfd):
    """MuPDF prints what it repairs ("MuPDF error: format error: ...") to the
    terminal itself, with no document named; extraction keeps that quiet."""
    doc = pymupdf.open()
    doc.new_page().insert_text((72, 72), "Hello world " * 20)
    good = doc.tobytes()
    half = len(good) // 2
    broken = (good[:half] + b"garbage" + good[half + 7 :]).replace(b"xref", b"xreX")
    capfd.readouterr()
    extract_text.pdf_to_pages(broken)
    assert "MuPDF" not in capfd.readouterr().err


def test_progress_lines_into_a_log():
    """Into a file, a progress line every ``every`` seconds, with a rate and time left."""
    from io import StringIO

    from pipeline.console import Progress

    now = [0.0]
    out = StringIO()
    with Progress("extract", 400, "documents", every=30, stream=out, clock=lambda: now[0]) as p:
        for _ in range(100):
            now[0] += 0.5
            p.step()
    assert out.getvalue().splitlines() == [
        "extract: 60 of 400 documents (15%), 2.0 a second, about 2 min 50 s left",
    ]


def test_split_is_incremental_and_never_blanks_text_it_cannot_see(store, capsys):
    data_dir, index = store
    db = index.db
    assert process_main(["--data-dir", str(data_dir), "all"]) == 0
    capsys.readouterr()
    texts = "SELECT section_no, text, text_z FROM agenda_item"
    before = {r[0]: item_text.of(r) for r in db.execute(texts)}
    assert before["104"].startswith("§ 104 Pirkanmaan")

    # Nothing new: nothing split, nothing filtered.
    assert process_main(["--data-dir", str(data_dir), "all"]) == 0
    out = capsys.readouterr().out
    assert "split: 0 items in 0 meetings" in out and "filter: 0 of 0 items" in out

    # The text store and raw files are elsewhere (GitHub Actions); a newer
    # extraction makes the meeting due for a split.
    (data_dir / "text.sqlite").unlink()
    for f in (data_dir / "raw").rglob("*.*"):
        f.unlink()
    db.execute("UPDATE extraction SET extracted_at = '2999-01-01T00:00:00+00:00'")
    db.commit()
    stats = split_items.run(db)
    assert stats.no_text == 1 and stats.meetings == 0
    fstats = filter_votes.run(db)
    after = {r[0]: item_text.of(r) for r in db.execute(texts)}
    assert after == before
    assert fstats.no_text == 1  # § 105: its vote list attachment is not here
    assert (
        db.execute("SELECT vote_candidate FROM agenda_item WHERE section_no = '105'").fetchone()[0]
        == 1
    )


def test_here_report_counts_text_raw_and_neither(store):
    from pipeline.status import here_report

    data_dir, index = store
    extract_text.run(index.db, data_dir)
    report = here_report(index.db, data_dir)
    # 9 documents, 8 extracted ok or needs_ocr (the PNG is unsupported), all with text here.
    assert "  pirha                          8       8        0        0" in report
    assert "neither cannot be split" not in report
    for f in (data_dir / "raw").rglob("*.html"):
        f.unlink()
    index.db.execute("DELETE FROM extraction WHERE document_id = 1")  # not extracted: not counted
    texts = text_store.TextStore.for_data_dir(data_dir)
    texts.db.execute("DELETE FROM page_text")
    texts.db.commit()
    report = here_report(index.db, data_dir)
    # The 4 item pages (HTML) have neither; the PDFs and the DOCX still have their raw file.
    assert "  pirha                          7       0        3        4" in report
    assert "just collect new --refresh" in report


def test_file_sizes_are_recorded_and_filled_in(tmp_path):
    from pipeline import doc_sizes

    index = Index(tmp_path / "vahti.sqlite")
    store = LocalRawStore(tmp_path)
    body = index.body_id(SOURCE)
    meeting = index.upsert_meeting(
        body,
        Meeting(SOURCE, dt.date(2025, 12, 3), MEETING_URL, "minutes"),
    )
    ref = DocumentRef(kind="minutes", source_url=f"{BASE}/a.pdf")
    content = b"%PDF-1.4 twelve"
    key, sha, _ = store.put("pirha", content, "pdf")
    index.add_document(meeting["id"], FetchedDocument(ref, content, "application/pdf"), key, sha)
    assert index.db.execute("SELECT bytes FROM document").fetchone()[0] == len(content)

    # A file stored before sizes were recorded, and one whose file is elsewhere.
    index.db.execute("UPDATE document SET bytes = NULL")
    index.db.execute(
        "INSERT INTO document (meeting_id, kind, source_url, r2_key, sha256, fetched_at)"
        " VALUES (?, 'attachment', 'x', 'raw/pirha/gone.pdf', 'gone', 'now')",
        (meeting["id"],),
    )
    stats = doc_sizes.run(index.db, tmp_path)
    assert (stats.filled, stats.not_here) == (1, 1)
    sizes = [r[0] for r in index.db.execute("SELECT bytes FROM document ORDER BY id")]
    assert sizes == [len(content), None]
