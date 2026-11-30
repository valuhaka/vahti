"""The gym labelling app (just gym label): its API over a case directory."""

import json
import shutil
import threading
import urllib.error
import urllib.request
from http.server import HTTPServer
from pathlib import Path

import pytest
from test_step2 import store  # noqa: F401  (pytest fixture)

from pipeline import extract_votes, gym, gym_label, people
from pipeline.llm_backends import RulesBackend
from pipeline.process import main as process_main

CASES = Path(__file__).parent.parent / "eval" / "gym" / "cases"


@pytest.fixture
def serve():
    servers = []

    def start(app):
        server = HTTPServer(("127.0.0.1", 0), gym_label.make_handler(app))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        servers.append(server)
        base = f"http://127.0.0.1:{server.server_address[1]}"

        def call(method, path, body=None, header=True):
            req = urllib.request.Request(
                base + path,
                method=method,
                data=None if body is None else json.dumps(body).encode(),
                headers={
                    "Content-Type": "application/json",
                    **({"X-Gym-Label": "1"} if header else {}),
                },
            )
            try:
                with urllib.request.urlopen(req) as r:
                    raw = r.read()
                    return r.status, raw if path == "/" else json.loads(raw)
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read())

        return call

    yield start
    for s in servers:
        s.shutdown()
        s.server_close()


def test_label_cases_without_a_database(tmp_path, serve):
    cases = tmp_path / "cases"
    shutil.copytree(CASES, cases)
    call = serve(gym_label.Labeller(cases, tmp_path / "data"))

    status, page = call("GET", "/")
    assert status == 200 and b"Gym labelling" in page
    status, listing = call("GET", "/api/cases")
    assert status == 200 and listing["database"] is False and listing["problems"] == []
    assert len(listing["cases"]) == len(list(CASES.iterdir()))

    cid = "synthetic-cloudnc-two-votes"
    status, got = call("GET", f"/api/cases/{cid}")
    assert status == 200
    assert (
        got["documents"][0]["file"] == "item.txt" and "Äänestyksessä" in got["documents"][0]["text"]
    )
    assert got["checks"] == [[], []] and got["people"] == [] and got["matches"] == {}
    votes = got["case"]["expected"]["votes"]
    assert all(b["person"] is None for v in votes for b in v["ballots"])

    # Checking unsaved votes writes nothing and reports the problems.
    bad = json.loads(json.dumps(votes))
    bad[0]["stated_counts"]["yes"] = 8
    bad[1]["source_quote"] = "not in the text"
    status, checked = call("POST", f"/api/cases/{cid}/check", {"votes": bad})
    assert status == 200
    assert checked["checks"][0] == ["count_mismatch: yes stated 8, ballots tally 7"]
    assert checked["checks"][1] == ["quote_not_found"]
    assert gym.load_case(cases / cid).expected[0]["stated_counts"]["yes"] == 7

    # Writes need the page's header.
    assert call("PUT", f"/api/cases/{cid}", {"label": {}}, header=False)[0] == 403

    # Save: one vote removed, a person named, back to draft and then verified.
    one = votes[:1]
    one[0]["ballots"][0]["person"] = "3f1c0d6e-0000-4000-8000-000000000001"
    one[0]["yes_means"] = "  "
    status, saved = call(
        "PUT", f"/api/cases/{cid}", {"label": {"status": "draft"}, "expected": {"votes": one}}
    )
    assert status == 200 and saved["case"]["label"]["status"] == "draft"
    case = gym.load_case(cases / cid)
    assert len(case.expected) == 1 and case.expected[0]["yes_means"] is None
    assert case.labelled[0]["ballots"][0]["person"].startswith("3f1c0d6e")
    raw = json.loads((cases / cid / "case.json").read_text())
    assert raw["expected"]["votes"][0]["ballots"][0]["person"].startswith("3f1c0d6e")
    assert raw["expected"]["votes"][0]["ballots"][1]["person"] is None

    # Verified needs initials; the date is filled in.
    status, err = call("PUT", f"/api/cases/{cid}", {"label": {"status": "verified", "by": ""}})
    assert status == 422 and "initials" in err["error"]
    status, saved = call("PUT", f"/api/cases/{cid}", {"label": {"status": "verified", "by": "ÄH"}})
    assert status == 200 and saved["case"]["label"]["on"]

    # A save that would break the case is refused and leaves the file as it was.
    before = (cases / cid / "case.json").read_text()
    broken = [dict(one[0], ballots=[{"name": "X", "choice": "maybe"}])]
    status, err = call("PUT", f"/api/cases/{cid}", {"expected": {"votes": broken}})
    assert status == 422 and "schema" in err["error"]
    assert (cases / cid / "case.json").read_text() == before

    assert call("GET", "/api/cases/nope")[0] == 404
    assert call("GET", "/api/cases/..")[0] == 404
    status, err = call("POST", "/api/export", {"sample": 1})
    assert status == 422 and "no database" in err["error"]


def test_label_matches_ballots_to_people(store, tmp_path, serve):  # noqa: F811
    data_dir, index = store
    assert process_main(["--data-dir", str(data_dir), "all"]) == 0
    extract_votes.run(index.db, RulesBackend())
    people.update(index.db)
    index.db.commit()
    cases = tmp_path / "cases"
    cases.mkdir()
    call = serve(gym_label.Labeller(cases, data_dir))

    status, out = call("POST", "/api/export", {"items": ["39451"]})
    assert status == 200 and len(out["written"]) == 1, out
    cid = out["written"][0]
    status, got = call("GET", f"/api/cases/{cid}")
    assert status == 200
    names = {p["name"] for p in got["people"]}
    assert {"Virtanen", "Korhonen", "Nieminen"} <= {n.split()[-1] for n in names}
    # The export took each ballot's person from the database.
    ballots = got["case"]["expected"]["votes"][0]["ballots"]
    uuids = {p["uuid"] for p in got["people"]}
    assert ballots and all(b["person"] in uuids for b in ballots)
    assert set(got["matches"]) == {b["name"] for b in ballots}

    # A name typed in the page is matched on the next check.
    status, checked = call("POST", f"/api/cases/{cid}/check", {"votes": [
        dict(got["case"]["expected"]["votes"][0], ballots=[{"name": "Korhonen", "choice": "no"}])
    ]})  # fmt: skip
    assert checked["matches"]["Korhonen"] in uuids

    # Sampling skips items that already have a case.
    status, out = call("POST", "/api/export", {"sample": 5})
    assert status == 200 and cid not in out["written"]
