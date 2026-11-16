#!/usr/bin/env bash
# Local Postgres for development, used by `make db-up`, `make db-up-native`
# and `make db-down`. Both kinds listen on localhost:54322 with user and
# password `postgres` (the same as `supabase start`), so one URL works:
#
#   postgresql://postgres:postgres@localhost:54322/postgres
#
#   scripts/local-db.sh docker-up     Postgres in Docker (Docker Desktop, Colima, OrbStack ...)
#   scripts/local-db.sh native-up     Postgres binaries on this machine (e.g. Homebrew), no Docker
#   scripts/local-db.sh down          stop whichever is running
#
# Settings (environment): DB_CONTAINER (vahti-db), DB_IMAGE (postgres:17),
# DB_PORT (54322), NATIVE_DIR (data/postgres, the native cluster's files).
set -euo pipefail

DB_CONTAINER=${DB_CONTAINER:-vahti-db}
DB_IMAGE=${DB_IMAGE:-postgres:17}
DB_PORT=${DB_PORT:-54322}
NATIVE_DIR=${NATIVE_DIR:-data/postgres}

say() { printf '%s\n' "$*" >&2; }

# --- Docker ---------------------------------------------------------------------

# Make `docker` reach a daemon. Keeps a working DOCKER_HOST; otherwise tries
# the active docker context, then the usual Colima, OrbStack, Rancher and
# Podman sockets. Make runs recipes in /bin/sh, which does not read
# ~/.zshrc, so DOCKER_HOST set only there would otherwise be missed.
find_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    say "docker is not installed. Install Docker (e.g. 'brew install colima docker'),"
    say "or run 'make db-up-native' to use Postgres without Docker."
    return 1
  fi
  if docker info >/dev/null 2>&1; then
    return 0
  fi
  local tried=() sock ctx_host
  if [ -n "${DOCKER_HOST:-}" ]; then
    tried+=("DOCKER_HOST=$DOCKER_HOST")
  fi
  ctx_host=$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null || true)
  local candidates=()
  [ -n "$ctx_host" ] && candidates+=("$ctx_host")
  for sock in \
    "$HOME/.colima/default/docker.sock" \
    "$HOME/.colima/docker.sock" \
    "$HOME/.orbstack/run/docker.sock" \
    "$HOME/.rd/docker.sock" \
    "$HOME/.docker/run/docker.sock" \
    /var/run/docker.sock; do
    [ -S "$sock" ] && candidates+=("unix://$sock")
  done
  local host
  # ${a[@]+"${a[@]}"}: macOS bash 3.2 with set -u rejects an empty "${a[@]}".
  for host in ${candidates[@]+"${candidates[@]}"}; do
    if DOCKER_HOST="$host" docker info >/dev/null 2>&1; then
      export DOCKER_HOST="$host"
      say "Using Docker at $DOCKER_HOST"
      return 0
    fi
    tried+=("$host")
  done
  if [ "${#tried[@]}" -gt 0 ]; then
    say "Cannot reach a Docker daemon (tried: ${tried[*]})."
  else
    say "Cannot reach a Docker daemon (no DOCKER_HOST, docker context or known socket)."
  fi
  if command -v colima >/dev/null 2>&1; then
    if colima status >/dev/null 2>&1; then
      say "Colima is running, but its socket did not answer. Try 'colima restart'."
    else
      say "Colima is not running: start it with 'colima start', then run 'make db-up' again."
    fi
  else
    say "Start Docker (Docker Desktop, 'colima start', ...) and run 'make db-up' again."
  fi
  say "Or skip Docker: 'make db-up-native' runs Postgres from Homebrew on the same port."
  return 1
}

docker_up() {
  find_docker
  if ! docker start "$DB_CONTAINER" >/dev/null 2>&1; then
    docker run -d --name "$DB_CONTAINER" -p "$DB_PORT:5432" \
      -e POSTGRES_PASSWORD=postgres \
      -v "$DB_CONTAINER:/var/lib/postgresql/data" \
      "$DB_IMAGE" >/dev/null
  fi
  local i
  for i in $(seq 60); do
    if docker exec "$DB_CONTAINER" pg_isready -U postgres -q 2>/dev/null; then
      return 0
    fi
    sleep 1
  done
  say "Postgres in container $DB_CONTAINER did not become ready; see 'docker logs $DB_CONTAINER'."
  return 1
}

# --- Native (no Docker) -----------------------------------------------------------

# pg_ctl from PATH, else from a Homebrew postgresql@17/16/15 (keg-only, so
# not on PATH by default).
find_pg_bin() {
  if command -v pg_ctl >/dev/null 2>&1; then
    dirname "$(command -v pg_ctl)"
    return 0
  fi
  local v prefix
  if command -v brew >/dev/null 2>&1; then
    for v in 17 16 15; do
      prefix=$(brew --prefix "postgresql@$v" 2>/dev/null || true)
      if [ -n "$prefix" ] && [ -x "$prefix/bin/pg_ctl" ]; then
        echo "$prefix/bin"
        return 0
      fi
    done
  fi
  for v in 17 16 15; do
    if [ -x "/usr/lib/postgresql/$v/bin/pg_ctl" ]; then
      echo "/usr/lib/postgresql/$v/bin"
      return 0
    fi
  done
  say "No Postgres binaries found. Install them with 'brew install postgresql@17'"
  say "(nothing else is needed; this does not start Homebrew's own server)."
  return 1
}

native_up() {
  local bin
  bin=$(find_pg_bin)
  if [ ! -f "$NATIVE_DIR/PG_VERSION" ]; then
    mkdir -p "$NATIVE_DIR"
    local pw
    pw=$(mktemp)
    printf 'postgres\n' >"$pw"
    "$bin/initdb" -D "$NATIVE_DIR" -U postgres --pwfile="$pw" --auth=scram-sha-256 \
      -E UTF8 --locale=C >/dev/null
    rm -f "$pw"
  fi
  if "$bin/pg_ctl" -D "$NATIVE_DIR" status >/dev/null 2>&1; then
    return 0
  fi
  "$bin/pg_ctl" -D "$NATIVE_DIR" -l "$NATIVE_DIR/server.log" -w \
    -o "-p $DB_PORT -c listen_addresses=localhost -k /tmp" start >/dev/null
}

# --- Stop -------------------------------------------------------------------------

down() {
  local stopped=0 bin
  if [ -f "$NATIVE_DIR/PG_VERSION" ] && bin=$(find_pg_bin 2>/dev/null) \
    && "$bin/pg_ctl" -D "$NATIVE_DIR" status >/dev/null 2>&1; then
    "$bin/pg_ctl" -D "$NATIVE_DIR" stop -m fast >/dev/null
    say "Stopped the native Postgres (data kept in $NATIVE_DIR)."
    stopped=1
  fi
  if command -v docker >/dev/null 2>&1 && find_docker 2>/dev/null \
    && docker stop "$DB_CONTAINER" >/dev/null 2>&1; then
    say "Stopped container $DB_CONTAINER (data kept in Docker volume $DB_CONTAINER)."
    stopped=1
  fi
  [ "$stopped" = 1 ] || say "No local Postgres was running."
}

case "${1:-}" in
  docker-up) docker_up ;;
  native-up) native_up ;;
  down) down ;;
  *)
    say "usage: $0 docker-up | native-up | down"
    exit 2
    ;;
esac
