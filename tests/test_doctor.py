"""`make doctor` checks and the grouped `make <group> <command>` dispatch."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

from pipeline import doctor

ROOT = Path(__file__).resolve().parent.parent


def test_redact_hides_password():
    url = "postgresql://postgres.abc:s3cret@aws-0-eu.pooler.supabase.com:5432/postgres"
    assert doctor.redact(url) == "postgres.abc@aws-0-eu.pooler.supabase.com:5432/postgres"
    assert "s3cret" not in doctor.redact(url)


def test_is_local():
    assert doctor.is_local("postgresql://postgres:postgres@localhost:54322/postgres")
    assert not doctor.is_local("postgresql://u:p@db.example.supabase.co:5432/postgres")


def test_contact(monkeypatch):
    monkeypatch.delenv("VAHTI_CONTACT", raising=False)
    assert doctor.check_contact().status == doctor.FAIL
    monkeypatch.setenv("VAHTI_CONTACT", "me@example.org")
    assert doctor.check_contact().status == doctor.OK


def test_database_unset_is_a_warning(monkeypatch, tmp_path):
    monkeypatch.delenv("VAHTI_DATABASE_URL", raising=False)
    r = doctor.check_database(tmp_path)
    assert r.status == doctor.WARN
    assert "vahti.sqlite" in r.detail


def test_database_not_a_postgres_url_fails(monkeypatch, tmp_path):
    monkeypatch.setenv("VAHTI_DATABASE_URL", "db.example.org:5432")
    assert doctor.check_database(tmp_path).status == doctor.FAIL


def test_database_unreachable_local_suggests_db_up(monkeypatch, tmp_path):
    # Port 1 on localhost refuses at once; the hint is for the usual port only.
    monkeypatch.setenv("VAHTI_DATABASE_URL", "postgresql://postgres:postgres@localhost:1/postgres")
    r = doctor.check_database(tmp_path)
    assert r.status == doctor.FAIL
    assert "not reachable" in r.detail


def test_docker_missing(monkeypatch):
    monkeypatch.setattr(doctor.shutil, "which", lambda _name: None)
    assert doctor.check_docker(needed=False).status == doctor.WARN
    assert doctor.check_docker(needed=True).status == doctor.FAIL


def test_rules_backend_needs_nothing():
    assert doctor.check_backend("rules").status == doctor.OK


needs_make = pytest.mark.skipif(shutil.which("make") is None, reason="make not installed")


def _dry_run(*goals: str) -> str:
    proc = subprocess.run(
        ["make", "-n", *goals], cwd=ROOT, capture_output=True, text=True, check=True
    )
    return proc.stdout


@needs_make
@pytest.mark.parametrize(
    ("goals", "target"),
    [
        (("site", "dev"), "site-dev"),
        (("db", "up", "native"), "db-up-native"),
        (("votes", "extract"), "votes-extract"),
        (("smoke", "counties"), "smoke-counties"),
    ],
)
def test_grouped_goals_run_the_dashed_target(goals, target):
    assert f"-f Makefile {target}" in _dry_run(*goals)


@needs_make
def test_ungrouped_goals_run_one_by_one():
    out = _dry_run("split", "filter")
    assert "vahti-process --data-dir data split" in out
    assert "vahti-process --data-dir data filter" in out
