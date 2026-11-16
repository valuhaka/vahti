# Vahti implementation plan

The build order from [vahti-stack.md](../vahti-stack.md), kept up to date as
steps land. The stack doc describes the target design; this file says what is
built, what was decided on the way, and what comes next.

Last updated: 16 November 2026.

## Status

| # | Step | Status |
|---|---|---|
| 1 | Adapter + raw store for one platform; backfill one county council | Done (PRs 1, 3) |
| – | Site skeleton: fi/sv/en landing page reading the same database | Done (PRs 4, 5) |
| – | Site shows step 2 output (meetings, agenda items, possible votes); plain-document style | In review |
| 2 | Text extraction, item splitting, vote filter | Done, waiting for a run on real data |
| 3a | Automated vote extraction through an agent CLI (Codex on the ChatGPT plan), with validation, cache and provenance | In review |
| 3b | Hand-label 100 votes; benchmark backends and models; measure accuracy and vote density | Next |
| 4 | Go/no-go on vote density and accuracy | |
| 5 | Schema, roster import, loading | |
| 6 | Site pages, corrections channel | |
| 7 | Add remaining MVP bodies via config | |

## Decisions so far

These differ from, or narrow down, the target design in the stack doc.

- **Local first.** Everything runs on the person's own machine against one
  SQLite file, `data/vahti.sqlite`, with raw files under `data/raw/`. The
  VPS, Cloudflare R2 and Supabase in the stack doc are for later; nothing
  paid or hosted is set up yet, and none will be without asking first.
- **Fetches run locally.** The development sandbox cannot reach the
  publication sites, so code is tested against fixtures and the person runs
  `make backfill` and the step 2 commands on their machine.
- **Schema follows the stack doc** so that moving to Postgres in step 5 is a
  copy. Additions are recorded in `pipeline/raw_store.py` (`SCHEMA`).
- **Python with uv** (`pyproject.toml` + `uv.lock`), run through the
  Makefile. Every new command gets a Make target.
- **Site: plain HTML, CSS and TypeScript with npm.** No framework, no bundler
  (Astro was tried in PR 4 and replaced in PR 5). Node 22.18+ runs the build
  scripts directly and reads SQLite with `node:sqlite`.
- **Languages: Finnish first, then Swedish and English** (`/`, `/sv/`,
  `/en/`), with sv and en as dictionaries keyed like fi.
- **First source: Pirkanmaa wellbeing-county council**
  (`pirha-aluevaltuusto`, CloudNC), current term from 1 June 2025.
- **Site style: plain document**, after luka.ainias.net: default serif face,
  browser link colours, system colours for light and dark mode.
- **Branch names put the head noun first**: `claude/<noun>-<qualifier>`,
  e.g. `claude/extraction-step2`, `claude/site-items`.
- **Vote extraction runs through an agent CLI, not an API key.** The default
  backend is `codex exec` signed in with ChatGPT, so it uses the plan's Codex
  usage. API-key variables are removed from the CLI's environment and an
  API-key login is refused unless `--allow-api-key` is passed. Backends are
  pluggable (`codex`, `claude`, any `command`, and a no-model `rules`
  baseline); a local OpenAI-compatible server can be added as one more.
- **Step 3 output is staged.** `extracted_vote` and `extracted_ballot` hold
  model output, including votes that failed a check, and are replaced on
  re-runs. Validated votes are promoted into the shared `vote` and `ballot`
  tables (defined with the Eduskunta import, in another branch) in a
  later step, so a re-run never overwrites a human or source row.
- **pymupdf is pinned below 2.0.** Version 2 pulls in onnxruntime and numpy
  for layout analysis we don't need.

## Step 1: adapter and raw store (done)

CloudNC adapter (`pipeline/adapters/cloudnc.py`), polite HTTP client
(robots.txt, 1 request/second, contact in the User-Agent), sha256-keyed raw
store and the SQLite index (`organisation`, `body`, `meeting`, `document`,
`run_log`). `make backfill` collects the meeting page, the whole-minutes PDF,
every § page and every attachment. See the README for running it.

## Step 2: text extraction, item splitting, vote filter (done)

Runs offline on what step 1 collected. `make process` does all three stages;
each also has its own target. All stages are safe to re-run.

1. **Extract** (`pipeline/extract_text.py`, `make extract`). Reads the queue
   (`document.extracted_at IS NULL`) and writes `document_text` (one row per
   page) and `extraction` (status per document: `ok`, `empty`, `needs_ocr`,
   `unsupported`, `error`). HTML becomes one line per block with table cells
   tab-separated, minus navigation and the list of the meeting's other
   items. PDFs use the pymupdf text layer page by page. DOCX and TXT are read
   too; images and spreadsheets are `unsupported` for now.
   Scanned PDFs are marked `needs_ocr`; `make extract-ocr` retries them with
   a local Tesseract (`fin` and `swe` language data) if one is installed.
2. **Split** (`pipeline/split_items.py`, `make split`). One `agenda_item`
   per § and meeting. CloudNC already publishes each § as its own page, so
   those pages are used directly. The whole-minutes PDF is split on §
   headings as a fallback for any § without a page, and to record the PDF
   page each § starts on (`minutes_page`) for linking. The splitter ignores
   the table of contents, repeated page headers and law references such as
   "39 § mukaan". Rows are upserted, so ids stay stable.
3. **Filter** (`pipeline/filter_votes.py`, `make filter`). Sets
   `agenda_item.vote_candidate` when the item text or one of its attachments
   has wording that records a vote actually held: "äänestyksessä annettiin",
   "suoritetussa äänestyksessä", "äänestettiin", "jaa-ääniä", "äänin 52-27",
   "JAA 52", "omröstningen verkställdes", "med 52 röster mot 27", or a
   roll call of at least three lines ending in JAA / EI / TYHJÄ / POISSA.
   The first version matched any form of "äänest…" and a bare capital EI;
   on the real Pirha data that flagged the rules of procedure
   (hallintosääntö, which describes voting at length) and budget tables,
   and 11 of 13 candidates were hundreds of pages long. Matched terms
   (digits shown as N) and attachment ids are stored with the item.
   `make candidates` lists the flagged items.

What to check on the first real run:

- `make status` and `make candidates`: how many items are flagged per
  meeting. If the count is near zero, the item-page text cut or the filter
  is wrong; if it is near every item, the filter is too loose.
- How many documents end up `needs_ocr`. Vote lists that are signed scans
  will need Tesseract before step 3.
- The fixtures are hand-written, not saved pages. If CloudNC's real markup
  puts the item text somewhere the extractor drops, save one real item page
  into `tests/fixtures/cloudnc/` and adjust.

### Site view of step 2

The site lists every meeting with its agenda-item and possible-vote counts,
and has one page per meeting (`/meetings/{id}/`, also under `/sv/` and
`/en/`) with each § linked to its source page and minutes PDF page. Possible
votes are labelled as unchecked keyword matches. Run `make process` then
`make site-dev` to see real data.

## Step 3a: automated vote extraction (in review)

`make extract-votes` (`pipeline/extract_votes.py`, CLI `vahti-votes`) takes
every item with `vote_candidate = 1`, joins the item text with the text of the
attachments that matched the filter, and sends one prompt per item to a
backend (`pipeline/llm_backends.py`).

- **Contract.** `pipeline/config/vote_output.schema.json`: `{"votes": [...]}`,
  each vote in the shape of stack doc section 5. The same file is given to the
  CLI (`codex exec --output-schema`, `claude -p --json-schema`) and used to
  validate the reply, so the two cannot drift.
- **Checks** (`pipeline/vote_schema.py`), on every vote: ballots tally to the
  stated counts (rule 1); `source_quote` occurs verbatim in the input,
  ignoring whitespace (rule 3); each name appears once per vote, a stand-in
  for the roster match (rule 2) until step 5. A failure sets the vote to
  `needs_review` with the reasons.
- **Codex invocation.** `codex exec --ephemeral --skip-git-repo-check
  --sandbox read-only --cd <empty temp dir> --output-schema <file>
  --output-last-message <file> -` with the prompt on stdin. Checked against
  codex-cli 0.169.0's `--help`. `make votes-check` runs `codex login status`.
- **No double billing.** Every reply that parses is cached in `llm_cache`,
  keyed by backend, model, prompt version, schema and prompt. An item is
  skipped when its input hash and prompt version are unchanged; `--redo
  STATUS` or `--force` re-run it, and the cache still answers if nothing
  changed. Bad replies and errors are not cached.
- **Long items are cut, not skipped.** A document over 8,000 characters is
  reduced to its opening lines plus about 2,500 characters before and 3,000
  after each vote match, with `[…]` for the gaps. If that is still over
  40,000 characters (`--max-chars`) it goes out as several prompts and the
  votes are combined. The first version skipped anything over 60,000
  characters as `too_long`; changing the prompt version to `votes-v2`
  queues those items again automatically.
- **Dry run.** `make extract-votes-dry` counts calls, cache hits and prompt
  size; `ARGS="--dump-prompts DIR"` writes each prompt out for reading.
- **Provenance.** `vote_extraction` records, per item, the input hash, the
  documents sent, backend, model, prompt version and cache key; each
  `extracted_vote` carries backend, model, prompt version and cache key too,
  and links to the item, whose `document_id` is the source page.
- **Tested offline** with the step 2 fixtures, the `rules` backend and
  stand-in `codex` and `claude` executables. Not yet run against the real
  Codex CLI.

What to check on the first real run:

- `make filter` first, so the stricter filter decides the candidates, then
  `make extract-votes LIMIT=5`, `make votes` and
  `make votes-review`: are the counts and quotes right against the source
  links? How long is one call, and how much of the Codex allowance did five
  use?
- If many replies are `invalid_output`, look at `vote_extraction.error`; the
  reply is kept there.
- Whether reasoning effort can be lowered without losing accuracy
  (`ARGS="--backend-arg=-c --backend-arg=model_reasoning_effort=low"`).

### First real run (16 November 2026)

On the Pirha backfill (12 meetings, 200 items) nothing reached Codex. Three
bugs, found with the database the person uploaded:

- **Item text was the wrong part of the page.** CloudNC prints the heading
  as "§" and "33" on separate lines, so `item_body` missed it and cut from
  the "Käsitellyt asiat" list of the meeting's other items at the foot of the
  page, which repeats "§ 33 …". Many items were just that list, which is
  also what the site showed. Fixed: the heading may span lines, and the
  list is cut off. Re-run `make split` (or `make process`).
- **The filter flagged the wrong items** (see step 2). With the item text
  fixed, 30 of 200 items are candidates, 29 of them with CloudNC's
  "Äänestystulokset" block.
- **Board votes.** A council item page starts with the board's earlier
  handling ("Aikaisempi käsittely"), often with its own vote. That part is
  now left out of the prompt (`current_handling`), and the prompt names
  the body and date.

Also fixed: item links with a `#fragment` were collected as separate items
(440 of 682 item downloads). The extra rows already stored are ignored by
the splitter; new backfills fetch each page once.

With these fixes the `rules` backend alone reads 42 votes in 25 items, all
with ballots that tally to the stated counts and a verbatim quote. Codex
adds the question and what yes and no meant. A Codex dry run is 30 calls,
about 200,000 prompt characters (about 50,000 tokens).

## Step 3b: labelling and benchmark (next)

- Export the flagged items to `eval/` as JSONL (item text plus vote-list
  attachment text) and hand-label about 100 votes in the output contract.
- Compare backends on the labelled set: Codex, the `rules` baseline, and if
  wanted a local open-weights model behind an OpenAI-compatible server
  (llama.cpp or vLLM) added as a backend.
- Measure validation pass rate and accuracy per backend, and votes per
  representative per year from the candidate counts.
- Promote validated `extracted_vote` rows into `vote` and `ballot` once that
  schema has landed.

## Steps 4 to 7

- **4. Go/no-go.** Decide on vote density and accuracy from step 3.
- **5. Schema, roster, loading.** `party`, `person`, `term`, `seat`, `vote`,
  `ballot`, `correction`; seed `seat` from Ministry of Justice election
  results; load validated votes. Decide then whether to move from SQLite to
  Postgres (Supabase), which is a paid service at launch.
- **6. Site.** The routes in stack doc section 6, built from the same
  database, plus the corrections form.
- **7. More bodies.** New rows in `pipeline/config/sources.yaml`, and a Tweb
  adapter if any chosen body publishes there.

## Open items

- Legal check on keeping named votes after the source minutes' personal data
  is taken offline.
- Exact format of the Ministry of Justice election results used to seed `seat`.
- Whether Codex on the ChatGPT plan has enough allowance for a full backfill,
  or whether part of it should run on a local model. Metered API use is a
  paid service; ask first.
- Where scheduled collection runs once it leaves the person's machine
  (GitHub Actions cron or a small VPS).
