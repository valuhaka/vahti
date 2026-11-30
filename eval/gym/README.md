# Vote extraction gym

A set of agenda items that a person has read, with the votes each one really
records. `just gym` runs a backend over every case exactly as
`just votes extract` would (same cutting, same prompt, same checks) and
scores what comes back against the person's answer.

```sh
just gym                      # the free regex baseline (rules)
just gym run --backend codex  # Codex; replies are cached in data/gym-cache
just gym run --backend claude --model ...
just gym stored               # what the database already holds for each case; no calls
just gym list                 # every case, who read it, verified or draft
just gym check                # every case file is well formed
just gym export --sample 20   # 20 draft cases from the database, for a person to read
just gym export "https://pirha.cloudnc.fi/fi-FI/content/42836/..."
just gym label                # read and correct cases in the browser (below)
```

More flags go after the command (`just gym run --case two-votes`):
`--case two-votes` (only matching cases), `--kind real` (leave out the
synthetic ones), `--json data/gym-report.json` (the whole report as JSON),
`--fail-under 90` (exit 1 below 90 % of cases fully right), `--drafts`
(also score cases nobody has verified yet).

## What the report says

```
Cases fully right:   5/8 (62%)
Votes found:         6 of 7 expected, 6 predicted: precision 100%, recall 86%, F1 92%
Stated counts exact: 67% of matched votes
Ballots (name+vote): precision 100%, recall 100%, F1 100%
Yes/no meaning:      0% where labelled
Validation:          6 of 6 predicted votes pass the checks (100%)
  wrong but passed:  2  (these would be published)
  right but flagged: 0  (these would wait for review)
```

- **Cases fully right**: every vote found, none invented, all four stated
  counts exact and every ballot (name and choice) right.
- **Votes found**: a predicted vote is paired with an expected one when
  their counts, result sentence and ballots agree enough. Unpaired predicted
  votes are false positives; unpaired expected votes were missed.
- **Stated counts exact**: yes, no, blank and absent all as the document
  states them (null where it states nothing).
- **Ballots**: (name, choice) pairs over the paired votes. Names compare
  without case or word order, so "Virtanen Matti" equals "Matti Virtanen";
  "Virtanen Matti Juhani" does not.
- **Yes/no meaning**: what a JAA and an EI vote supported, where the case
  gives it; most words of the expected text must appear.
- **Wrong but passed**: the number that matters most. A vote that passes
  the validation checks is published, so these are the errors that reach
  the site. If it is above zero, the checks need another rule or the
  backend needs fixing.
- **Right but flagged**: correct votes the checks hold back for review.

The question text is never scored, since there is no single right wording.

## A case

```
eval/gym/cases/<case id>/
  case.json   what the item is, who read it, and the votes it records
  item.txt    the agenda item text (agenda_item.text)
  att-1.txt   attachments that go in the prompt (a vote list), if any
```

```json
{
  "id": "pirha-2025-11-03-s104",
  "kind": "real",
  "source": {
    "organisation": "Pirkanmaan hyvinvointialue",
    "body": "Aluevaltuusto",
    "held_on": "2025-11-03",
    "title": "§ 104 Investointisuunnitelman täydentäminen",
    "url": "https://pirha.cloudnc.fi/fi-FI/content/39450/14583",
    "agenda_item_id": 1234
  },
  "documents": [
    {"file": "item.txt", "url": "https://..."},
    {"file": "att-1.txt", "title": "Äänestysluettelo", "url": "https://..."}
  ],
  "label": {"status": "verified", "by": "ÄH", "on": "2026-11-23", "notes": ""},
  "expected": {"votes": [
    {
      "question": "Investointisuunnitelman täydentäminen",
      "yes_means": "pohjaehdotus",
      "no_means": "Virtasen muutosehdotus",
      "stated_counts": {"yes": 52, "no": 27, "blank": 0, "absent": 0},
      "ballots": [{"name": "Virtanen Matti", "choice": "yes"}],
      "source_quote": "JAA 52, EI 27, tyhjiä 0, poissa 0."
    }
  ]}
}
```

`expected` has the same shape as the extraction output
(`pipeline/config/vote_output.schema.json`), so a case can be checked with
the same code.

## Reading a case (labelling)

1. `just gym export --sample 20` writes 20 draft cases, spread over the councils,
   from vote-candidate items in the database. Each is prefilled with the
   votes the pipeline stored for that item (or with the rules baseline's
   reading), so you correct rather than type.
2. Open `source.url` (the page on the council's site) next to `case.json`.
   Read the whole item, including the vote list attachment. Do not trust
   the prefill.
3. Fix `expected.votes`:
   - One entry per vote **this body held at this meeting**. A board vote
     quoted under "Aikaisempi käsittely" is not one. A proposal that fell
     without support, or a unanimous decision, is not one. An item with
     no vote has `"votes": []`; those cases matter too.
   - `stated_counts` as the document writes them; null for a total it does
     not give. Do not add up the names.
   - `ballots`: every named vote, with the name as printed. Empty if the
     document lists no names. Each may carry `person`: the `uuid` of the
     person the name stands for, or null.
   - `yes_means` / `no_means`: the proposal a JAA / EI vote supported, or
     null to leave it unscored.
   - `source_quote`: the sentence or line stating the result, copied
     exactly from `item.txt` or an attachment.
4. Set `label.status` to `verified`, `label.by` to your initials and
   `label.on` to the date. Add anything odd to `label.notes` (for example
   "the minutes state 52 yes but list 51 names").
5. `just gym check` warns when an expected vote would itself fail a
   validation check (counts that do not match the names, a quote not in
   the text). That is fine when the document really says so; note it.

### In the browser: `just gym label`

`just gym label` starts a small page at http://127.0.0.1:8765 (`PORT=` to
change it; it listens on this machine only) and opens it. It does steps 2
to 4 above with the keyboard: the item text and attachments on the left,
with the vote words, the current vote's quote and its named ballots
highlighted; the prefilled votes on the right, checked as you type (the
same checks as `just gym check`, and the name tally beside each stated
count). Press `?` on the page for every key. The usual round:

1. Type your initials once at the top (the browser remembers them).
2. Compare the votes with the text. Fix a ballot with `↓`/`↑` and
   `y` `n` `b` `a`. Select text in the source and press `q` for the quote,
   `c` for the counts, `t` / `+` / `-` for the question and what yes and
   no meant, or `Y` `N` `B` `A` to add the selected names as ballots.
   `v` adds a vote (from a selected result sentence), `X X` deletes one,
   `0 0` says the item has no vote.
3. `Ctrl+Enter` accepts: status verified, your initials and today's
   date, saved, and on to the next draft. `s` saves without verifying.

With a database (`just pipeline`), "Fetch drafts" runs `just gym export`
for more cases, and each ballot gets a person column: the person of that
council the name matches, as the pipeline links ballots. A dashed box
marks a match the page made by name; check it, or pick another person.
The saved ballot has `"person": "<person.uuid>"` (or null), so cases
stay usable when votes are linked to people. A case written by hand
can leave `person` out.

If the item text in `item.txt` is wrong (cut short, the wrong part of the
page), that is a step 2 bug: note it in `label.notes` and keep the case,
since the gym should show it.

## The cases here now

The eight `synthetic-*` cases are made up. They are written in the shapes
seen in CloudNC, Dynasty and whole-minutes PDFs, with fictional names, to
test the gym itself and a few known traps: two votes in one item, a board
vote quoted in a council item, a proposal that fell, a roll call in an
attachment, Swedish wording, blank and absent counts in an "äänin"
sentence. Their answers are known by construction.

They are not a benchmark. Real cases from `just gym export`, read by a
person, are: aim for about 100 votes over the councils, Finnish and
Swedish, and include items without a vote. `just gym run --kind real` scores only
those.
