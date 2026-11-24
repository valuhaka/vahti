"""Database commands: ``vahti-db migrate``, ``import``, ``site-role`` and ``size``.

``migrate`` applies ``supabase/migrations/`` to the Postgres database in
``VAHTI_DATABASE_URL`` (the local one from ``make db up``, or a Supabase
project).

``import`` copies a SQLite index (``data/vahti.sqlite``), or another
Postgres given by URL (the local one, to push it to Supabase), into that database,
one time, keeping every id so the raw files and links stay valid. The SQLite
file is first brought up to date (the vote tables of the first step 3
version are moved into ``vote``/``ballot``). The target must be empty unless
``--replace`` is given, which empties the Vahti tables first.

``site-role`` creates (or resets the password of) a login role that is a
member of ``vahti_reader``, the read-only role from the migrations, and
prints the connection string the site build should use. The password comes
from ``VAHTI_SITE_DB_PASSWORD`` or is generated, and is only ever printed.

``size`` prints how the database's storage is split: each table's share of
the total, with its long-text (TOAST) and index parts, and the extracted
text by document kind. It only reads, and applies no migrations.
"""

from __future__ import annotations

import argparse
import logging
import os
import re
import secrets
import sys
from pathlib import Path
from urllib.parse import quote, urlsplit, urlunsplit

from . import db as dbmod
from . import extract_votes
from .raw_store import Index

# Parents before children, so foreign keys hold while copying.
TABLES = (
    "organisation",
    "body",
    "meeting",
    "document",
    "document_text",
    "extraction",
    "agenda_item",
    "vote",
    "ballot",
    "run_log",
    "llm_cache",
    "vote_extraction",
    "party",
    "person",
    "person_name",
    "person_identifier",
    "party_membership",
    "membership",
    "person_link",
)
# Tables with an identity id whose sequence must move past the copied ids.
IDENTITY = (
    "organisation",
    "body",
    "meeting",
    "document",
    "agenda_item",
    "vote",
    "ballot",
    "run_log",
    "party",
    "person",
    "party_membership",
    "membership",
    "person_link",
)


def import_sqlite(source: Path, target: dbmod.PgConnection, *, replace: bool = False) -> dict:
    """Copy every Vahti table from the SQLite file into ``target``."""
    index = Index(source)  # creates missing tables and adds new columns
    extract_votes.ensure_schema(index.db)  # moves extracted_vote rows into vote
    try:
        return copy_tables(index.db, target, replace=replace)
    finally:
        index.close()


def import_postgres(source_url: str, target: dbmod.PgConnection, *, replace: bool = False) -> dict:
    """Copy every Vahti table from another Postgres (e.g. the local one from
    ``make db up``) into ``target`` (e.g. the Supabase project)."""
    src = dbmod.connect_postgres(source_url)  # brings its schema up to date first
    try:
        return copy_tables(src, target, replace=replace)
    finally:
        src.close()


def copy_tables(src: dbmod.Connection, target: dbmod.PgConnection, *, replace: bool) -> dict:
    """Copy the Vahti tables, keeping ids; the target must be empty unless ``replace``."""
    try:
        have = dbmod.tables(target)
        missing = [t for t in TABLES if t not in have]
        if missing:
            raise SystemExit(f"target lacks tables {missing}; run `make db migrate` first")
        if replace:
            target.execute(f"TRUNCATE {', '.join(TABLES)} RESTART IDENTITY CASCADE")
        else:
            busy = [t for t in TABLES if target.execute(f"SELECT 1 FROM {t} LIMIT 1").fetchone()]
            if busy:
                raise SystemExit(
                    f"target already has rows in {', '.join(busy)}; pass --replace to overwrite"
                )
        counts = {}
        for table in TABLES:
            cols = sorted(dbmod.columns(src, table) & dbmod.columns(target, table))
            col_list = ", ".join(cols)
            rows = src.execute(f"SELECT {col_list} FROM {table}")
            counts[table] = target.copy_rows(table, cols, (tuple(r) for r in rows))
        for table in IDENTITY:
            target.execute(
                f"SELECT setval(pg_get_serial_sequence('{table}', 'id'),"
                f" coalesce((SELECT max(id) FROM {table}), 0) + 1, false)"
            )
        target.commit()
        return counts
    except BaseException:
        target.rollback()
        raise


def site_url(admin_url: str, role: str, password: str) -> str:
    """``admin_url`` with ``role`` and ``password`` as the user. Supabase's
    pooler names the project after a dot (``postgres.<ref>``); that is kept."""
    parts = urlsplit(admin_url)
    user = parts.username or "postgres"
    project = user.split(".", 1)[1] if "." in user else None
    host = parts.hostname or "localhost"
    if ":" in host:
        host = f"[{host}]"
    netloc = f"{role}{'.' + project if project else ''}:{quote(password, safe='')}@{host}"
    if parts.port:
        netloc += f":{parts.port}"
    return urlunsplit((parts.scheme, netloc, parts.path, parts.query, parts.fragment))


def is_local(url: str) -> bool:
    """Whether a Postgres URL points at this machine (e.g. the one from `make db up`)."""
    host = (urlsplit(url).hostname or "localhost").lower()
    return host in ("localhost", "::1", "0.0.0.0") or host.startswith("127.")


def create_site_role(target: dbmod.PgConnection, role: str, password: str) -> bool:
    """Create ``role`` as a login member of ``vahti_reader``, or reset its
    password. Returns True when the role was new."""
    if not re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", role):
        raise SystemExit(f"role name {role!r}: use lower-case letters, digits and _")
    exists = target.execute("SELECT 1 FROM pg_roles WHERE rolname = ?", (role,)).fetchone()
    verb = "ALTER ROLE %I LOGIN PASSWORD %L" if exists else "CREATE ROLE %I LOGIN PASSWORD %L"
    # The templates go in as parameters: the driver would read their % signs.
    ddl, grant = target.execute(
        "SELECT format(?::text, ?::text, ?::text), format(?::text, ?::text)",
        (verb, role, password, "GRANT vahti_reader TO %I", role),
    ).fetchone()
    target.commit()
    # Formatted by the server (%I, %L), sent without placeholder conversion.
    target.executescript(f"{ddl}; {grant};")
    return not exists


# Every table in the schema: rows (planner estimate), long text kept out of
# line (TOAST), the table itself, its indexes, and its share of the total.
SIZE_BY_TABLE = """
SELECT c.relname,
       c.reltuples::bigint,
       pg_table_size(c.oid) - pg_relation_size(c.oid),
       pg_relation_size(c.oid),
       pg_indexes_size(c.oid),
       pg_total_relation_size(c.oid)
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = current_schema() AND c.relkind = 'r'
 ORDER BY pg_total_relation_size(c.oid) DESC
"""

# Extracted text (document_text) by the kind of document it came from, as
# stored on disk (after compression), and item text (agenda_item) by source.
SIZE_BY_KIND = """
SELECT 'document_text', d.kind, count(*), sum(pg_column_size(t.text))
  FROM document_text t JOIN document d ON d.id = t.document_id
 GROUP BY d.kind
UNION ALL
SELECT 'agenda_item', source, count(*), sum(pg_column_size(text))
  FROM agenda_item
 GROUP BY source
 ORDER BY 1, 4 DESC
"""


def _mb(n: int | float | None) -> str:
    return f"{(n or 0) / 1024 / 1024:,.1f}"


def size_report(db: dbmod.PgConnection) -> str:
    """The storage split as plain-text tables (see ``vahti-db size``)."""
    tables = db.execute(SIZE_BY_TABLE).fetchall()
    total = sum(r[5] for r in tables) or 1
    lines = [
        f"Tables: {_mb(total)} MB in all (database on disk:"
        f" {_mb(db.execute('SELECT pg_database_size(current_database())').fetchone()[0])} MB)",
        "",
        f"{'table':<18} {'rows':>9} {'text MB':>8} {'table MB':>9} {'index MB':>9}"
        f" {'total MB':>9} {'share':>6}",
    ]
    for name, rows, toast, heap, idx, tot in tables:
        lines.append(
            f"{name:<18} {max(rows, 0):>9,} {_mb(toast):>8} {_mb(heap):>9} {_mb(idx):>9}"
            f" {_mb(tot):>9} {100 * tot / total:>5.1f}%"
        )
    lines += [
        "",
        "text MB is long text kept out of line (TOAST); short text is in table MB.",
        "",
        "Stored text by kind (compressed size on disk):",
        "",
        f"{'table':<14} {'kind':<14} {'rows':>9} {'MB':>8}",
    ]
    names = {r[0] for r in tables}
    if {"document_text", "document", "agenda_item"} <= names:
        for table, kind, rows, size in db.execute(SIZE_BY_KIND).fetchall():
            lines.append(f"{table:<14} {kind or '-':<14} {rows:>9,} {_mb(size):>8}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="vahti-db", description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("migrate", help="apply supabase/migrations to VAHTI_DATABASE_URL")
    sub.add_parser("size", help="show how storage is split across tables and text kinds")
    p_imp = sub.add_parser(
        "import", help="copy a vahti.sqlite, or another Postgres, into VAHTI_DATABASE_URL"
    )
    p_imp.add_argument(
        "source", help="the SQLite file (data/vahti.sqlite) or a postgresql:// URL to copy from"
    )
    p_imp.add_argument("--replace", action="store_true", help="empty the target tables first")
    p_role = sub.add_parser("site-role", help="create the site's read-only login role")
    p_role.add_argument("--name", default="vahti_site", help="role name (default vahti_site)")
    p_role.add_argument(
        "--allow-local", action="store_true", help="also create it on a local database"
    )
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")

    url = dbmod.database_url()
    if not url:
        print(
            "Set VAHTI_DATABASE_URL to a postgresql:// URL (`make db up` prints the local one).",
            file=sys.stderr,
        )
        return 2
    if args.cmd == "site-role" and is_local(url) and not args.allow_local:
        print(
            f"VAHTI_DATABASE_URL points at this machine ({dbmod.describe(Path('data'))}),\n"
            "so the string would not work for the deploy. Point it at Supabase for this\n"
            "command (the Session pooler string from Connect), e.g.\n"
            "  VAHTI_DATABASE_URL='postgresql://postgres.<ref>:<password>@"
            "aws-0-eu-north-1.pooler.supabase.com:5432/postgres' make db site role\n"
            "A variable set in your shell wins over .env; check with `echo $VAHTI_DATABASE_URL`.\n"
            "Pass ARGS=--allow-local to create the role locally anyway.",
            file=sys.stderr,
        )
        return 2
    where = dbmod.describe(Path("data"))
    target = dbmod.connect_postgres(url, migrate=False)
    try:
        if args.cmd == "size":
            print(f"{where}\n\n{size_report(target)}")
            return 0
        applied = dbmod.apply_migrations(target)
        if args.cmd == "migrate":
            print(f"{where}: applied {', '.join(applied)}" if applied else f"{where}: up to date")
            return 0
        if args.cmd == "site-role":
            password = os.environ.get("VAHTI_SITE_DB_PASSWORD") or secrets.token_urlsafe(24)
            new = create_site_role(target, args.name, password)
            print(
                f"{'Created' if new else 'Updated the password of'} role {args.name}"
                " (read-only, member of vahti_reader)."
            )
            print(
                "Site build connection string; store it as the GitHub secret"
                " VAHTI_SITE_DATABASE_URL:"
            )
            print(f"  {site_url(url, args.name, password)}")
            return 0
        if dbmod.is_postgres_url(args.source):
            if args.source.strip() == url.strip():
                print("The source and VAHTI_DATABASE_URL are the same database.", file=sys.stderr)
                return 2
            label = re.sub(r"://([^:/@]+):[^@]*@", r"://\1:***@", args.source)
            counts = import_postgres(args.source, target, replace=args.replace)
        else:
            label = args.source
            if not Path(args.source).exists():
                print(f"No SQLite file at {args.source}", file=sys.stderr)
                return 1
            counts = import_sqlite(Path(args.source), target, replace=args.replace)
        print(f"Imported {label} into {where}:")
        for table, n in counts.items():
            print(f"  {table:<16} {n:>7}")
        return 0
    finally:
        target.close()


if __name__ == "__main__":
    sys.exit(main())
