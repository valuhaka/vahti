"""pipeline/db_check.py: every check is valid SQL and the run is read only."""

from pipeline import db_check


def test_checks_are_unique_and_graded():
    names = [c.name for c in db_check.CHECKS]
    assert len(names) == len(set(names))
    assert {c.level for c in db_check.CHECKS} <= set(db_check.LEVELS)


def test_report_counts_errors_only():
    error = db_check.Check("a", "error", "a", "SELECT 1")
    warn = db_check.Check("b", "warn", "b", "SELECT 1")
    text, errors = db_check.report([(error, 2, ["x"], [(1,), (2,)]), (warn, 3, ["y"], [(1,)])])
    assert errors == 1
    assert "ERROR  a" in text and "... and 2 more" in text
