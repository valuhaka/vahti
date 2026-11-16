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
| 3 | Hand-label 100 votes; local inference server; benchmark models; measure accuracy and vote density | Next |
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
   matches `äänest…`, `äänin`, `omröst…`, `röstade`, `röster`, or `JAA` / `EI`
   in capitals. Tuned for recall: a false positive costs one LLM call, a
   miss loses a vote. Matched terms and attachment ids are stored with the
   item. `make candidates` lists the flagged items.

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

## Step 3: labelling and model benchmark (next)

- Export the flagged items to `eval/` as JSONL (item text plus vote-list
  attachment text) and hand-label about 100 votes in the output contract of
  stack doc section 5.
- Run an OpenAI-compatible local server on the GPU machine (llama.cpp or
  vLLM) and benchmark two or three open-weights models on the labelled set,
  with schema-constrained JSON output.
- Implement the three validation rules from stack doc section 5. Rule 2
  (roster check) needs the roster; until step 5 it can only check that names
  repeat consistently across a meeting.
- Measure: validation pass rate per model, and votes per representative per
  year from the candidate counts.
- Using a frontier API for labelling or escalation costs money (budget doc:
  5 to 15 € one-time); ask before setting it up.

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
- Local model choice, after step 3. If no local model passes, fall back to a
  hosted model for all extraction (a paid service; ask first).
- Where scheduled collection runs once it leaves the person's machine
  (GitHub Actions cron or a small VPS).
