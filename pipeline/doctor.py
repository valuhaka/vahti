"""``make doctor``: check that this machine can run ``make pipeline``.

Each line is one check: ``ok``, ``warn`` (works, or only an optional part is
missing) or ``FAIL`` (the pipeline would stop there). Exits 1 if anything
failed. Nothing is changed and nothing is sent anywhere except a connection
to ``VAHTI_DATABASE_URL`` (``SELECT 1`` and the list of applied migrations).

    python -m pipeline.doctor [--data-dir data] [--backend codex] [--skip-votes]
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

from . import db as dbmod

OK, WARN, FAIL = "ok", "warn", "FAIL"
COLOR = {OK: "\033[32m", WARN: "\033[33m", FAIL: "\033[31m"}
LOCAL_PORT = 54322
COLIMA_SOCKETS = ("~/.colima/default/docker.sock", "~/.colima/docker.sock")


@dataclass
class Result:
    status: str
    name: str
    detail: str
    hint: str = ""


def _run(cmd: list[str], env: dict[str, str] | None = None, timeout: float = 15):
    """(exit code, combined output); 127 when the program is missing or hangs."""
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, env=env)
    except (OSError, subprocess.TimeoutExpired) as e:
        return 127, str(e)
    return proc.returncode, (proc.stdout + proc.stderr).strip()


def redact(url: str) -> str:
    """``user@host:port/db`` without the password, for printing."""
    parts = urlsplit(url)
    user = f"{parts.username}@" if parts.username else ""
    port = f":{parts.port}" if parts.port else ""
    return f"{user}{parts.hostname or '?'}{port}{parts.path or ''}"


def is_local(url: str) -> bool:
    host = (urlsplit(url).hostname or "").lower()
    return host in ("localhost", "127.0.0.1", "::1")


# --- checks ---------------------------------------------------------------------------


def check_python() -> Result:
    v = sys.version_info
    try:
        import psycopg  # noqa: F401
    except ImportError:
        return Result(FAIL, "python", "dependencies missing", "make init (or make setup)")
    return Result(OK, "python", f"{v.major}.{v.minor}.{v.micro} with dependencies from uv.lock")


def check_contact() -> Result:
    contact = os.environ.get("VAHTI_CONTACT", "").strip()
    if contact:
        return Result(OK, "contact", f"VAHTI_CONTACT={contact}")
    return Result(
        FAIL,
        "contact",
        "VAHTI_CONTACT is not set (collecting sends it in the User-Agent)",
        "add VAHTI_CONTACT=you@example.org to .env, or export it",
    )


def check_database(data_dir: Path) -> Result:
    raw = os.environ.get(dbmod.ENV, "").strip()
    if not raw:
        sqlite = data_dir / "vahti.sqlite"
        state = "exists" if sqlite.exists() else "not created yet"
        return Result(
            WARN,
            "database",
            f"{dbmod.ENV} not set: data goes to {sqlite} ({state}), not to Supabase",
            "make init sets up a local Postgres; for Supabase see docs/deploy.md",
        )
    if not dbmod.is_postgres_url(raw):
        return Result(
            FAIL,
            "database",
            f"{dbmod.ENV} is not a postgresql:// URL, so it is ignored and SQLite is used",
            "use the URI form, e.g. postgresql://postgres:postgres@localhost:54322/postgres",
        )
    where = redact(raw)
    kind = "local Postgres" if is_local(raw) else "Supabase" if "supabase" in raw else "Postgres"
    try:
        import psycopg

        with psycopg.connect(raw, connect_timeout=5, prepare_threshold=None) as conn:
            conn.execute("SELECT 1")
            try:
                done = {r[0] for r in conn.execute(
                    "SELECT version FROM supabase_migrations.schema_migrations"
                )}  # fmt: skip
            except psycopg.Error:
                done = set()
    except Exception as e:  # any failure means "not reachable"
        first = str(e).strip().splitlines()[0] if str(e).strip() else type(e).__name__
        if is_local(raw) and urlsplit(raw).port == LOCAL_PORT:
            hint = "start it with: make db up (or: make db up native)"
        else:
            hint = "check the connection string and password (docs/deploy.md)"
        return Result(FAIL, "database", f"{kind} {where} not reachable: {first}", hint)
    files = dbmod.migration_files()
    pending = [p.name for p in files if p.name.partition("_")[0] not in done]
    if pending:
        return Result(
            WARN,
            "database",
            f"{kind} {where} reachable; {len(pending)} of {len(files)} migrations not applied",
            "make db migrate (the pipeline also applies them when it connects)",
        )
    return Result(OK, "database", f"{kind} {where} reachable, migrations up to date")


def _colima_sockets() -> list[Path]:
    return [p for s in COLIMA_SOCKETS if (p := Path(s).expanduser()).is_socket()]


def check_docker(needed: bool) -> Result:
    """Docker is only needed for the local Postgres (``make db up``)."""
    bad = FAIL if needed else WARN
    why = "" if needed else " (only needed for make db up)"
    if not shutil.which("docker"):
        return Result(
            bad,
            "docker",
            f"docker is not installed{why}",
            "brew install colima docker && colima start, or make db up native (no Docker)",
        )
    host = os.environ.get("DOCKER_HOST", "")
    code, _ = _run(["docker", "info"])
    if code == 0:
        how = f"DOCKER_HOST={host}" if host else "the active docker context"
        code, out = _run(["docker", "inspect", "-f", "{{.State.Status}}", "vahti-db"])
        db = f"; container vahti-db is {out}" if code == 0 else ""
        return Result(OK, "docker", f"daemon reachable through {how}{db}")
    for sock in _colima_sockets():
        url = f"unix://{sock}"
        if host == url:
            continue
        env = dict(os.environ, DOCKER_HOST=url)
        if _run(["docker", "info"], env=env)[0] == 0:
            now = f"DOCKER_HOST={host}" if host else "no DOCKER_HOST"
            return Result(
                WARN,
                "docker",
                f"Colima runs, but plain `docker` cannot find it ({now}); make db up still does",
                f"add to ~/.zshrc: export DOCKER_HOST={url}",
            )
    colima = shutil.which("colima")
    if colima:
        running = _run(["colima", "status"])[0] == 0
        if running:
            hint = "Colima runs but its socket does not answer: colima restart"
        else:
            hint = "colima start"
    else:
        hint = "start Docker Desktop / OrbStack, or make db up native (no Docker)"
    detail = f"no Docker daemon reachable{why}" + (f"; DOCKER_HOST={host}" if host else "")
    return Result(bad, "docker", detail, hint)


def check_backend(name: str) -> Result:
    if name == "rules":
        return Result(OK, "votes", "BACKEND=rules: no model needed")
    from .llm_backends import make_backend

    problems = make_backend(name).check()
    if not problems:
        return Result(OK, "votes", f"{name} installed and logged in")
    return Result(
        FAIL,
        "votes",
        f"{name}: " + " ".join(problems),
        "fix it, or run the pipeline without step 3: make pipeline SKIP_VOTES=1",
    )


def check_site(root: Path) -> Result:
    if not shutil.which("npm"):
        return Result(WARN, "site", "npm is not installed (only needed for make site ...)",
                      "brew install node")  # fmt: skip
    if not (root / "site" / "node_modules").is_dir():
        return Result(WARN, "site", "site dependencies not installed", "make site setup")
    return Result(OK, "site", "npm and site/node_modules present")


def check_optional() -> Result:
    tools = {"tesseract": "make process ocr", "gh": "make site publish", "psql": "make db psql"}
    missing = [f"{t} ({use})" for t, use in tools.items() if not shutil.which(t)]
    if missing:
        return Result(WARN, "optional", "not installed: " + ", ".join(missing))
    return Result(OK, "optional", "tesseract, gh and psql installed")


# --- main -----------------------------------------------------------------------------


def run(data_dir: Path, backend: str, skip_votes: bool) -> list[Result]:
    url = dbmod.database_url()
    docker_needed = bool(url) and is_local(url) and urlsplit(url).port == LOCAL_PORT
    results = [check_python(), check_contact(), check_database(data_dir)]
    results.append(check_docker(needed=False))
    if not skip_votes:
        results.append(check_backend(backend))
    results += [check_site(Path.cwd()), check_optional()]
    # Docker matters only when the local database is down.
    db = results[2]
    if docker_needed and db.status == FAIL and results[3].status != OK:
        results[3].status = FAIL
    return results


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--data-dir", type=Path, default=Path("data"))
    p.add_argument("--backend", default="codex")
    p.add_argument("--skip-votes", action="store_true", help="do not check the step 3 backend")
    args = p.parse_args(argv)

    color = sys.stdout.isatty() and not os.environ.get("NO_COLOR")
    results = run(args.data_dir, args.backend, args.skip_votes)
    for r in results:
        mark = f"{COLOR[r.status]}{r.status:<4}\033[0m" if color else f"{r.status:<4}"
        print(f"  {mark}  {r.name:<9} {r.detail}")
        if r.hint and r.status != OK:
            print(f"  {'':<4}  {'':<9} -> {r.hint}")
    failed = [r.name for r in results if r.status == FAIL]
    print()
    if failed:
        print(f"Not ready: fix {', '.join(failed)} above, then run make doctor again.")
        return 1
    print("Ready for make pipeline.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
