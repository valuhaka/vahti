# Vahti developer commands. Run `make` or `make help` for the list.
#
# Start with `make doctor` (what is missing), `make init` (first-time setup)
# and `make pipeline` (collect what is new and process it into the database).
#
# Commands are grouped: `make site dev`, `make db up`, `make votes extract`.
# Each is also a plain target with dashes (`make site-dev`), which is what
# the grouped form runs; the older names (`make backfill-one`, ...) still work.
# Targets starting with an underscore (`_contact`) are internal helpers.
#
# Python is managed with uv; every Python target goes through `uv run`.
# The site (site/) is TypeScript managed with npm.
#
# Database: Postgres (Supabase) when VAHTI_DATABASE_URL is a postgresql:// URL,
# else DATA_DIR/vahti.sqlite. Every pipeline target and the site follow it.
# VAHTI_DATABASE_URL and VAHTI_CONTACT can go in .env (KEY=value, no quotes);
# a variable already set in your shell wins over .env. Keep the Supabase
# string out of both: put it in .env.supabase and use `make prod <command>`.

SELF   := $(firstword $(MAKEFILE_LIST))
GROUPS := collect smoke process votes people gym db site

# --- `make <group> <command>` --------------------------------------------------
# `make site dev` runs site-dev, `make db up native` runs db-up-native: when the
# first goal is a group and all goals joined with dashes name a target here,
# run that one target and make the remaining words do nothing. Anything else
# (`make process status`, `make split filter`) runs goal by goal as usual.
ifneq ($(filter $(firstword $(MAKECMDGOALS)),$(GROUPS)),)
_space  := $(subst ,, )
_joined := $(subst $(_space),-,$(strip $(MAKECMDGOALS)))
_names  := $(shell sed -n 's/^\([a-z][a-z0-9-]*\):.*/\1/p' $(SELF))
_GROUPED := $(and $(word 2,$(MAKECMDGOALS)),$(filter $(_joined),$(_names)))
endif

# --- `make prod <command>` ------------------------------------------------------
# Runs one command against production, with VAHTI_DATABASE_URL (and anything
# else) taken from the git-ignored .env.supabase for that command only:
# `make prod db push` runs `make db push` that way. See scripts/prod.sh.
ifeq ($(firstword $(MAKECMDGOALS)),prod)

.PHONY: $(MAKECMDGOALS)
prod:
	@$(if $(word 2,$(MAKECMDGOALS)),,echo "Usage: make prod <command>, e.g. make prod db push"; exit 1;) \
	  bash scripts/prod.sh $(MAKE) --no-print-directory -f $(SELF) $(wordlist 2,$(words $(MAKECMDGOALS)),$(MAKECMDGOALS))
$(wordlist 2,$(words $(MAKECMDGOALS)),$(MAKECMDGOALS)):
	@:

else ifneq ($(_GROUPED),)

.PHONY: $(MAKECMDGOALS)
$(firstword $(MAKECMDGOALS)):
	@$(MAKE) --no-print-directory -f $(SELF) $(_GROUPED)
$(wordlist 2,$(words $(MAKECMDGOALS)),$(MAKECMDGOALS)):
	@:

else

# --- .env --------------------------------------------------------------------------
# Loaded and exported; a variable set in the environment keeps its value.
ENV_FILE ?= .env
ifneq ($(wildcard $(ENV_FILE)),)
_env_keys := $(shell sed -n 's/^[[:space:]]*\(export[[:space:]][[:space:]]*\)\{0,1\}\([A-Za-z_][A-Za-z0-9_]*\)[[:space:]]*=.*/\2/p' $(ENV_FILE))
$(foreach k,$(_env_keys),$(if $(filter environment,$(origin $(k))),$(eval _env_saved_$(k) := $$(value $(k)))))
include $(ENV_FILE)
$(foreach k,$(_env_keys),$(if $(filter-out undefined,$(origin _env_saved_$(k))),$(eval $(k) = $$(_env_saved_$(k)))))
export $(_env_keys)
endif

# --- settings ------------------------------------------------------------------------
# SOURCE: one source id (`make sources`); empty means every enabled source.
SOURCE   ?=
DATA_DIR ?= data
ARGS     ?=
# ARG= (a common typo) and LIMIT=N are folded into ARGS.
override ARGS += $(ARG) $(if $(LIMIT),--limit $(LIMIT))
BACKEND  ?= codex
MODEL    ?=
# make pipeline: SKIP_VOTES=1 leaves out step 3, PUBLISH=1 redeploys the site.
SKIP_VOTES ?=
PUBLISH    ?=

UV := uv
BACKFILL := $(UV) run vahti-backfill --data-dir $(DATA_DIR)
PROCESS  := $(UV) run vahti-process --data-dir $(DATA_DIR)
VOTES    := $(UV) run vahti-votes --data-dir $(DATA_DIR)
VOTE_BACKEND = --backend $(BACKEND) $(if $(MODEL),--model $(MODEL))
GYM      := $(UV) run vahti-gym --data-dir $(DATA_DIR)
# The gym uses the free rules baseline unless BACKEND is given on the command line.
GYM_BACKEND = --backend $(if $(filter file,$(origin BACKEND)),rules,$(BACKEND)) \
  $(if $(MODEL),--model $(MODEL))
DBCLI    := $(UV) run vahti-db
SMOKE    := $(UV) run vahti-smoke
PEOPLE   := $(UV) run vahti-people --data-dir $(DATA_DIR)
DOCTOR = command -v $(UV) >/dev/null \
  || { echo "  FAIL  uv is not installed: brew install uv (or see docs.astral.sh/uv)"; exit 1; }; \
  $(UV) run --quiet python -m pipeline.doctor --data-dir $(DATA_DIR) --backend $(BACKEND) \
  $(if $(SKIP_VOTES),--skip-votes)
# Cloudflare's CLI, pinned and run through npx so it is not a site dependency.
WRANGLER ?= npx --yes wrangler@4.163.0
# The first source, for the old single-source targets (backfill, backfill-one).
DEFAULT_SOURCE := pirha-aluevaltuusto

# Local Postgres for development: the same port and credentials as
# `supabase start`, so either one works with LOCAL_DB_URL.
DB_CONTAINER ?= vahti-db
DB_IMAGE     ?= postgres:17
LOCAL_DB_URL := postgresql://postgres:postgres@localhost:54322/postgres
# `make prod db backup` copies production here, on the same local server.
BACKUP_DB_URL := postgresql://postgres:postgres@localhost:54322/vahti_backup
LOCAL_DB = DB_CONTAINER=$(DB_CONTAINER) DB_IMAGE=$(DB_IMAGE) \
  NATIVE_DIR=$(DATA_DIR)/postgres bash scripts/local-db.sh

# The site reads DATA_DIR/vahti.sqlite unless VAHTI_DATABASE_URL is already set
# (for example to a Postgres URL).
SITE_DB = VAHTI_DATABASE_URL="$${VAHTI_DATABASE_URL:-$(abspath $(DATA_DIR))/vahti.sqlite}"

.DEFAULT_GOAL := help
.PHONY: help doctor init pipeline status sources \
        collect collect-one collect-history collect-counties \
        smoke smoke-counties smoke-all \
        process process-text process-ocr process-split process-filter \
        votes votes-candidates votes-extract votes-dry votes-review votes-check votes-explain \
        people people-update people-eduskunta people-eduskunta-all people-aluevaalit people-show \
        gym gym-run gym-stored gym-list gym-check gym-export gym-label \
        db db-up db-up-native db-down db-migrate db-import db-import-replace db-push \
        db-push-check db-push-replace db-backup db-restore db-psql db-site-role db-size db-repack prod \
        site site-setup site-dev site-build site-preview site-check site-deploy site-publish \
        setup test lint format check clean clean-data \
        _contact _db-ready _where \
        backfill backfill-one backfill-all backfill-sources backfill-counties \
        luvn luvn-one eduskunta eduskunta-one \
        extract extract-ocr split filter candidates extract-votes extract-votes-dry explain-item

# `make help` lists every target with a `## ` comment, under the `##@` headings
# above it; a group's targets are shown with spaces (site-dev as "site dev").
# HELP_GROUP=site shows one group.
help: ## List commands
	@awk -v groups="$(GROUPS)" -v only="$(HELP_GROUP)" ' \
	  BEGIN { n = split(groups, g, " "); for (i = 1; i <= n; i++) isgroup[g[i]] = 1 } \
	  /^##@ / { if (!only) printf "\n\033[1m%s\033[0m\n", substr($$0, 5); next } \
	  /^[a-z][a-z0-9-]*:.*## / { \
	    name = $$0; sub(/:.*/, "", name); desc = $$0; sub(/^[^#]*## /, "", desc); \
	    group = name; sub(/-.*/, "", group); \
	    if (only && group != only) next; \
	    if (isgroup[group]) gsub(/-/, " ", name); \
	    printf "  \033[36mmake %-20s\033[0m %s\n", name, desc }' $(SELF)
	@echo
	@if [ -z "$(HELP_GROUP)" ]; then \
	  echo "  Variables: SOURCE=<id> (default: every enabled source) DATA_DIR=$(DATA_DIR) BACKEND=$(BACKEND)"; \
	  echo "             ARGS=\"...\" extra flags, LIMIT=N. Settings can go in .env."; \
	  echo "  Each command also works with dashes (make site-dev); older names still work."; \
	fi

##@ Start here

doctor: ## Check tools, logins, Docker and the database; says what to fix
	@$(DOCTOR)

init: ## First-time setup: dependencies, local Postgres, migrations, .env; safe to rerun
	@LOCAL_DB_URL=$(LOCAL_DB_URL) DB_CONTAINER=$(DB_CONTAINER) DB_IMAGE=$(DB_IMAGE) \
	  NATIVE_DIR=$(DATA_DIR)/postgres DATA_DIR=$(DATA_DIR) ENV_FILE=$(ENV_FILE) bash scripts/init.sh
	@echo
	@echo "== Doctor"
	@$(DOCTOR) || true

pipeline: _contact ## Get up to date: collect new meetings, process, extract votes, into the database
	@$(MAKE) --no-print-directory _where
	@failed=""; elections=""; \
	echo "== 1/3 Collect new meetings ($(or $(SOURCE),every enabled source))"; \
	$(BACKFILL) $(ARGS) $(SOURCE) || failed="collect"; \
	echo; echo "== 2/3 Process: text, agenda items, vote filter"; \
	$(PROCESS) all || exit 1; \
	echo; echo "== Members: Eduskunta roster and the 2025 county councils, for step 3"; \
	$(PEOPLE) eduskunta || { echo "(Eduskunta roster not fetched; linking offline)"; $(PEOPLE) update || exit 1; }; \
	$(PEOPLE) aluevaalit || elections="failed"; \
	echo; \
	if [ -n "$(SKIP_VOTES)" ]; then echo "== 3/3 Votes: skipped (SKIP_VOTES)"; \
	else echo "== 3/3 Extract votes ($(BACKEND))"; $(VOTES) extract $(VOTE_BACKEND) || exit 1; fi; \
	echo; echo "== People: link the new ballots to representatives"; \
	$(PEOPLE) update || exit 1; \
	echo; $(MAKE) --no-print-directory status; \
	if [ -n "$(PUBLISH)" ]; then echo; $(MAKE) --no-print-directory site-publish || exit 1; fi; \
	if [ -n "$$elections" ]; then \
	  echo; echo "!! County election results were NOT imported: county councillors have no party,"; \
	  echo "!! so party pages count only Eduskunta. Download"; \
	  echo "!!   https://tulospalvelu.vaalit.fi/AV-2025/av-2025_ehd_maa.csv.zip"; \
	  echo "!! in a browser, save it as $(abspath $(DATA_DIR))/elections/av-2025_ehd_maa.csv.zip"; \
	  echo "!! and run this again (or just: make prod people aluevaalit; make site publish)."; exit 1; fi; \
	if [ -n "$$failed" ]; then \
	  echo; echo "Some sources or meetings failed to collect (see above); the next run retries them."; exit 1; fi

status: ## What is in the database: meetings, documents, items, votes, recent runs
	@$(UV) run python -m pipeline.status $(DATA_DIR)/vahti.sqlite

sources: ## List configured sources
	@$(UV) run python -c "from pipeline.backfill import load_sources; \
	  [print(f'{k:<28} {s.platform:<10} {s.org_name_fi} / {s.body_name_fi}' + ('' if s.enabled else '  (not collected yet)')) for k, s in load_sources().items()]"

##@ Step 1: collect (needs VAHTI_CONTACT)

collect: _contact ## New meetings of SOURCE, or of every enabled source
	$(BACKFILL) $(ARGS) $(SOURCE)

collect-one: _contact ## One meeting per source (or of SOURCE), as a smoke test
	$(BACKFILL) --limit 1 $(ARGS) $(SOURCE)

collect-history: _contact ## Every meeting the sites list, all years, not just this term
	$(BACKFILL) --all-years $(ARGS) $(SOURCE)

collect-counties: _contact ## Every wellbeing-county council that has an adapter
	$(BACKFILL) --kind county $(ARGS)

smoke: _contact ## Live check of SOURCE, or of every source; a table of OK/FAIL, nothing stored
	$(SMOKE) $(if $(SOURCE),$(ARGS) $(SOURCE),--kind all $(ARGS))

smoke-counties: _contact ## Live check of every county council
	$(SMOKE) --kind county $(ARGS)

##@ Step 2: process (offline)

process: ## Extract text, split into § items, flag possible votes
	$(PROCESS) all $(ARGS)

process-text: ## Text from new documents only; ARGS="--redo error" retries failures
	$(PROCESS) extract $(ARGS)

process-ocr: ## Retry scanned PDFs with local Tesseract (needs tesseract + fin/swe)
	$(PROCESS) extract --ocr --redo needs_ocr $(ARGS)

process-split: ## Rebuild agenda items (§) from extracted text
	$(PROCESS) split

process-filter: ## Re-run the vote keyword filter over all agenda items
	$(PROCESS) filter

##@ Step 3: votes (BACKEND=codex by default; BACKEND=rules needs no model)

votes: ## List extracted votes, newest first
	@$(VOTES) list $(ARGS)

votes-candidates: ## Agenda items that may contain a vote, newest first
	@$(PROCESS) candidates $(ARGS)

votes-extract: ## Extract votes from candidate items; LIMIT=5 to try a few
	$(VOTES) extract $(VOTE_BACKEND) $(ARGS)

votes-dry: ## Dry run: how many calls votes extract would make; nothing sent
	$(VOTES) extract --dry-run $(VOTE_BACKEND) $(ARGS)

votes-review: ## Extracted votes that failed a validation check
	@$(VOTES) list --status needs_review $(ARGS)

votes-check: ## Check that BACKEND is installed and logged in (Codex: with ChatGPT)
	$(VOTES) check $(VOTE_BACKEND)

votes-explain: ## Everything stored for one item: ITEM="<page URL or content id>"
	@$(VOTES) explain "$(ITEM)"

##@ People (representatives)
people: ## List people; ARGS="--org pirha --q virtanen"
	@$(PEOPLE) list $(ARGS)
people-update: ## Link ballots to people and derive seats and parties (offline)
	$(PEOPLE) update
people-eduskunta: _contact ## Fetch the Eduskunta roster for MPs with ballots, then update
	$(PEOPLE) eduskunta $(ARGS)
people-eduskunta-all: _contact ## The same for every MP since 1907
	$(PEOPLE) eduskunta --all $(ARGS)
people-aluevaalit: _contact ## County councillors and parties from the 2025 county election (make pipeline runs it)
	$(PEOPLE) aluevaalit $(ARGS)
people-show: ## Everything stored about one person: WHO=<slug, uuid or eduskunta:1093>
	@$(PEOPLE) show "$(WHO)"

##@ Gym: score vote extraction against human-read cases in eval/gym/cases

gym: gym-run

gym-run: ## Score a backend on the verified cases (rules unless BACKEND=codex|claude is given)
	$(GYM) run $(GYM_BACKEND) $(ARGS)

gym-stored: ## Score the votes already in the database for each case's item; no calls
	$(GYM) run --stored $(ARGS)

gym-list: ## List the cases: who read them, verified or draft
	@$(GYM) list

gym-check: ## Check that every case file is well formed
	$(GYM) check

gym-export: ## Draft cases from the database for a person to read: N=20 or ITEM="<id or URL>"
	$(GYM) export $(if $(N),--sample $(N)) $(ITEM) $(ARGS)

gym-label: ## Label cases in the browser: a local page at http://127.0.0.1:8765 (PORT=...)
	$(GYM) label $(if $(PORT),--port $(PORT)) $(ARGS)

##@ Database

db:
	@$(MAKE) --no-print-directory help HELP_GROUP=db

db-up: ## Start a local Postgres in Docker (Desktop, Colima, ...) on :54322 and migrate
	@$(LOCAL_DB) docker-up
	@$(MAKE) --no-print-directory _db-ready

db-up-native: ## Same without Docker: Postgres from Homebrew (brew install postgresql@17)
	@$(LOCAL_DB) native-up
	@$(MAKE) --no-print-directory _db-ready

db-down: ## Stop the local Postgres (Docker or native; the data is kept)
	@$(LOCAL_DB) down

db-migrate: ## Apply supabase/migrations to VAHTI_DATABASE_URL (local or Supabase)
	$(DBCLI) migrate

db-import: ## One-off: copy DATA_DIR/vahti.sqlite into VAHTI_DATABASE_URL (must be empty)
	$(DBCLI) import $(DATA_DIR)/vahti.sqlite $(ARGS)

db-import-replace: ## As db import, but empties the target's Vahti tables first
	$(DBCLI) import --replace $(DATA_DIR)/vahti.sqlite $(ARGS)

db-push: ## One-off: copy the local Postgres (make db up) into VAHTI_DATABASE_URL (must be empty)
	$(DBCLI) import $(LOCAL_DB_URL) $(ARGS)

db-push-check: ## List what VAHTI_DATABASE_URL has that the local Postgres lacks (ARGS="--examples 50")
	$(DBCLI) import --check $(LOCAL_DB_URL) $(ARGS)

db-push-replace: ## As db push, but replaces what is there; stops if that would lose rows (ARGS=--force)
	$(DBCLI) import --replace $(LOCAL_DB_URL) $(ARGS)

db-backup: ## Copy VAHTI_DATABASE_URL into the local database vahti_backup (make prod db backup)
	$(DBCLI) backup $(BACKUP_DB_URL)

db-restore: ## Copy vahti_backup back into VAHTI_DATABASE_URL, replacing it (make prod db restore)
	@case "$$VAHTI_DATABASE_URL" in *@localhost[:/]* | *@127.*) \
	  echo "make db restore replaces production; run it as: make prod db restore"; exit 1;; esac
	$(DBCLI) import --replace --force $(BACKUP_DB_URL)

db-psql: ## Open psql on VAHTI_DATABASE_URL
	psql "$$VAHTI_DATABASE_URL"

db-size: ## Show how storage is split across tables and kinds of text, as shares
	$(DBCLI) size

db-repack: ## Move page text to DATA_DIR/text.sqlite, compress item text, VACUUM FULL (once)
	$(DBCLI) repack --data-dir $(DATA_DIR) $(ARGS)

db-site-role: ## Create the site build's read-only login; prints its connection string
	$(DBCLI) site-role $(ARGS)

prod: ## Run one command on Supabase with .env.supabase: make prod db push
	@bash scripts/prod.sh

##@ Site

site:
	@$(MAKE) --no-print-directory help HELP_GROUP=site

site-setup: ## Install the site's npm dependencies from package-lock.json
	npm --prefix site ci

site-dev: ## Build and serve the site on :4321, rebuilding on changes
	cd site && $(SITE_DB) npm run dev

site-build: ## Build the static site into site/dist
	cd site && $(SITE_DB) npm run build

site-preview: site-build ## Build, then serve site/dist on :4321
	cd site && npm run serve

site-images: ## Download the front page images, party logos and the About photo thumbnail into site/static/ (commit them)
	cd site && node --disable-warning=ExperimentalWarning scripts/images.ts

site-figures-data: ## Refresh Eduskunta's seating and the county map for the Parties page into site/data/ (commit them)
	cd site && node --disable-warning=ExperimentalWarning scripts/figures-data.ts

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

##@ Development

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

clean: ## Remove caches and build leftovers (keeps data)
	rm -rf .pytest_cache .ruff_cache build *.egg-info site/dist
	find . -path ./.venv -prune -o -name __pycache__ -type d -prune -exec rm -rf {} +

clean-data: ## Delete DATA_DIR (downloaded files and index); asks first
	@printf "Delete %s? [y/N] " "$(DATA_DIR)"; read ans; [ "$$ans" = y ] && rm -rf "$(DATA_DIR)" || echo "Kept."

# --- internal helpers --------------------------------------------------------------

_contact:
	@if [ -z "$$VAHTI_CONTACT" ]; then \
	  echo "Set VAHTI_CONTACT=you@example.org first, in .env or your shell (it goes in the User-Agent)."; exit 1; fi

_db-ready:
	@VAHTI_DATABASE_URL=$(LOCAL_DB_URL) $(DBCLI) migrate
	@echo "Local Postgres is up. Use it with:"
	@echo "  export VAHTI_DATABASE_URL=$(LOCAL_DB_URL)"
	@echo "  (or put VAHTI_DATABASE_URL=$(LOCAL_DB_URL) in .env; make init does that)"

# Says where the pipeline writes, and warns when that is only the local file.
_where:
	@$(UV) run --quiet python -c "from pathlib import Path; from pipeline import db; \
	  print('Database:', db.describe(Path('$(DATA_DIR)'))); \
	  db.database_url() or print('  (VAHTI_DATABASE_URL is not set: this stays on this machine, not in Supabase.)')"

# --- older names, kept working ---------------------------------------------------
# The single-source ones keep their old default source.

backfill: _contact
	$(BACKFILL) $(ARGS) $(or $(SOURCE),$(DEFAULT_SOURCE))
backfill-one: _contact
	$(BACKFILL) --limit 1 $(ARGS) $(or $(SOURCE),$(DEFAULT_SOURCE))
backfill-all: _contact
	$(BACKFILL) --all-years $(ARGS) $(or $(SOURCE),$(DEFAULT_SOURCE))
backfill-sources: collect
backfill-counties: collect-counties
luvn: _contact
	$(BACKFILL) $(ARGS) luvn-aluevaltuusto
luvn-one: _contact
	$(BACKFILL) --limit 1 $(ARGS) luvn-aluevaltuusto
eduskunta: _contact
	$(BACKFILL) $(ARGS) eduskunta-taysistunto
eduskunta-one: _contact
	$(BACKFILL) --limit 1 $(ARGS) eduskunta-taysistunto
smoke-all: _contact
	$(SMOKE) --kind all $(ARGS)
extract: process-text
extract-ocr: process-ocr
split: process-split
filter: process-filter
candidates: votes-candidates
extract-votes: votes-extract
extract-votes-dry: votes-dry
explain-item: votes-explain

endif
