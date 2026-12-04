"""Postgres (Supabase) support.

The placeholder tests always run. The rest need a Postgres server: set
VAHTI_TEST_DATABASE_URL to an admin URL (e.g. the one `just db up` prints)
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
    pg.data_dir = tmp_path  # where the text store is, as dbmod.connect sets it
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
def test_size_lists_every_table_and_text_kind(store, pg_url, monkeypatch, capsys):  # noqa: F811
    tmp_path, _ = store
    monkeypatch.setenv("VAHTI_DATABASE_URL", pg_url)
    assert db_main(["import", str(tmp_path / "vahti.sqlite")]) == 0
    capsys.readouterr()
    assert db_main(["size"]) == 0
    out = capsys.readouterr().out
    for table in TABLES:
        assert f"\n{table} " in out
    assert "Stored text by kind" in out
    pg = dbmod.connect_postgres(pg_url)
    indexes = {r[0] for r in pg.execute("SELECT indexname FROM pg_indexes").fetchall()}
    assert not {"ballot_vote", "document_url"} & indexes
    pg.close()


@needs_pg
def test_nul_bytes_are_dropped(pg_url):
    pg = dbmod.connect_postgres(pg_url)
    pg.execute(
        "INSERT INTO run_log (started_at, source, error) VALUES (?, ?, ?)", ("t", "s", "a\x00b")
    )
    assert pg.execute("SELECT error FROM run_log").fetchone()["error"] == "ab"
    pg.close()


def test_site_url_keeps_the_supabase_project():
    from pipeline.db_cli import site_url

    url = "postgresql://postgres.abcd:secret@aws-0-eu-north-1.pooler.supabase.com:5432/postgres"
    assert site_url(url, "vahti_site", "p/w") == (
        "postgresql://vahti_site.abcd:p%2Fw@aws-0-eu-north-1.pooler.supabase.com:5432/postgres"
    )
    assert site_url("postgresql://postgres:postgres@localhost:54322/postgres", "r", "x") == (
        "postgresql://r:x@localhost:54322/postgres"
    )


@needs_pg
def test_site_role_reads_published_tables_only(pg_url):
    import psycopg

    from pipeline.db_cli import create_site_role, site_url

    db = dbmod.connect_postgres(pg_url)
    try:
        create_site_role(db, "vahti_site_test", "first")
        assert create_site_role(db, "vahti_site_test", "pw-test") is False
        db.execute("DELETE FROM organisation")
        db.execute(
            "INSERT INTO organisation (slug, name_fi, kind, platform, base_url)"
            " VALUES ('x', 'X', 'county', 'cloudnc', 'https://x')"
        )
        db.commit()
        with psycopg.connect(site_url(pg_url, "vahti_site_test", "pw-test")) as reader:
            assert reader.execute("SELECT slug FROM organisation").fetchall() == [("x",)]
            # The packed ballots read through the view, as the site build does.
            assert reader.execute("SELECT count(*) FROM ballot").fetchone() == (0,)
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                reader.execute("SELECT 1 FROM llm_cache")
    finally:
        db.execute("DELETE FROM organisation")
        db.commit()
        db.close()
        with psycopg.connect(ADMIN, autocommit=True) as admin:
            admin.execute("DROP ROLE IF EXISTS vahti_site_test")


@needs_pg
def test_import_from_another_postgres(store, pg_url, monkeypatch):  # noqa: F811
    """`just db push`: the local Postgres copied into an empty one, ids kept."""
    import psycopg

    from pipeline.db_cli import import_postgres

    # Fill the source from the step 2 fixture store, through the SQLite import.
    tmp_path, index = store
    index.close()
    src = dbmod.connect_postgres(pg_url)
    import_sqlite(tmp_path / "vahti.sqlite", src)
    expected = {t: src.execute(f"SELECT count(*) FROM {t}").fetchone()[0] for t in TABLES}
    src.close()

    name = f"vahti_test_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(ADMIN, autocommit=True) as admin:
        admin.execute(f"CREATE DATABASE {name}")
    from urllib.parse import urlsplit, urlunsplit

    target_url = urlunsplit(urlsplit(ADMIN)._replace(path=f"/{name}"))
    try:
        target = dbmod.connect_postgres(target_url)
        counts = import_postgres(pg_url, target)
        assert counts == expected
        assert any(counts.values())
        with pytest.raises(SystemExit):
            import_postgres(pg_url, target)  # not empty any more
        target.close()
    finally:
        with psycopg.connect(ADMIN, autocommit=True) as admin:
            admin.execute(f"DROP DATABASE {name} WITH (FORCE)")


def test_site_role_refuses_a_local_database(monkeypatch, capsys):
    from pipeline.db_cli import is_local

    assert is_local("postgresql://postgres:postgres@localhost:54322/postgres")
    assert is_local("postgresql://postgres@127.0.0.1:5432/postgres")
    assert not is_local(
        "postgresql://postgres.abcd:x@aws-0-eu-north-1.pooler.supabase.com:5432/postgres"
    )
    monkeypatch.setenv(
        "VAHTI_DATABASE_URL", "postgresql://postgres:postgres@localhost:54322/postgres"
    )
    assert db_main(["site-role"]) == 2
    assert "points at this machine" in capsys.readouterr().err


@needs_pg
def test_people_on_postgres(pg_url, tmp_path):
    """Linking, the roster import and a merge run on Postgres as on SQLite."""
    import datetime as dt

    import httpx
    from test_sources import EDU, FakeApi, client_for

    from pipeline import people
    from pipeline.backfill import load_sources
    from pipeline.eduskunta import EduskuntaImporter
    from pipeline.raw_store import LocalRawStore

    src = load_sources()["eduskunta-taysistunto"]
    src = src.__class__(**{**src.__dict__, "since": dt.date(2022, 12, 1)})
    index = Index(db=dbmod.connect_postgres(pg_url))
    db = index.db
    with client_for(FakeApi().handler) as client:
        EduskuntaImporter(client).import_source(
            "eduskunta-taysistunto", src, LocalRawStore(tmp_path), index, today=dt.date(2023, 1, 10)
        )
    people.update(db)
    assert db.execute("SELECT COUNT(*) FROM ballot WHERE person_id IS NULL").fetchone()[0] == 0
    rows = {
        "columnNames": ["personId", "lastname", "firstname", "party", "XmlDataFi"],
        "rowData": [["9001", "Esimerkki", "Aino", "kok", (EDU / "member_9001.xml").read_text()]],
        "hasMore": False,
    }

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(404)
        return httpx.Response(200, json=rows)

    with client_for(handler) as client:
        assert people.import_eduskunta_members(client, db)["members"] == 1
    stats = people.update(db)
    assert stats["seats"] > 0
    aino = people.find_person(db, "eduskunta:9001")
    other = people.find_person(db, "eduskunta:9002")
    people.merge_people(db, aino, other)
    db.commit()
    assert people.find_person(db, "eduskunta:9002") == aino
    n = db.execute("SELECT COUNT(*) FROM membership WHERE person_id = ?", (aino,)).fetchone()[0]
    assert n >= 4
    db.close()


def _new_db():
    from urllib.parse import urlsplit, urlunsplit

    import psycopg

    name = f"vahti_test_{uuid.uuid4().hex[:10]}"
    with psycopg.connect(ADMIN, autocommit=True) as admin:
        admin.execute(f"CREATE DATABASE {name}")
    return name, urlunsplit(urlsplit(ADMIN)._replace(path=f"/{name}"))


def _drop_db(name):
    import psycopg

    with psycopg.connect(ADMIN, autocommit=True) as admin:
        admin.execute(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)")


@needs_pg
def test_push_replace_keeps_what_only_the_target_has(store, pg_url, monkeypatch, capsys):  # noqa: F811
    """`just db push-replace`: the local Postgres replaces production only when
    production has nothing the local one lacks; LLM replies are kept."""
    tmp_path, index = store
    index.close()
    src = dbmod.connect_postgres(pg_url)
    import_sqlite(tmp_path / "vahti.sqlite", src)
    src.close()

    name, target_url = _new_db()
    try:
        target = dbmod.connect_postgres(target_url)
        import_sqlite(tmp_path / "vahti.sqlite", target)
        # Production has a meeting the local copy lacks, and an LLM reply.
        body_id = target.execute("SELECT id FROM body LIMIT 1").fetchone()[0]
        target.execute(
            "INSERT INTO meeting (body_id, held_on, source_url)"
            " VALUES (?, '2025-12-01', 'https://example.org/only-in-prod')",
            (body_id,),
        )
        target.execute(
            "INSERT INTO llm_cache (key, backend, prompt_version, prompt_sha256, response,"
            " created_at) VALUES ('k1', 'codex', 'v1', 'sha', '{}', '2026-11-26')"
        )
        # ...and an older version of a page the local copy has re-fetched.
        cols = sorted(dbmod.columns(target, "document") - {"id", "sha256"})
        target.execute(
            f"INSERT INTO document ({', '.join(cols)}, sha256)"
            f" SELECT {', '.join(cols)}, 'old' FROM document ORDER BY id LIMIT 1"
        )
        target.commit()
        target.close()

        monkeypatch.setenv("VAHTI_DATABASE_URL", target_url)
        assert db_main(["import", "--check", pg_url]) == 0
        out = capsys.readouterr().out
        assert "only-in-prod" in out and "llm_cache" in out
        assert "1 another version in the source, 0 not at all" in out
        assert "old  (other version)" in out

        with pytest.raises(SystemExit, match="--force"):
            db_main(["import", "--replace", pg_url])
        target = dbmod.connect_postgres(target_url)
        assert target.execute(
            "SELECT 1 FROM meeting WHERE source_url = 'https://example.org/only-in-prod'"
        ).fetchone()  # nothing changed

        # Without the extra meeting it goes through, and the reply stays.
        target.execute("DELETE FROM meeting WHERE source_url = 'https://example.org/only-in-prod'")
        target.execute("DELETE FROM document WHERE sha256 = 'old'")
        target.commit()
        target.close()
        assert db_main(["import", "--replace", pg_url]) == 0
        target = dbmod.connect_postgres(target_url)
        assert target.execute("SELECT key FROM llm_cache").fetchall() == [("k1",)]
        target.close()

        # --force replaces even when production has more.
        assert db_main(["import", "--replace", "--force", pg_url]) == 0
    finally:
        _drop_db(name)


@needs_pg
def test_backup_creates_a_copy(store, pg_url, monkeypatch):  # noqa: F811
    """`just prod db backup`: production copied into a new local database."""
    tmp_path, index = store
    index.close()
    src = dbmod.connect_postgres(pg_url)
    import_sqlite(tmp_path / "vahti.sqlite", src)
    expected = src.execute("SELECT count(*) FROM document").fetchone()[0]
    src.close()

    from urllib.parse import urlsplit, urlunsplit

    name = f"vahti_test_{uuid.uuid4().hex[:10]}"
    dest = urlunsplit(urlsplit(ADMIN)._replace(path=f"/{name}"))
    monkeypatch.setenv("VAHTI_DATABASE_URL", pg_url)
    try:
        assert db_main(["backup", dest]) == 0
        assert db_main(["backup", dest]) == 0  # again: replaces the old copy
        copy = dbmod.connect_postgres(dest)
        assert copy.execute("SELECT count(*) FROM document").fetchone()[0] == expected
        copy.close()
    finally:
        _drop_db(name)


@needs_pg
def test_integrity_checks_run_on_the_schema(pg_url):
    from pipeline import db_check

    pg = dbmod.connect_postgres(pg_url)
    try:
        results = db_check.run_checks(pg)
        # Read only: a write in the same session still works afterwards.
        pg.execute("SELECT 1").fetchone()
    finally:
        pg.close()
    assert [r[0].name for r in results] == [c.name for c in db_check.CHECKS]
    assert all(n == 0 for _, n, _, _ in results), [(r[0].name, r[2]) for r in results if r[1] != 0]


def _drop(db):
    """Close ``db``'s connection from the server side, as a pooler timeout does."""
    import psycopg

    pid = db._conn.info.backend_pid
    with psycopg.connect(ADMIN, autocommit=True) as admin:
        admin.execute("SELECT pg_terminate_backend(%s)", (pid,))


@pytest.fixture
def no_pauses(monkeypatch):
    monkeypatch.setattr(dbmod, "RETRY_PAUSES", (0.0, 0.0, 0.0))


@needs_pg
def test_a_read_leaves_no_transaction_open(pg_url):
    from psycopg.pq import TransactionStatus

    pg = dbmod.connect_postgres(pg_url)
    rows = pg.execute("SELECT slug FROM organisation")
    assert pg._conn.info.transaction_status == TransactionStatus.IDLE
    assert rows.fetchall() == [] and rows.fetchone() is None
    pg.close()


@needs_pg
def test_a_dropped_connection_is_opened_again(pg_url, no_pauses):
    pg = dbmod.connect_postgres(pg_url)
    pg.execute("SELECT 1")
    _drop(pg)
    assert pg.execute("SELECT 2").fetchone()[0] == 2  # a read
    _drop(pg)
    pg.execute(  # a write that starts a transaction
        "INSERT INTO run_log (started_at, source) VALUES (?, ?)", ("t", "a")
    )
    pg.commit()
    assert pg.reconnects == 2
    assert pg.execute("SELECT count(*) FROM run_log").fetchone()[0] == 1
    pg.close()


@needs_pg
def test_a_connection_lost_inside_a_transaction_is_reported(pg_url, no_pauses):
    pg = dbmod.connect_postgres(pg_url)
    pg.execute("INSERT INTO run_log (started_at, source) VALUES (?, ?)", ("t", "lost"))
    _drop(pg)
    with pytest.raises(dbmod.ConnectionLost):
        pg.execute("INSERT INTO run_log (started_at, source) VALUES (?, ?)", ("t", "b"))
    # The connection works again; the uncommitted row is gone, as the error says.
    assert pg.execute("SELECT count(*) FROM run_log").fetchone()[0] == 0

    calls = []

    def unit():
        pg.execute("INSERT INTO run_log (started_at, source) VALUES (?, ?)", ("t", "c"))
        if not calls:
            calls.append(1)
            _drop(pg)
        pg.commit()

    dbmod.retry_lost(pg, unit)
    assert pg.execute("SELECT source FROM run_log").fetchall() == [("c",)]
    pg.close()


@needs_pg
def test_vote_extraction_survives_dropped_connections(store, pg_url, monkeypatch, no_pauses):  # noqa: F811
    tmp_path, _ = store
    pg = dbmod.connect_postgres(pg_url)
    pg.data_dir = tmp_path
    import_sqlite(tmp_path / "vahti.sqlite", pg)
    monkeypatch.setenv("VAHTI_DATABASE_URL", pg_url)
    assert process_main(["--data-dir", str(tmp_path), "all"]) == 0

    class Dropping(RulesBackend):
        """Each LLM call is long enough for the pooler to close the connection."""

        def complete(self, request):
            _drop(pg)
            return super().complete(request)

    stats = extract_votes.run(pg, Dropping())
    assert stats.queued and stats.votes and pg.reconnects >= stats.calls
    # Every reply was kept, and a re-run has nothing left to do.
    assert pg.execute("SELECT count(*) FROM llm_cache").fetchone()[0] == stats.calls
    assert extract_votes.run(pg, RulesBackend()).queued == 0
    pg.close()
