# Vahti

How do your representatives vote? Vahti collects the votes of Eduskunta, the
wellbeing-county councils and (later) the municipal councils, and publishes
them at **[havain.org](https://havain.org)** in Finnish, Swedish and English:
every vote with its counts and named ballots, linked to the source minutes,
with pages per representative and per party, and a keyword search over
every vote.

<a href="https://havain.org/eduskunta/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/parliament-dark.png">
    <img alt="havain.org: the Eduskunta page, with the most interesting of its votes" src="docs/images/parliament.png">
  </picture>
</a>

The pipeline (Python, in `pipeline/`) downloads meeting documents and
Eduskunta's open data, extracts the text, finds the agenda items with votes,
reads the votes out with an LLM agent CLI, and links the ballots to people.
The site (TypeScript, in `site/`) is built from the database into static
pages and served by Cloudflare; the database is Postgres on Supabase.

More in `docs/`: [plan.md](docs/plan.md) (progress and decisions),
[deploy.md](docs/deploy.md) (hosting on Supabase and Cloudflare),
[storage.md](docs/storage.md) (how the database is kept small),
[stack.md](docs/stack.md) (the target design) and
[budget.md](docs/budget.md) (the budget). The site has its own
[site/README.md](site/README.md).

The sources:

| Source id | Region | How |
|---|---|---|
| `pirha-aluevaltuusto` | Pirkanmaan hyvinvointialue, aluevaltuusto | CloudNC documents, then step 2 |
| `luvn-aluevaltuusto` | Länsi-Uudenmaan hyvinvointialue (LUVN), aluevaltuusto | Dynasty 10 documents, then step 2 |
| `<county>-aluevaltuusto` | The other wellbeing-county councils (`make sources`) | CloudNC or Dynasty 10 documents; five on Tweb or M-Files sites are listed but not collected yet |
| `<county>-aluehallitus` | Each wellbeing county's regional board, which meets every two to three weeks | The same site as the county's council |
| `eduskunta-taysistunto` | Eduskunta, plenary sessions | Votes imported directly from the open data API |

## Quick start

Needs [uv](https://docs.astral.sh/uv/getting-started/installation/) (it
installs Python 3.12 itself), and for the site and step 3 Node with npm.

```sh
git clone https://github.com/valuhaka/vahti && cd vahti
make doctor      # what is installed, logged in and reachable; says what to fix
make init        # first time: dependencies, a local Postgres, migrations, .env
make pipeline    # collect what is new, process it, extract votes, into the database
```

`make pipeline` is the one command that brings the database up to date. It
collects every meeting of every enabled source that is not stored yet,
extracts the text, splits it into agenda items, flags possible votes, sends
the new candidates to the step 3 backend (Codex by default), links the
ballots to people (fetching the Eduskunta roster) and prints `make status`.
Each stage skips what is already done, so running it again
only does the new work. It writes to `VAHTI_DATABASE_URL`: Supabase when
that is the Supabase connection string, the local Postgres after
`make init`, or `data/vahti.sqlite` when it is unset. Options:
`SOURCE=<id>` for one source, `SKIP_VOTES=1` to leave out step 3,
`BACKEND=rules` for step 3 without a model, `PUBLISH=1` to redeploy the
site afterwards (`make site publish`).

`make init` is safe to run again. It installs the Python and site
dependencies, starts a local Postgres on :54322 (Docker, Colima and the
like, or Homebrew's binaries without Docker) unless `VAHTI_DATABASE_URL`
already points elsewhere, applies the migrations, and writes
`VAHTI_DATABASE_URL` and `VAHTI_CONTACT` (the address that goes in the
User-Agent; it asks) to `.env`.

`.env` is read by every `make` command. It holds `KEY=value` lines without
quotes; a variable already set in your shell wins. Keep it local: put the
Supabase session pooler string in the git-ignored `.env.supabase` (copy
`.env.supabase.example`) and run a command against production with
`make prod <command>`, e.g. `make prod db push` or `make prod pipeline`. It
reads that file for that command only, refuses to run without it, and can
take a 1Password `op://` reference instead of the password (see
[docs/deploy.md](docs/deploy.md)).

`make doctor` checks uv and the Python dependencies, `VAHTI_CONTACT`, the
database (reachable, migrations applied), Docker (including a Colima socket
at `~/.colima/default/docker.sock` that `DOCKER_HOST` does not point to),
the step 3 backend (`codex login`), the site's npm dependencies, and the
optional tools. It exits 1 if `make pipeline` would fail.

## Commands

`make` lists them. They are grouped by the word that comes first:
`make collect one`, `make process ocr`, `make votes extract`, `make db up`,
`make site dev`. `make site` or `make db` alone lists that group. Each one is
also a target with dashes (`make site-dev`), and the older names
(`make backfill-one`, `make extract-votes`, `make site-dev`, ...) still work.

| Command | What it does |
|---|---|
| `make doctor` / `make init` / `make pipeline` | Check, set up, bring the database up to date (above) |
| `make status` | What is in the database: meetings, documents, extraction, items, recent runs |
| `make sources` | List configured sources |
| `make collect` | Step 1: new meetings of every enabled source, or of `SOURCE` |
| `make collect one` | One meeting per source (or of `SOURCE`), as a smoke test |
| `make collect history` | Every meeting the sites list, all years, ignoring `since` |
| `make collect counties` | Every wellbeing-county council with an adapter |
| `make smoke` / `make smoke counties` | Live check of `SOURCE` (else every source) / of every council: list the meetings and fetch a few documents of the newest; prints a table and exits 1 if any failed (nothing is stored) |
| `make people` | List representatives (`ARGS="--org pirha --q virtanen"`); `make people update` links ballots to people offline, `make people eduskunta` fetches the MP roster (`make pipeline` runs it; `make people eduskunta all` for every MP since 1907), `make people aluevaalit` takes county councillors and their parties from the 2025 county election results (minutes seldom print a party; `make pipeline` runs it before step 3, so the vote extractor gets each council's members with their ids, and merges MPs who also sit on a county council), `make people show WHO=<slug>` prints everything stored about one person |
| `make process` | Step 2: extract, split and filter, offline |
| `make process text` | Text from new documents only (`ARGS="--redo error"` retries failures) |
| `make process ocr` | Retry `needs_ocr` documents with local Tesseract |
| `make process split` / `make process filter` | Re-run one stage over everything |
| `make votes candidates` | List items that may contain a vote (`LIMIT=20`) |
| `make votes check` | Check the step 3 backend (`BACKEND`, default `codex`) is installed and logged in |
| `make votes dry` | Step 3 dry run: calls a run would make, cache hits; sends nothing |
| `make votes extract` | Step 3: extract votes from flagged items (`LIMIT=5`) |
| `make votes explain ITEM=<url>` | Everything stored for one item, to find where a vote was lost |
| `make votes` / `make votes review` | List extracted votes / only those that failed a check |
| `make gym` / `make gym stored` / `list` / `check` / `export N=20` | Score vote extraction against human-read cases / score what the database holds / list the cases / check the case files / write draft cases to read; see [eval/gym/README.md](eval/gym/README.md) |
| `make db up` / `make db up native` / `make db down` | Local Postgres in Docker / from Homebrew / stop it |
| `make db migrate` / `make db import` / `make db import replace` / `make db push` / `make db push check` / `make db push replace` / `make db backup` / `make db restore` / `make db psql` / `make db site role` | See [Database](#database) and [docs/deploy.md](docs/deploy.md) |
| `make db size` / `make db repack` | How storage splits across tables / move page text out and compress item text, once (see [docs/storage.md](docs/storage.md)) |
| `make prod <command>` | Run one command against Supabase with `.env.supabase`: `make prod db migrate`, `make prod pipeline`, `make prod db size` |
| `make site setup` / `dev` / `build` / `preview` / `check` | The site: install, serve with rebuilds, build, serve the build, type-check and test |
| `make site images` | Download the party logos and the About photo thumbnail into `site/static/` |
| `make site deploy` / `make site publish` | Deploy the site from this machine / rebuild and deploy it in GitHub Actions |
| `make setup` / `make test` / `make lint` / `make format` / `make check` | uv sync; offline tests; ruff; ruff fixes; lint and test as CI does |
| `make clean` / `make clean-data` | Remove caches (keeps data) / delete `DATA_DIR` after asking |

Variables: `SOURCE` (default: every enabled source), `DATA_DIR` (default
`data`), `BACKEND` and `MODEL` (step 3), `LIMIT=N`, `ARGS` (extra flags for
the command). Helper targets that start with an underscore (`make _contact`)
are used by the others.

## Collect step by step

`make pipeline` does all of this; the single steps are for trying a source
or redoing one stage.

```sh
make collect one SOURCE=pirha-aluevaltuusto   # one meeting first
make collect SOURCE=pirha-aluevaltuusto       # everything since March 2022
make status                                   # what was collected
make collect one SOURCE=luvn-aluevaltuusto    # LUVN council documents
make collect SOURCE=eduskunta-taysistunto     # Eduskunta votes since April 2023
make collect                                  # every enabled source in one go
```

All 21 wellbeing-county councils are in `pipeline/config/sources.yaml`.
Check which ones the adapters can read before a full run:

```sh
make smoke counties                     # newest meeting of each council, a table of OK/FAIL
make smoke SOURCE=varha-aluevaltuusto   # one council, with the error in full
make collect counties                   # then collect every council that passed
```

Without make (e.g. on Windows), the same thing is
`uv sync` then `uv run vahti-backfill pirha-aluevaltuusto [--limit 1]`;
in PowerShell set the contact with `$env:VAHTI_CONTACT="you@example.org"`.

What it does: reads the council's meeting list, then for each meeting since
the councils started (1 March 2022) downloads the meeting page, the
whole minutes PDF, every agenda item (§) page, and every attachment. It waits
one second between requests and follows robots.txt, so the first run takes
roughly 5 to 15 minutes depending on how many attachments there are.

Useful options (with make, pass them as `ARGS="..."`, e.g. `make collect SOURCE=pirha-aluevaltuusto ARGS="--since 2024-01-01"`):

| Option | Effect |
|---|---|
| `--limit 1` | Only one meeting; good for a first try |
| `--all-years` | Every meeting the site lists, ignoring `since` |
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
data/                       git-ignored, like every database file
  raw/pirha/<sha256>.pdf    minutes and attachments
  raw/pirha/<sha256>.html   meeting pages and agenda-item (§) pages
  text.sqlite               extracted page text (step 2), rebuilt from raw/
  vahti.sqlite              the database, when VAHTI_DATABASE_URL is unset
```

The database (Postgres, or `vahti.sqlite`) has the `organisation`, `body`, `meeting`, `document` and
`run_log` tables from the stack doc's schema ([docs/stack.md](docs/stack.md)). Each `document` row points at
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

## Eduskunta votes

`make collect SOURCE=eduskunta-taysistunto` reads the open data API at avoindata.eduskunta.fi
(`SaliDBAanestys` for votes, `SaliDBAanestysEdustaja` for each member's
choice) and writes the votes and their named ballots straight into `vote`, no
documents or LLM involved. Each plenary session becomes a `meeting` linked to
its minutes, each agenda point with a vote an `agenda_item`, and the raw API
rows of every vote are kept under `data/raw/eduskunta/` for reference. It
makes about three requests per vote (the member rows come 100 at a time) at
one per second, so everything since 2020, about 5,500 votes, takes
several hours the first time; `ARGS="--since 2026-09-01"` starts with a
shorter slice. After that each run only fetches new votes. Stop it any time and rerun: held votes are
skipped.

```sh
sqlite3 data/vahti.sqlite \
  "select m.held_on, v.question, v.stated_yes, v.stated_no, v.status
   from vote v join agenda_item ai on ai.id = v.agenda_item_id
   join meeting m on m.id = ai.meeting_id order by m.held_on desc limit 20;"
```

A vote whose ballots don't add up to the stated counts is stored as
`needs_review`; an annulled vote as `rejected`. Only `valid` votes are shown.

## Find the agenda items with votes (step 2)

After a backfill, this works only on the files in `data/` and needs no network:

```sh
make process            # extract text, split into § items, flag possible votes
make status             # now also shows extraction results and item counts
make votes candidates   # the flagged items, newest first, with source links
```

`make process` prints one line per stage, e.g.
`extract: 412 documents (needs_ocr 6, ok 398, unsupported 8)`,
`split: 230 items in 12 meetings (...)`, `filter: 41 of 230 items may contain a vote`.
Run it again after each backfill; it only extracts new documents. Without make:
`uv run vahti-process all` (or `extract`, `split`, `filter`, `candidates`).

To browse the result, `make site setup` once, then `make site dev` and open
http://localhost:4321: the front page lists the meetings, and each meeting has
a page with its agenda items, links to the sources and the possible votes.

Scanned PDFs (no text layer) are marked `needs_ocr`. To read them, install
Tesseract with the Finnish and Swedish language data (e.g.
`sudo apt install tesseract-ocr tesseract-ocr-fin tesseract-ocr-swe` or
`brew install tesseract tesseract-lang`) and run `make process ocr`, then
`make process split && make process filter`.

The extracted text of each document, one row per page, goes to
`data/text.sqlite` next to the raw files (`pipeline/text_store.py`), not to
the database: only the pipeline reads it, and it was most of the database.
It is keyed by the raw file's sha256 and can always be made again from the
raw files, which happens on its own when it is missing.

New tables in the database:

| Table | Content |
|---|---|
| `extraction` | Per document: `ok`, `empty`, `needs_ocr`, `unsupported` or `error` |
| `agenda_item` | One row per § and meeting: title, text (zlib-compressed in `text_z`, `pipeline/item_text.py`), source document, PDF page, `vote_candidate` and the matched terms |

```sh
sqlite3 data/vahti.sqlite \
  "select section_no, title, vote_terms from agenda_item where vote_candidate = 1;"
```

## Extract the votes (step 3)

Step 3 sends each flagged item, with its vote-list attachments, to an agent CLI
and stores what comes back as structured votes. The default backend is OpenAI's
Codex CLI, signed in with your ChatGPT account, so the calls count against the
plan's Codex usage instead of a metered API key.

```sh
npm install -g @openai/codex       # the Codex CLI (developed against 0.169)
codex login                        # choose "Sign in with ChatGPT"
make votes check                   # checks codex is installed and not on an API key
make votes dry                     # how many calls a run would make; nothing is sent
make votes extract LIMIT=5         # try a few first
make votes                         # what was found
make votes review                  # votes that failed a check
make votes extract                 # the rest
```

`make votes extract` re-runs the step 2 filter first, and says why when
nothing is queued. If a page you know has a vote is missing, run
`make votes explain ITEM="<the page's URL>"`: it shows whether the page was
collected, what text was extracted (and whether the raw HTML had vote
wording the text lost), the attachments and whether they need OCR, the
filter result, and the extraction status.

Each reply is cached in the database (`llm_cache`), and an item whose text hasn't changed
is skipped, so a re-run only sends new or changed items. Failed calls are
retried with `ARGS="--redo error --redo invalid_output"`; `ARGS=--force`
re-runs everything (cached replies are still reused). Long items such as
budgets are cut to the parts around the vote wording and, if still long,
split over several calls.

Other backends: `BACKEND=claude` (Claude Code's `claude -p`, on your Claude
login), `BACKEND=rules` (no model: a regex reader for `JAA 52, EI 27`-style
lines, useful as a baseline), and `BACKEND=command` with
`ARGS='--command "my-tool --schema {schema}"'` for any other CLI that reads the
prompt on stdin and prints JSON. `MODEL=<name>` passes `--model` to the CLI; without it the CLI's own default
is used.

| Table | Content |
|---|---|
| `vote_extraction` | Per item: status (`ok`, `needs_review`, `no_votes`, `invalid_output`, `error`), input hash, documents sent, backend, model, prompt version |
| `vote` | One row per vote (shared with Eduskunta): question, what yes and no meant, stated counts, source quote, `valid` or `needs_review` with the failed checks in `problems`, `extracted_by` = the backend |
| `roster`, `roster_member` | Who voted: one list of voters shared by every vote of a body with the same voters, linked to `person` (`pipeline/rosters.py`) |
| `ballot` | A view: named ballots unpacked, one row per voter per vote (`vote.choices` holds 2 bits per voter) |
| `llm_cache` | Every reply that parsed, so the same prompt is never sent twice |

The site shows these votes: `make site dev`, then the front page lists the
latest votes and each meeting page shows its votes under their § with the
counts and named ballots. A database from the first version of this step
(tables `extracted_vote`/`extracted_ballot`) is moved into `vote` by
any `vahti-votes` command, e.g. `make votes`.

## Database

The pipeline and the site use Postgres when `VAHTI_DATABASE_URL` is a
`postgresql://` URL, and the SQLite file `data/vahti.sqlite` otherwise. The
schema is in `supabase/migrations/`, ready for a Supabase project.

```sh
make db up                      # local Postgres 17 in Docker on :54322, migrated
                                # (or: make db up native, no Docker; make init does either)
export VAHTI_DATABASE_URL=postgresql://postgres:postgres@localhost:54322/postgres
                                # or put that line, without export, in .env
make db import                  # one-off: copy data/vahti.sqlite into it
make status                     # every target now reads and writes Postgres
make site dev
```

For the Supabase project, put its session pooler connection string
(dashboard, Connect) in `.env.supabase` and run `make prod db migrate` and,
once, `make prod db import`. `make db psql` opens psql on the database. `make db down`
stops the local one; its data stays in the `vahti-db` Docker volume (or in
`data/postgres` for the native one).

`make db up` works with Docker Desktop, Colima, OrbStack and the like. If
`docker info` fails with the current `DOCKER_HOST` (or none, as in a shell
or editor that did not load `~/.zshrc`), it tries the active
`docker context` and the usual sockets (`~/.colima/default/docker.sock`
and others) by itself. If none answers it says so; with Colima, run
`colima start` first. Without Docker, `brew install postgresql@17` and
`make db up native` run the same database from Homebrew's binaries, on the
same port and URL, with its files in `data/postgres`.

## Hosting

The public site is built from the Supabase database in GitHub Actions and
served by Cloudflare. [docs/deploy.md](docs/deploy.md) has the setup steps.
Day to day: `make site publish` rebuilds and deploys after a data update,
`make site deploy` does the same from your own machine, and
`make db site role` creates the read-only database login the build uses.
`make prod db size` shows how much of Supabase's 500 MB free plan is used.

## Tooling

Python is managed with uv (`pyproject.toml` + `uv.lock`; add a dependency
with `uv add <pkg>`). The site in `site/` is plain HTML, CSS and TypeScript managed
with npm (`package.json` + `package-lock.json`); see [site/README.md](site/README.md).
`make site setup` then `make site dev` runs it against `VAHTI_DATABASE_URL`, or
`data/vahti.sqlite` when that is unset.

## Layout

```
pipeline/
  adapters/base.py      Source, Meeting, DocumentRef types; Adapter protocol
  adapters/cloudnc.py   CloudNC adapter (e.g. Pirha)
  adapters/dynasty.py   Dynasty 10 "tietopalvelu" adapter (e.g. LUVN)
  adapters/tweb.py      Tweb (Triplan) adapter (e.g. Etelä-Pohjanmaa); unverified
  smoke.py              vahti-smoke: live check of each source, no writes
  doctor.py, status.py  make doctor (what is missing) and make status
  eduskunta.py          Eduskunta open data import (votes, no documents)
  votes.py              vote and ballot records shared by every source
  http.py               robots.txt, 1 request/second per host, User-Agent
  raw_store.py          sha256-keyed file store + the Index (database writes)
  db.py                 Postgres or SQLite connection, migrations, dialect helpers
  db_cli.py             vahti-db: migrate, import, push, size, repack, site-role
  backfill.py           command line entry point (step 1)
  extract_text.py       HTML/PDF/DOCX -> text per page (step 2)
  text_store.py         page text in data/text.sqlite, outside the database
  item_text.py          zlib-compressed agenda item text
  split_items.py        one agenda_item per § (step 2)
  filter_votes.py       keyword filter for votes (step 2)
  process.py            vahti-process command for step 2
  extract_votes.py      prompt, queue, cache and storage for step 3
  llm_backends.py       codex / claude / command / rules backends (step 3)
  vote_schema.py        output contract checks: counts, names, verbatim quote
  votes_cli.py          vahti-votes command for step 3
  explain.py            make votes explain: everything stored for one item
  rosters.py            named ballots packed as a roster + 2 bits per voter
  people.py, people_cli.py  vahti-people: one identity per representative
  elections.py          county councillors' parties from the 2025 election
  gym.py, gym_cli.py    vahti-gym: score extraction against eval/gym/cases
  config/vote_output.schema.json  JSON schema the model must answer in
  config/sources.yaml   one row per body
supabase/migrations/    Postgres schema (Supabase CLI layout)
scripts/                init.sh, local-db.sh and prod.sh behind make; storage_model.py
tests/                  offline tests with fixtures; test_postgres.py needs a server
eval/gym/               human-read vote extraction cases
site/                   the static site (see site/README.md)
docs/                   plan, deploy, storage, stack, budget, audits; images/ for this README
.github/workflows/      tests, site check, daily pipeline, deploy
```

Nothing collected goes in git: `data/`, database files, `.env*` (except
`.env.supabase.example`), `site/dist` and `node_modules` are ignored.

Adding another body on a CloudNC, Dynasty or Tweb site is a new row in
`pipeline/config/sources.yaml`. If you don't know the body's id, leave it
out and the adapter finds the body by name on the site's list of bodies.
