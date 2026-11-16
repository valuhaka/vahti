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

`scripts/build.ts` opens the database once, renders one page per language
with plain template functions, and writes:

```
dist/
  index.html          Finnish
  sv/index.html       Swedish
  en/index.html       English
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
  render/       html.ts (escaping tagged template), layout.ts, home.ts
  client/       browser code, vanilla TypeScript (table-sort.ts)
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
postgres.ts  postgres.js, for Supabase later
queries.ts   every query the site runs
types.ts     row types
```

`VAHTI_DATABASE_URL` is either a SQLite path (optionally `sqlite:`-prefixed)
or a `postgres://` URL. Unset, it is `../data/vahti.sqlite`, where the
backfill writes. Queries use `?` placeholders and SQL both engines accept;
the Postgres driver rewrites the placeholders.

The landing page shows the latest votes with `vote.status = 'valid'`. The
`vote` and `agenda_item` tables arrive with build step 5, so until then the
list is empty and only the counts of collected organisations, bodies,
meetings and documents appear.
