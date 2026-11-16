# Vahti site

Plain HTML, CSS and TypeScript, managed with npm. No framework and no
bundler. Needs Node 22.18 or newer: Node runs the TypeScript build scripts
directly (type stripping) and reads SQLite with the built-in `node:sqlite`.

```sh
make site-setup     # npm ci
make site-dev       # build, serve http://localhost:4321, rebuild on changes
make site-build     # static pages in site/dist
make site-check     # tsc + node --test
```

Runtime dependency: `postgres` (only loaded when `VAHTI_DATABASE_URL` is a
Postgres URL). Dev dependencies: `typescript`, `@types/node`.

## How it builds

`scripts/build.ts` opens the database once, renders the pages for each language
with plain template functions, and writes:

```
dist/
  index.html          Finnish
  sv/index.html       Swedish
  en/index.html       English
  parliament/, wellbeing-counties/, municipalities/
                      one page per level (and under sv/, en/)
  {region}/           one page per region, e.g. pirha/ (and under sv/, en/)
  meetings/{id}/      one page per meeting (and under sv/, en/)
  person/             representatives index, and person/{slug}/ per person
  assets/style.css    copied from static/
  assets/*.js         compiled from src/client/ by tsc
```

With no database the pages still build and say that no results are
available.

```
scripts/
  build.ts      the build
  serve.ts      local static server for dist/ (not used in production)
  dev.ts        build + serve; `npm run dev` restarts it on changes
src/
  render/       html.ts (escaping tagged template), layout.ts, home.ts, meeting.ts
  client/       browser code, vanilla TypeScript (table-sort.ts, item-filter.ts)
  i18n/         dictionaries
  db/           SQL data layer
static/         CSS and other files copied as-is
tests/          node --test
```

Build-time code runs straight under Node, so it may only use TypeScript
syntax that can be erased (no enums, namespaces or constructor parameter
properties); `tsc` enforces this with `erasableSyntaxOnly`. Imports use the
`.ts` extension.

## Languages

Finnish, Swedish, English, in that order. Finnish is served at `/`, Swedish
at `/sv/`, English at `/en/`.

```
src/i18n/
  locales.ts   locale list and order, names, Intl tags
  fi.ts        Finnish strings: the source of truth
  sv.ts        Swedish, same keys as fi.ts
  en.ts        English, same keys as fi.ts
  index.ts     getDictionary(), localisedName(), date and number formatting
```

To add a string, add it to `fi.ts` under the section it belongs to, then to
`sv.ts` and `en.ts`. The other dictionaries are typed from `fi.ts`, so a
missing or extra key fails `npm run check`, and `tests/i18n.test.ts` checks
the same at runtime.

Names stored in the database (`name_fi`, `name_sv`) are picked with
`localisedName()`: Swedish where present, otherwise Finnish. The schema has
no English names, so English shows the Finnish name.

## Data

`src/db/` is a read-only data layer over the pipeline's store:

```
client.ts    SqlClient interface; openDatabase() picks a driver from VAHTI_DATABASE_URL
sqlite.ts    node:sqlite, read-only
postgres.ts  postgres.js, for Supabase
queries.ts   every query the site runs
types.ts     row types
```

`VAHTI_DATABASE_URL` is either a SQLite path (optionally `sqlite:`-prefixed)
or a `postgres://` URL. Unset, it is `../data/vahti.sqlite`, where the
backfill writes. Queries use `?` placeholders and SQL both engines accept;
the Postgres driver rewrites the placeholders. Tables the pipeline has not
created yet are skipped, so the site builds at every stage.

## Pages

| Path (fi; sv and en under `/sv/`, `/en/`) | Content |
|---|---|
| `/` | A small hero (title, intro, region drop-down, counts of meetings, agenda items, possible votes and votes), then the 30 latest votes with their yes/no/blank/absent counts, each linking to the vote on its meeting page, then every collected meeting with its number of agenda items, possible votes and votes |
| `/parliament/`, `/wellbeing-counties/`, `/municipalities/` | The same page for one level (Eduskunta, Sote-alueet, Kunnat); a level with no regions yet says its data is coming |
| `/{region}/` | The same page for one region (organisation), e.g. `/pirha/`; the region drop-down in the hero links these |
| `/person/`, `/person/{slug}/` | Representatives. For now a mock-up: one sample profile (Petteri Orpo) from `src/sample/people.ts`, with party, contact links, roles, figures (votes, attendance, agreement with the party majority) and a filterable votes list that is empty until votes are loaded. The data it needs is listed in docs/plan.md, "Representative page" |
| `/meetings/{id}/` | The meeting's votes with their counts, then its agenda items (§) in order, each with a link to its page on the publisher's site and to the page of the minutes PDF where it starts, its votes (what yes and no meant, counts, result, quote from the minutes, named ballots by choice; votes that failed a check are marked "to check"), the item text, and a "possible vote" flag with the matched keywords when no vote was found |

The meeting pages come from build step 2 (`make process` in the repo root).
Before that has run, the meetings are listed with zero items. Possible votes
are keyword matches, not checked results, and the pages say so. "Show only
possible votes" on a meeting page is a small progressive enhancement
(`src/client/item-filter.ts`).

The latest-votes table shows rows with `vote.status = 'valid'`. The `vote`
table arrives with build step 5, so until then it says no results are
published.

## Regions

Each row of `organisation` is a region: it gets a page at its `slug` and an
entry in the drop-down, so a new municipality or county appears once the
pipeline has collected it, with no site change. "All regions" (the home
page) is added to the drop-down once there is more than one. The drop-down
opens the chosen page with a few lines of `src/client/region-select.ts`;
without JavaScript the same choices are shown as links. The build stops if
a slug clashes with another path (`meetings`, `assets`, `sv`, `en`, `fi`).

## Levels

The site covers three levels, in this order: Eduskunta, sote-alueet
(wellbeing services counties) and kunnat (municipalities). `src/levels.ts`
maps `organisation.kind` to a level: `parliament`, `county` and
`municipality`. Tabs at the top of the hero link the level pages; the
current one is underlined, and a level with no regions yet is marked
"coming soon" and its page shows only that notice.

The drop-down follows the page: on the home page it groups every region by
level, and on a level or region page it lists that level's regions, with
"All <level>" first once the level has more than one. Level URL segments
are reserved, so no region slug can take them.

## Style

After luka.ainias.net, from the CSS of that site: light Helvetica body
text, Georgia headings and navigation, one centred 600px column (800px for
tables), thin rules, and agenda items as bordered cards with a soft shadow.
The header has the languages on the left, the menu in the middle and a
day / night toggle on the right; on narrow screens they stack.

Night mode is the `night-mode` class on `<html>`. A small inline script in
the head sets it before the first paint from the saved choice or the system
setting, and `src/client/theme.ts` wires the toggle and remembers the choice.
Without JavaScript the toggle stays hidden and the page follows the system
setting. All styling is in `static/style.css`.
