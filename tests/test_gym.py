"""The vote extraction gym: case files, scoring, the CLI, export from the database."""

import copy
import json
from pathlib import Path

import pytest
from test_step2 import store  # noqa: F401  (pytest fixture)

from pipeline import extract_votes, gym
from pipeline.gym_cli import main as gym_main
from pipeline.llm_backends import LLMReply, RulesBackend
from pipeline.process import main as process_main

CASES = Path(__file__).parent.parent / "eval" / "gym" / "cases"


class Oracle:
    """A backend that answers each case with its expected votes."""

    name = "oracle"
    model = None
    cache_id = "oracle:test"

    def __init__(self, cases, mutate=None):
        self.by_title = {c.title: c for c in cases}
        self.mutate = mutate
        self.calls = 0

    def check(self):
        return []

    def complete(self, request):
        self.calls += 1
        case = self.by_title[request.title]
        votes = copy.deepcopy(case.expected)
        if self.mutate:
            votes = self.mutate(case, votes)
        return LLMReply(json.dumps({"votes": votes}, ensure_ascii=False), 0.0)


def committed_cases():
    cases, problems = gym.load_cases(CASES, drafts=True)
    assert problems == []
    return cases


def test_committed_cases_are_well_formed():
    cases = committed_cases()
    assert len(cases) >= 8
    for c in cases:
        assert c.label["by"], c.id
        # Every expected vote passes the pipeline's own checks on the case text.
        assert all(p == [] for p in gym.expected_problems(c)), c.id
    assert gym_main(["--cases", str(CASES), "check"]) == 0


def test_perfect_backend_scores_everything():
    cases = committed_cases()
    report = gym.run(cases, Oracle(cases))
    s = report.summary()
    assert s["cases_correct"] == s["cases"]
    assert s["vote_recall"] == s["vote_precision"] == 1.0
    assert s["counts_exact"] == s["ballot_f1"] == s["meaning_accuracy"] == 1.0
    assert s["false_valid"] == 0 and s["pass_rate"] == 1.0


def test_rules_baseline_on_committed_cases():
    """Pins the regex baseline. Update when the rules backend or the cases change."""
    report = gym.run(committed_cases(), RulesBackend())
    s = report.summary()
    by_id = {c.case_id: c for c in report.cases}
    # Found from "41 ja-röster, 32 nej-röster och 6 blanka röster"; no meaning.
    assert by_id["synthetic-swedish-omrostning"].correct
    assert by_id["synthetic-earlier-handling-only"].correct  # board vote left out
    assert by_id["synthetic-no-vote-proposal-fell"].correct
    assert by_id["synthetic-cloudnc-two-votes"].correct
    assert s["vote_precision"] == 1.0 and s["vote_recall"] == 1.0
    # Its counts miss blank/absent in "äänin 50–29, 3 tyhjää, 7 poissa", and the
    # checks cannot see that: those wrong votes would be published.
    assert s["false_valid"] >= 1


def test_scoring_finds_each_kind_of_error():
    cases = {c.id: c for c in committed_cases()}
    case = cases["synthetic-cloudnc-two-votes"]

    def mutate(_case, votes):
        votes[0]["stated_counts"]["yes"] = 8  # wrong count
        votes[0]["ballots"][0]["choice"] = "no"  # one wrong choice
        votes[1]["ballots"] = [
            {"name": " ".join(reversed(b["name"].split())), "choice": b["choice"]}
            for b in votes[1]["ballots"]
        ]  # first name first: still the same people
        extra = copy.deepcopy(votes[1])
        extra["source_quote"] = "Rantasen ehdotus voitti."
        extra["stated_counts"] = {"yes": 1, "no": 1, "blank": None, "absent": None}
        extra["ballots"] = []
        return [*votes, extra]

    report = gym.run([case], Oracle([case], mutate))
    (c,) = report.cases
    assert not c.correct
    reasons = "\n".join(c.reasons())
    assert "vote 1: counts yes 8 (expected 7)" in reasons
    assert "wrong choice for" in reasons
    assert "vote 2" not in reasons  # name order does not matter
    assert "extra vote" in reasons
    s = report.summary()
    assert (s["votes_expected"], s["votes_predicted"], s["votes_matched"]) == (2, 3, 2)
    # Vote 1's count and its ballots disagree, so the check flags it; the extra
    # vote quotes a real line and passes, so it would be published.
    assert s["passed_checks"] == 2 and s["false_valid"] == 1 and s["false_alarm"] == 0


def test_missed_vote_and_errors():
    cases = {c.id: c for c in committed_cases()}
    case = cases["synthetic-cloudnc-board-vote"]
    report = gym.run([case], Oracle([case], lambda c, v: []))
    assert report.cases[0].reasons() == ["vote 1: missed"]

    class Broken(Oracle):
        def complete(self, request):
            return LLMReply("I could not find any votes.", 0.0)

    report = gym.run([case], Broken([case]))
    assert report.cases[0].status == "invalid_output" and not report.cases[0].correct


def test_reply_cache(tmp_path):
    cases = committed_cases()
    oracle = Oracle(cases)
    cache = gym.ReplyCache(tmp_path / "cache")
    gym.run(cases, oracle, cache=cache)
    first = oracle.calls
    report = gym.run(cases, oracle, cache=cache)
    assert first == len(cases) and oracle.calls == first
    assert report.summary()["cached"] == len(cases)


def test_load_rejects_broken_cases(tmp_path):
    good = tmp_path / "x"
    good.mkdir()
    (good / "item.txt").write_text("§ 1 Testi")
    base = {
        "id": "x",
        "documents": [{"file": "item.txt"}],
        "label": {"status": "verified", "by": "T"},
        "expected": {"votes": []},
    }
    (good / "case.json").write_text(json.dumps(base))
    assert gym.load_case(good).verified
    for change, msg in [
        ({"id": "y"}, "differs from the directory"),
        ({"label": {"status": "done"}}, "label.status"),
        ({"documents": [{"file": "nope.txt"}]}, "not found"),
        ({"expected": {"votes": [{"question": "q"}]}}, "expected: schema"),
    ]:
        (good / "case.json").write_text(json.dumps({**base, **change}))
        with pytest.raises(gym.CaseError, match=msg):
            gym.load_case(good)
    (good / "case.json").write_text(json.dumps({**base, "label": {"status": "draft"}}))
    assert gym.load_cases(tmp_path)[0] == []
    assert len(gym.load_cases(tmp_path, drafts=True)[0]) == 1


def test_cli_run_json_and_fail_under(tmp_path, capsys):
    out = tmp_path / "report.json"
    args = ["--cases", str(CASES), "run", "-q", "--json", str(out), "--no-cache"]
    assert gym_main(args) == 0
    text = capsys.readouterr().out
    assert "Cases fully right:" in text and "wrong but passed" in text
    report = json.loads(out.read_text())
    assert report["backend"] == "rules:v3" and len(report["cases"]) >= 8
    assert gym_main([*args, "--fail-under", "100"]) == 1
    assert gym_main([*args, "--case", "no-vote", "--fail-under", "100"]) == 0


def test_export_and_score_stored(store, tmp_path, capsys):  # noqa: F811
    data_dir, index = store
    assert process_main(["--data-dir", str(data_dir), "all"]) == 0
    extract_votes.run(index.db, RulesBackend())
    cases_dir = tmp_path / "cases"

    item_id = index.db.execute("SELECT id FROM agenda_item WHERE section_no = '105'").fetchone()[0]
    rc = gym_main(["--data-dir", str(data_dir), "--cases", str(cases_dir),
                   "export", str(item_id), "--sample", "5"])  # fmt: skip
    assert rc == 0
    paths = sorted(p.name for p in cases_dir.iterdir())
    assert len(paths) == 3  # the three vote candidates, § 105 once
    case = gym.load_case(cases_dir / next(p for p in paths if p.endswith("s105")))
    assert case.label["status"] == "draft"
    assert case.label["prefilled_from"] == "database (rules)"
    assert [d["file"] for d in case.documents] == ["item.txt", "att-1.txt"]
    assert "Virtanen JAA" in case.attachments()[0][1]
    assert len(case.expected) == 1 and len(case.expected[0]["ballots"]) == 3

    # Exporting again refuses to overwrite a case someone may have edited.
    assert gym_main(["--data-dir", str(data_dir), "--cases", str(cases_dir),
                     "export", str(item_id)]) == 1  # fmt: skip

    # Drafts are left out unless asked for; the stored votes match the prefill.
    assert gym_main(["--data-dir", str(data_dir), "--cases", str(cases_dir), "run"]) == 1
    capsys.readouterr()
    rc = gym_main(["--data-dir", str(data_dir), "--cases", str(cases_dir),
                   "run", "--stored", "--drafts"])  # fmt: skip
    assert rc == 0
    assert "Cases fully right:   3/3" in capsys.readouterr().out
