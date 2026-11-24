# Database storage and SQL review, 24 November 2026

## Where the storage goes

There was no copy of the production database to measure, so these numbers
come from a **model**: a local Postgres 16 with the current migrations,
filled with generated rows at the real row counts from the audit
(830 meetings, 24,555 agenda items, 4,815 votes, 718,000 ballots, 1,385
people) and realistic value lengths. The ballot, vote, agenda item and
people numbers should be close. The document and text numbers rest on
guesses, because nothing records how many documents and pages the full
backfill stored: about 450 Eduskunta sessions (one `vote_data` document per
vote, no text) and 380 county meetings with about 60 documents and 300 text
pages of about 2,000 characters each.

For the real numbers run `make prod db size` (or `make db size` locally).
It prints the same tables from the database itself and only reads.

### By table

| Table | Rows | Size | Share | Of which indexes |
|---|---:|---:|---:|---:|
| `document_text` (extracted page text) | 112,000 | 161 MB | 43% | 2% |
| `ballot` (named ballots) | 718,000 | 117 MB | 31% | 50% |
| `agenda_item` (item text) | 24,555 | 60 MB | 16% | 3% |
| `document` (one row per fetched file) | 26,000 | 21 MB | 6% | 51% |
| `llm_cache` (model replies) | 4,000 | 8 MB | 2% | 6% |
| `extraction`, `vote`, `vote_extraction` | 39,000 | 6 MB | 2% | |
| people tables, `meeting`, `organisation`, `body`, `run_log` | | 1 MB | under 1% | |
| **Total** | | **about 375 MB** | 100% | 20% |

### By kind of data

| Kind | Size | Share |
|---|---:|---:|
| Extracted text of attachments | 98 MB | 26% |
| Item text on agenda items (county items) | 47 MB, plus row overhead | 16% |
| Named ballots: rows | 58 MB | 16% |
| Named ballots: indexes | 59 MB | 16% |
| Extracted text of whole minutes PDFs | 28 MB | 7% |
| Extracted text of item pages | 19 MB | 5% |
| Document metadata (URLs, hashes, keys) and its indexes | 21 MB | 6% |
| LLM reply cache | 8 MB | 2% |
| Per-page row overhead of the text table | 16 MB | 4% |
| Everything else | 7 MB | 2% |

Raw files (PDFs, HTML, the Eduskunta JSON) are not in the database; they
are in the raw store (`data/raw`, the Actions cache, later R2).

What this says: **text is about 60% of the database** and the site reads
none of `document_text`; **ballots are about 30%**, half of it indexes.
Everything that makes up the published votes (meetings, votes, people) is
under 3%.

## Is the SQL smart?

Mostly yes. The schema is normalised where it matters, every published
table has row level security, the site reads with a read-only role, and
since PR 38 the site build reads each table in one grouped pass instead of
one query per meeting. The choices that look odd for Postgres (dates as ISO
text, JSON lists as text, 0/1 flags) are deliberate, to keep one schema for
SQLite and Postgres, and cost little here: the big tables have no dates.

Findings, most useful first.

1. **Two indexes nothing needs (fixed in this change).** `ballot_vote` is
   `ballot(vote_id)`, which the `UNIQUE (vote_id, name)` index already
   covers. `document_url` is `document(source_url)`, but every lookup by
   URL also gives `meeting_id`, which the `UNIQUE (meeting_id, source_url,
   sha256)` index covers, and the `LIKE '%…'` searches cannot use it.
   Dropping both saves about 8 MB in the model (2% of the database, 4% of
   ballots, 30% of `document`'s indexes) and makes every ballot write and
   `make people update` cheaper, since `person_id` updates touch every
   ballot index.
2. **Watch the size limit.** About 375 MB is close to the 500 MB of
   Supabase's free plan, which the budget assumes for the prototype. Text
   grows with every county meeting collected; ballots grow mostly with
   Eduskunta (199 per vote). Check with `make prod db size`.
3. **`document_text` is the biggest table and only the pipeline reads it**
   (vote filter, vote extraction, `explain`). It has to stay while the raw
   files live only in the Actions cache. Once they are in R2, text of
   attachments that never matched a vote term could be dropped and
   re-extracted on demand, which would remove most of the 26% above.
   Storing one row per document instead of per page saves about a fifth
   (tested: 161 MB to 124 MB, because long values get compressed out of
   line), but is not worth the code change on its own.
4. **Item text is stored twice.** `agenda_item.text` is cut from the same
   pages as `document_text`. The site needs it and it is 16%, so keep it;
   just note it when estimating growth.
5. **No CHECK constraints on code columns.** `ballot.choice`,
   `vote.status`, `document.kind` and similar are free text checked only in
   Python. A `CHECK (choice IN ('yes','no','blank','absent'))` costs
   nothing and stops a typo reaching the site. Worth adding after checking
   the production values.
6. **`ballot.person_id` has no foreign key** to `person`. Merges and
   deletes in `people.py` keep it right today, but a constraint
   (`ON DELETE SET NULL`) would make that guaranteed.
7. **Unindexed foreign keys on small tables:** `agenda_item.document_id`,
   `agenda_item.minutes_document_id`, `meeting.body_id`. Only deletes and
   `explain` use them; not needed at this size.
8. **`llm_cache` keeps replies for every prompt version.** Small now (2%),
   but it grows with each prompt change. Old versions can be deleted when a
   new one is settled.
9. **The ballot table's biggest index is `UNIQUE (vote_id, name)`** (28 MB,
   a quarter of the table). It guards against duplicate names in a vote,
   which is worth its cost. A later option is a `(vote_id, ordinal)` key
   in place of `id`, which would drop the 15 MB primary key, but that
   touches every ballot query; not recommended now.

The site HTML (about 850 MB) is not a database question: the build now
reads everything in a few queries, and the size comes from rendering every
ballot on meeting, person and party pages in three languages.
