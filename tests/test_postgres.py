"""Postgres (Supabase) support.

The placeholder tests always run. The rest need a Postgres server: set
VAHTI_TEST_DATABASE_URL to an admin URL (e.g. the one `make db-up` prints)
and each test gets a fresh database that is dropped afterwards. Without it
they are skipped, so the offline suite still needs no server.
"""

import os
import uuid

import pytest
from test_step2 import store  # noqa: F401  (pytest fixture)

from pipeline import db as dbmod
from pipeline import extract_votes
from pipeline.db_cli import TABLES, import_sqlite
from pipeline.db_cli import main as db_main
from pipeline.llm_backends import RulesBackend
from pipeline.process import main as process_main
from pipeline.raw_store import Index
from pipeline.status import summary


def test_placeholders():
    assert dbmod.to_pyformat("a = ? AND b LIKE '%?%' AND c = ?") == (
        "a = %s AND b LIKE '%?%' AND c = %s"
    )
    assert dbmod.to_pyformat("SELECT 5 % 2, ?") == "SELECT 5 %% 2, %s"
    assert dbmod.to_pyformat("-- why?\nSELECT ?") == "-- why?\nSELECT %s"


def test_url_and_description(monkeypatch, tmp_path):
    assert dbmod.database_url() is None
    assert dbmod.describe(tmp_path).endswith("vahti.sqlite")
    monkeypatch.setenv("VAHTI_DATABASE_URL", "postgresql://u:secret@h:5432/db")
    assert dbmod.database_url() == "postgresql://u:secret@h:5432/db"
    assert dbmod.describe(tmp_path) == "postgresql://u:***@h:5432/db"
    monkeypatch.setenv("VAHTI_DATABASE_URL", str(tmp_path / "x.sqlite"))
    assert dbmod.database_url() is None


ADMIN = os.environ.get("VAHTI_TEST_DATABASE_URL")
needs_pg = pytest.mark.skipif(not ADMIN, reason="VAHTI_TEST_DATABASE_URL not set")


@pytest.fixture
def pg_url():
    from urllib.parse import urlsplit, urlunsplit

    import psycopg

    name = f"vahti_test_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(ADMIN, autocommit=True) as admin:
        admin.execute(f"CREATE DATABASE {name}")
    url = urlunsplit(urlsplit(ADMIN)._replace(path=f"/{name}"))
    yield url
    with psycopg.connect(ADMIN, autocommit=True) as admin:
        admin.execute(f"DROP DATABASE {name} WITH (FORCE)")


@needs_pg
def test_migrations_match_the_sqlite_schema(pg_url, tmp_path):
    pg = dbmod.connect_postgres(pg_url)
    assert dbmod.apply_migrations(pg) == []  # already applied on connect
    lite = Index(tmp_path / "vahti.sqlite").db
    extract_votes.ensure_schema(lite)
    assert dbmod.tables(pg) == dbmod.tables(lite)
    for table in dbmod.tables(lite):
        assert dbmod.columns(pg, table) == dbmod.columns(lite, table), table
    pg.close()


def snapshot(db):
    """What the pipeline produced, in a form both stores give the same way."""
    items = db.execute(
        "SELECT section_no, title, vote_candidate, vote_terms FROM agenda_item ORDER BY section_no"
    ).fetchall()
    votes = db.execute(
        "SELECT ai.section_no, v.seq, v.stated_yes, v.stated_no, v.status, v.extracted_by,"
        " (SELECT count(*) FROM ballot b WHERE b.vote_id = v.id)"
        " FROM vote v JOIN agenda_item ai ON ai.id = v.agenda_item_id ORDER BY ai.section_no, v.seq"
    ).fetchall()
    return [tuple(r) for r in items], [tuple(r) for r in votes]


@needs_pg
def test_pipeline_on_postgres_matches_sqlite(store, pg_url, monkeypatch):  # noqa: F811
    tmp_path, index = store
    # Copy the collected (unprocessed) store into Postgres, then run steps 2
    # and 3 on both.
    pg = dbmod.connect_postgres(pg_url)
    counts = import_sqlite(tmp_path / "vahti.sqlite", pg)
    assert counts["document"] > 0 and counts["agenda_item"] == 0

    assert process_main(["--data-dir", str(tmp_path), "all"]) == 0
    extract_votes.run(index.db, RulesBackend())

    monkeypatch.setenv("VAHTI_DATABASE_URL", pg_url)
    assert process_main(["--data-dir", str(tmp_path), "all"]) == 0
    extract_votes.run(pg, RulesBackend())

    expected = snapshot(index.db)
    assert expected[1], "the fixture store should yield votes"
    assert snapshot(pg) == expected
    # A re-run finds nothing to do on Postgres either.
    assert extract_votes.run(pg, RulesBackend()).queued == 0
    assert extract_votes.list_votes(pg)
    assert "Votes:" in summary(pg)

    # New rows get ids past the imported ones.
    new_id = pg.execute(
        "INSERT INTO organisation (slug, name_fi, kind, platform, base_url)"
        " VALUES ('new', 'Uusi', 'municipality', 'cloudnc', 'https://example.org') RETURNING id"
    ).fetchone()[0]
    assert new_id > index.db.execute("SELECT max(id) FROM organisation").fetchone()[0]
    pg.close()


@needs_pg
def test_import_refuses_a_full_target_unless_replace(store, pg_url, monkeypatch, capsys):  # noqa: F811
    tmp_path, _ = store
    src = str(tmp_path / "vahti.sqlite")
    monkeypatch.setenv("VAHTI_DATABASE_URL", pg_url)
    assert db_main(["import", src]) == 0
    with pytest.raises(SystemExit, match="--replace"):
        db_main(["import", src])
    assert db_main(["import", "--replace", src]) == 0
    pg = dbmod.connect_postgres(pg_url)
    n = {t: pg.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in TABLES}
    assert (
        n["document"]
        == Index(tmp_path / "vahti.sqlite")
        .db.execute("SELECT count(*) FROM document")
        .fetchone()[0]
    )
    pg.close()


@needs_pg
def test_nul_bytes_are_dropped(pg_url):
    pg = dbmod.connect_postgres(pg_url)
    pg.execute(
        "INSERT INTO run_log (started_at, source, error) VALUES (?, ?, ?)", ("t", "s", "a\x00b")
    )
    assert pg.execute("SELECT error FROM run_log").fetchone()["error"] == "ab"
    pg.close()
