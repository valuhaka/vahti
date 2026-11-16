"""Database commands: ``vahti-db migrate`` and ``vahti-db import``.

``migrate`` applies ``supabase/migrations/`` to the Postgres database in
``VAHTI_DATABASE_URL`` (the local one from ``make db-up``, or a Supabase
project).

``import`` copies a SQLite index (``data/vahti.sqlite``) into that database,
one time, keeping every id so the raw files and links stay valid. The SQLite
file is first brought up to date (the vote tables of the first step 3
version are moved into ``vote``/``ballot``). The target must be empty unless
``--replace`` is given, which empties the Vahti tables first.
"""

from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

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
)


def import_sqlite(source: Path, target: dbmod.PgConnection, *, replace: bool = False) -> dict:
    """Copy every Vahti table from the SQLite file into ``target``."""
    index = Index(source)  # creates missing tables and adds new columns
    extract_votes.ensure_schema(index.db)  # moves extracted_vote rows into vote
    src = index.db
    try:
        have = dbmod.tables(target)
        missing = [t for t in TABLES if t not in have]
        if missing:
            raise SystemExit(f"target lacks tables {missing}; run `make db-migrate` first")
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
    finally:
        index.close()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="vahti-db", description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("migrate", help="apply supabase/migrations to VAHTI_DATABASE_URL")
    p_imp = sub.add_parser("import", help="copy a vahti.sqlite into VAHTI_DATABASE_URL")
    p_imp.add_argument("sqlite", type=Path, help="the SQLite file, e.g. data/vahti.sqlite")
    p_imp.add_argument("--replace", action="store_true", help="empty the target tables first")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")

    url = dbmod.database_url()
    if not url:
        print(
            "Set VAHTI_DATABASE_URL to a postgresql:// URL (`make db-up` prints the local one).",
            file=sys.stderr,
        )
        return 2
    where = dbmod.describe(Path("data"))
    target = dbmod.connect_postgres(url, migrate=False)
    try:
        applied = dbmod.apply_migrations(target)
        if args.cmd == "migrate":
            print(f"{where}: applied {', '.join(applied)}" if applied else f"{where}: up to date")
            return 0
        if not args.sqlite.exists():
            print(f"No SQLite file at {args.sqlite}", file=sys.stderr)
            return 1
        counts = import_sqlite(args.sqlite, target, replace=args.replace)
        print(f"Imported {args.sqlite} into {where}:")
        for table, n in counts.items():
            print(f"  {table:<16} {n:>7}")
        return 0
    finally:
        target.close()


if __name__ == "__main__":
    sys.exit(main())
