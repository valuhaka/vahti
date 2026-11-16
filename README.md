# Vahti

Collects municipal and wellbeing-county meeting documents so that
representatives' votes can be extracted and published. See
[vahti-stack.md](vahti-stack.md) for the design and [vahti-budget.md](vahti-budget.md)
for the budget.

Built so far: build step 1, the CloudNC adapter and the raw store, configured
for the Pirkanmaa wellbeing-county council (Pirkanmaan hyvinvointialue,
aluevaltuusto).

## Run the backfill on your own machine

Needs [uv](https://docs.astral.sh/uv/getting-started/installation/). uv
installs Python 3.12 itself if you don't have it.

```sh
git clone https://github.com/valuhaka/vahti && cd vahti
make setup                         # uv sync: creates .venv from uv.lock
make check                         # optional: lint + offline tests

export VAHTI_CONTACT=you@example.org   # goes in the User-Agent, required
make backfill-one                  # one meeting first
make backfill                      # the whole current term
make status                        # what was collected
```

Without make (e.g. on Windows), the same thing is
`uv sync` then `uv run vahti-backfill pirha-aluevaltuusto [--limit 1]`;
in PowerShell set the contact with `$env:VAHTI_CONTACT="you@example.org"`.

What it does: reads the council's meeting list, then for each meeting since
the start of the current term (1 June 2025) downloads the meeting page, the
whole minutes PDF, every agenda item (§) page, and every attachment. It waits
one second between requests and follows robots.txt, so the first run takes
roughly 5 to 15 minutes depending on how many attachments there are.

Useful options (with make, pass them as `ARGS="..."`, e.g. `make backfill ARGS="--since 2024-01-01"`):

| Option | Effect |
|---|---|
| `--limit 1` | Only one meeting; good for a first try |
| `--all-years` | Every meeting the site lists (back to 2022), not just the current term |
| `--since 2024-01-01` | Custom start date |
| `--data-dir PATH` | Output somewhere other than `./data` |
| `--refresh` | Download everything again, even finished meetings |
| `-v` | Debug logging |

Running it again is safe and fast: meetings with approved minutes that were
already collected are skipped, and files are never rewritten. Unchecked
minutes ("tarkastamaton") are checked again on each run until the approved
version appears; both versions are kept.

### Where the output lands

```
data/
  raw/pirha/<sha256>.pdf    minutes and attachments
  raw/pirha/<sha256>.html   meeting pages and agenda-item (§) pages
  vahti.sqlite              index of what was fetched
```

`vahti.sqlite` has the `organisation`, `body`, `meeting`, `document` and
`run_log` tables from the stack doc's schema. Each `document` row points at
its file through `r2_key` (the path under `data/`) and has `extracted_at` set
to NULL, which is the queue for step 2. To look inside:

```sh
sqlite3 data/vahti.sqlite \
  "select m.held_on, d.kind, d.section_no, d.title, d.r2_key
   from document d join meeting m on m.id = d.meeting_id
   order by m.held_on desc, d.id limit 30;"
```

The command exits with status 1 if any meeting failed; failed meetings are
retried on the next run and the error is in `run_log.error`.

## Make targets

Run `make` to list them.

| Target | What it does |
|---|---|
| `make setup` | Install Python and dependencies from `uv.lock` |
| `make test` | Offline test suite |
| `make lint` / `make format` | ruff check and format; `format` fixes in place |
| `make check` | Lint and test, as CI does |
| `make backfill` | Collect `SOURCE` (default `pirha-aluevaltuusto`) for the current term |
| `make backfill-one` | One meeting only, as a smoke test |
| `make backfill-all` | Every year the site lists |
| `make sources` | List configured sources |
| `make status` | Meetings, documents and recent runs in the index |
| `make clean` | Remove caches (keeps data) |
| `make clean-data` | Delete `DATA_DIR` after asking |

Variables: `SOURCE`, `DATA_DIR` (default `data`), `ARGS` (extra backfill flags).

## Tooling

Python is managed with uv (`pyproject.toml` + `uv.lock`; add a dependency
with `uv add <pkg>`). The site in `site/` is plain HTML, CSS and TypeScript managed
with npm (`package.json` + `package-lock.json`); see [site/README.md](site/README.md).
`make site-setup` then `make site-dev` runs it against `data/vahti.sqlite`.

## Layout

```
pipeline/
  adapters/base.py      Source, Meeting, DocumentRef types; Adapter protocol
  adapters/cloudnc.py   CloudNC (Dynasty) adapter
  http.py               robots.txt, 1 request/second per host, User-Agent
  raw_store.py          sha256-keyed file store + SQLite index
  backfill.py           command line entry point
  config/sources.yaml   one row per body
tests/                  offline tests with fixtures
site/                   static site: landing page, fi/sv/en dictionaries, SQL data layer
```

Adding another body on a CloudNC site is a new row in
`pipeline/config/sources.yaml`.
