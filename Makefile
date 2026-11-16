# Vahti developer commands. Run `make` or `make help` for the list.
# Python is managed with uv; every target goes through `uv run`.
# Build step 2 targets (process, extract, split, filter, candidates) work on
# DATA_DIR only and need no network.
# Build step 3 targets (extract-votes, votes) send vote-candidate items to an
# agent CLI; BACKEND=codex by default, BACKEND=rules needs no model.
# The site (site/) is TypeScript managed with npm; its targets start with site-.
#
# Database: Postgres (Supabase) when VAHTI_DATABASE_URL is a postgresql:// URL,
# else DATA_DIR/vahti.sqlite. Every pipeline target and the site follow it.
# `make db-up` starts a local Postgres and prints the URL to export.

SOURCE   ?= pirha-aluevaltuusto
DATA_DIR ?= data
ARGS     ?=
# ARG= (a common typo) and LIMIT=N are folded into ARGS.
override ARGS += $(ARG) $(if $(LIMIT),--limit $(LIMIT))
BACKEND  ?= codex
MODEL    ?=

UV := uv
BACKFILL := $(UV) run vahti-backfill --data-dir $(DATA_DIR)
PROCESS  := $(UV) run vahti-process --data-dir $(DATA_DIR)
VOTES    := $(UV) run vahti-votes --data-dir $(DATA_DIR)
VOTE_BACKEND = --backend $(BACKEND) $(if $(MODEL),--model $(MODEL))
DBCLI    := $(UV) run vahti-db
# Cloudflare's CLI, pinned and run through npx so it is not a site dependency.
WRANGLER ?= npx --yes wrangler@4.163.0

# Local Postgres for development: the same port and credentials as
# `supabase start`, so either one works with LOCAL_DB_URL.
DB_CONTAINER ?= vahti-db
DB_IMAGE     ?= postgres:17
LOCAL_DB_URL := postgresql://postgres:postgres@localhost:54322/postgres
LOCAL_DB = DB_CONTAINER=$(DB_CONTAINER) DB_IMAGE=$(DB_IMAGE) \
  NATIVE_DIR=$(DATA_DIR)/postgres bash scripts/local-db.sh

.DEFAULT_GOAL := help
.PHONY: help setup test lint format check backfill backfill-one backfill-all \
        backfill-sources backfill-counties luvn luvn-one eduskunta eduskunta-one \
        sources smoke-counties smoke-all smoke status clean clean-data _contact \
        process extract extract-ocr split filter candidates \
        extract-votes extract-votes-dry votes votes-review votes-check explain-item \
        site-setup site-dev site-build site-preview site-check site-deploy site-publish \
        db-up db-up-native db-down _db-ready db-migrate db-import db-import-replace db-psql db-site-role

# The site reads DATA_DIR/vahti.sqlite unless VAHTI_DATABASE_URL is already set
# (for example to a Postgres URL).
SITE_DB = VAHTI_DATABASE_URL="$${VAHTI_DATABASE_URL:-$(abspath $(DATA_DIR))/vahti.sqlite}"

help: ## List targets
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | \
	  awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'
	@echo
	@echo "  Variables: SOURCE=$(SOURCE) DATA_DIR=$(DATA_DIR) ARGS=\"$(ARGS)\""
	@echo "  The backfill needs VAHTI_CONTACT=you@example.org in the environment."

setup: ## Install Python and dependencies from uv.lock
	$(UV) sync

test: ## Run the offline test suite
	$(UV) run pytest -q

lint: ## Check style and common bugs (ruff)
	$(UV) run ruff check .
	$(UV) run ruff format --check .

format: ## Fix formatting and auto-fixable lint findings
	$(UV) run ruff format .
	$(UV) run ruff check --fix .

check: lint test ## Lint and test, as CI does

backfill: _contact ## Collect SOURCE (current term); pass extra flags via ARGS
	$(BACKFILL) $(ARGS) $(SOURCE)

backfill-one: _contact ## Collect a single meeting of SOURCE, as a smoke test
	$(BACKFILL) --limit 1 $(ARGS) $(SOURCE)

backfill-all: _contact ## Collect every meeting SOURCE lists, all years
	$(BACKFILL) --all-years $(ARGS) $(SOURCE)

backfill-sources: _contact ## Collect every configured source (all regions)
	$(BACKFILL) $(ARGS)

backfill-counties: _contact ## Collect every wellbeing-county council that has an adapter
	$(BACKFILL) --kind county $(ARGS)

luvn: _contact ## Collect the LUVN county council (Länsi-Uusimaa, Dynasty)
	$(BACKFILL) $(ARGS) luvn-aluevaltuusto

luvn-one: _contact ## Collect a single LUVN meeting, as a smoke test
	$(BACKFILL) --limit 1 $(ARGS) luvn-aluevaltuusto

eduskunta: _contact ## Import Eduskunta plenary votes from the open data API
	$(BACKFILL) $(ARGS) eduskunta-taysistunto

eduskunta-one: _contact ## Import a single Eduskunta vote, as a smoke test
	$(BACKFILL) --limit 1 $(ARGS) eduskunta-taysistunto

sources: ## List configured sources
	@$(UV) run python -c "from pipeline.backfill import load_sources; \
	  [print(f'{k:<28} {s.platform:<10} {s.org_name_fi} / {s.body_name_fi}' + ('' if s.enabled else '  (not collected yet)')) for k, s in load_sources().items()]"

smoke-counties: _contact ## Live check: newest meeting of every county council; table of which fail
	$(UV) run vahti-smoke --kind county $(ARGS)

smoke-all: _contact ## Live check of every configured document source
	$(UV) run vahti-smoke --kind all $(ARGS)

smoke: _contact ## Live check of one source: make smoke SOURCE=varha-aluevaltuusto
	$(UV) run vahti-smoke $(ARGS) $(SOURCE)

status: ## Summarise what is in the database (VAHTI_DATABASE_URL or DATA_DIR/vahti.sqlite)
	@$(UV) run python -m pipeline.status $(DATA_DIR)/vahti.sqlite

process: ## Step 2: extract text, split into § items, flag votes (offline)
	$(PROCESS) all $(ARGS)

extract: ## Text from queued documents only; ARGS="--redo error" to retry
	$(PROCESS) extract $(ARGS)

extract-ocr: ## Retry scanned PDFs with local Tesseract (needs tesseract + fin/swe)
	$(PROCESS) extract --ocr --redo needs_ocr $(ARGS)

split: ## Rebuild agenda items (§) from extracted text
	$(PROCESS) split

filter: ## Re-run the vote keyword filter over all agenda items
	$(PROCESS) filter

candidates: ## List agenda items that may contain a vote, newest first
	@$(PROCESS) candidates $(ARGS)

extract-votes: ## Step 3: votes from candidate items via BACKEND (codex); ARGS="--limit 5"
	$(VOTES) extract $(VOTE_BACKEND) $(ARGS)

extract-votes-dry: ## Step 3 dry run: how many calls extract-votes would make, nothing sent
	$(VOTES) extract --dry-run $(VOTE_BACKEND) $(ARGS)

votes: ## List extracted votes, newest first
	@$(VOTES) list $(ARGS)

votes-review: ## List extracted votes that failed a validation check
	@$(VOTES) list --status needs_review $(ARGS)

explain-item: ## Show what is stored for one item: ITEM="<page URL or content id>"
	@$(VOTES) explain "$(ITEM)"

votes-check: ## Check that BACKEND is installed and logged in (Codex: with ChatGPT)
	$(VOTES) check $(VOTE_BACKEND)

db-up: ## Start a local Postgres in Docker (Desktop, Colima, ...) on :54322 and migrate
	@$(LOCAL_DB) docker-up
	@$(MAKE) --no-print-directory _db-ready

db-up-native: ## Same without Docker: Postgres from Homebrew (brew install postgresql@17)
	@$(LOCAL_DB) native-up
	@$(MAKE) --no-print-directory _db-ready

db-down: ## Stop the local Postgres (Docker or native; the data is kept)
	@$(LOCAL_DB) down

_db-ready:
	@VAHTI_DATABASE_URL=$(LOCAL_DB_URL) $(DBCLI) migrate
	@echo "Local Postgres is up. Use it with:"
	@echo "  export VAHTI_DATABASE_URL=$(LOCAL_DB_URL)"

db-migrate: ## Apply supabase/migrations to VAHTI_DATABASE_URL (local or Supabase)
	$(DBCLI) migrate

db-import: ## One-off: copy DATA_DIR/vahti.sqlite into VAHTI_DATABASE_URL (target must be empty)
	$(DBCLI) import $(DATA_DIR)/vahti.sqlite $(ARGS)

db-import-replace: ## As db-import, but empties the target's Vahti tables first
	$(DBCLI) import --replace $(DATA_DIR)/vahti.sqlite $(ARGS)

db-psql: ## Open psql on VAHTI_DATABASE_URL
	psql "$$VAHTI_DATABASE_URL"

db-site-role: ## Create the site build's read-only login; prints its connection string
	$(DBCLI) site-role $(ARGS)

site-setup: ## Install the site's npm dependencies from package-lock.json
	npm --prefix site ci

site-dev: ## Build and serve the site on :4321, rebuilding on changes
	cd site && $(SITE_DB) npm run dev

site-build: ## Build the static site into site/dist
	cd site && $(SITE_DB) npm run build

site-preview: site-build ## Build, then serve site/dist on :4321
	cd site && npm run serve

site-check: ## Type-check and test the site, as CI does
	cd site && npm run check && npm test

site-deploy: ## Build from the database and deploy to Cloudflare from this machine
	cd site && $(SITE_DB) VAHTI_REQUIRE_DATA=1 npm run build
	cd site && $(WRANGLER) deploy

site-publish: ## Rebuild and deploy the live site in GitHub Actions (after a data update)
	@command -v gh >/dev/null || { echo "Needs the GitHub CLI (brew install gh, then gh auth login),"; \
	  echo "or run the deploy workflow from the repository's Actions tab."; exit 1; }
	gh workflow run deploy.yml --ref master
	@echo "Started; follow it with: gh run watch"

clean: ## Remove caches and build leftovers (keeps data)
	rm -rf .pytest_cache .ruff_cache build *.egg-info site/dist
	find . -path ./.venv -prune -o -name __pycache__ -type d -prune -exec rm -rf {} +

clean-data: ## Delete DATA_DIR (downloaded files and index); asks first
	@printf "Delete %s? [y/N] " "$(DATA_DIR)"; read ans; [ "$$ans" = y ] && rm -rf "$(DATA_DIR)" || echo "Kept."

_contact:
	@if [ -z "$$VAHTI_CONTACT" ]; then \
	  echo "Set VAHTI_CONTACT=you@example.org first (it goes in the User-Agent)."; exit 1; fi
