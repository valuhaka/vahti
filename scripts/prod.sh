#!/usr/bin/env bash
# Run one make command against production (Supabase): `make prod db push`.
#
# VAHTI_DATABASE_URL and any other production settings come from a
# git-ignored file, .env.supabase by default (VAHTI_PROD_ENV to change it),
# and are set only for that one command; your shell and .env stay as they
# are. KEY=value lines, as in .env. A value may be a 1Password reference
# (op://vault/item/field): the command then runs under `op run`, which
# resolves it and masks it in the output.
#
# Usage (from the Makefile): prod.sh <make> [make args...] <goal words...>
# The connection string is never printed; only its host is.
set -euo pipefail

PROD_ENV=${VAHTI_PROD_ENV:-.env.supabase}

die() { echo "make prod: $*" >&2; exit 1; }

# Second stage: the variables are in the environment (from the file or from
# `op run`). Check them, say where this goes, and run make.
if [ "${_VAHTI_PROD_STAGE:-}" = run ]; then
  unset _VAHTI_PROD_STAGE
  url=${VAHTI_DATABASE_URL:-}
  [ -n "$url" ] || die "$PROD_ENV does not set VAHTI_DATABASE_URL."
  case $url in
    postgres://* | postgresql://*) ;;
    *) die "VAHTI_DATABASE_URL in $PROD_ENV is not a postgresql:// URL." ;;
  esac
  host=${url#*://}
  host=${host##*@}
  host=${host%%/*}
  case $host in
    localhost* | 127.* | "[::1]"*)
      die "VAHTI_DATABASE_URL in $PROD_ENV points at this machine ($host), not Supabase." ;;
  esac
  echo "== Production database: $host" >&2
  exec "$@"
fi

if [ ! -f "$PROD_ENV" ]; then
  cat >&2 <<EOF
make prod: $PROD_ENV not found, so nothing was run.
Copy .env.supabase.example to $PROD_ENV and put the Supabase session pooler
string in it (or a 1Password op:// reference to it). It is git-ignored.
EOF
  exit 1
fi

if git ls-files --error-unmatch "$PROD_ENV" >/dev/null 2>&1; then
  die "$PROD_ENV is tracked by git; remove it from the repository (git rm --cached) and rotate the password."
fi

export _VAHTI_PROD_STAGE=run

# A file with op:// references needs the 1Password CLI.
if grep -Eq '^[[:space:]]*(export[[:space:]]+)?[A-Za-z_][A-Za-z0-9_]*[[:space:]]*=[[:space:]]*["'\'']?op://' "$PROD_ENV"; then
  command -v op >/dev/null \
    || die "$PROD_ENV uses op:// references; install the 1Password CLI (brew install 1password-cli)."
  exec op run --env-file="$PROD_ENV" -- bash "$0" "$@"
fi

# Plain values: read KEY=value lines literally (no shell expansion, so a
# password with $ or quotes is kept as is) and export them for this command.
while IFS= read -r line || [ -n "$line" ]; do
  line=${line#"${line%%[![:space:]]*}"}
  case $line in '' | '#'*) continue ;; esac
  line=${line#export }
  key=${line%%=*}
  key=${key%"${key##*[![:space:]]}"}
  [[ $key =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || die "$PROD_ENV: cannot read a line for '${key:0:20}' (KEY=value expected)."
  [ "$key" != "$line" ] || die "$PROD_ENV: '$key' has no '='."
  value=${line#*=}
  value=${value#"${value%%[![:space:]]*}"}
  value=${value%"${value##*[![:space:]]}"}
  case $value in
    \"*\") value=${value:1:${#value}-2} ;;
    \'*\') value=${value:1:${#value}-2} ;;
  esac
  export "$key=$value"
done <"$PROD_ENV"

exec bash "$0" "$@"
