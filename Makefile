# Vahti developer commands. Run `make` or `make help` for the list.
# Python is managed with uv; every target goes through `uv run`.

SOURCE   ?= pirha-aluevaltuusto
DATA_DIR ?= data
ARGS     ?=

UV := uv
BACKFILL := $(UV) run vahti-backfill --data-dir $(DATA_DIR)

.DEFAULT_GOAL := help
.PHONY: help setup test lint format check backfill backfill-one backfill-all \
        sources status clean clean-data _contact

help: ## List targets
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | \
	  awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'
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

sources: ## List configured sources
	@$(UV) run python -c "from pipeline.backfill import load_sources; [print(k) for k in load_sources()]"

status: ## Summarise what is in DATA_DIR/vahti.sqlite
	@$(UV) run python -m pipeline.status $(DATA_DIR)/vahti.sqlite

clean: ## Remove caches and build leftovers (keeps data)
	rm -rf .pytest_cache .ruff_cache build *.egg-info
	find . -path ./.venv -prune -o -name __pycache__ -type d -prune -exec rm -rf {} +

clean-data: ## Delete DATA_DIR (downloaded files and index); asks first
	@printf "Delete %s? [y/N] " "$(DATA_DIR)"; read ans; [ "$$ans" = y ] && rm -rf "$(DATA_DIR)" || echo "Kept."

_contact:
	@if [ -z "$$VAHTI_CONTACT" ]; then \
	  echo "Set VAHTI_CONTACT=you@example.org first (it goes in the User-Agent)."; exit 1; fi
