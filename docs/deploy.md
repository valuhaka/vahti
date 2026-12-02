# Deploying Vahti: Supabase and Cloudflare

How the public site is hosted, and the steps only you can do (accounts,
keys, DNS). Everything else is in the repository.

## How it fits together

```
your machine                     GitHub Actions                 Cloudflare
-------------                    --------------                 ----------
just pipeline             ─┐     pipeline.yml (optional,        Worker "vahti"
just votes extract (Codex) ├──►  daily: backfill + step 2) ──┐  serving site/dist
just site publish ─────────┘            │                     │   as static files
        │                               ▼                     │        ▲
        ▼                        deploy.yml: build site/ ─────┴────────┘
   Supabase Postgres  ◄──────────  from the database (read-only role),
   (VAHTI_DATABASE_URL)            then `wrangler deploy`
```

- **Supabase** holds the data. The pipeline writes to it with the
  `postgres` user; the site build reads it with a read-only role.
- **Cloudflare** serves the built site as static files (Workers static
  assets, configured in `site/wrangler.jsonc`). Most meeting and
  representative pages are not files but are rendered on request by a small
  Worker (`site/src/worker.ts`) from JSON files the build writes
  (`dist/_pages/`), to stay under Cloudflare's 20,000 files per deploy
  (docs/storage.md). The Worker reads only those files; the database is
  never reachable from the public site. `wrangler.jsonc` sets the
  `assets_navigation_has_no_effect` compatibility flag: without it a
  browser opening such a page (a navigation request) skips the Worker and
  gets the 404 page, though `curl` gets the page.
- **GitHub Actions** builds and deploys (`.github/workflows/deploy.yml`):
  after a site change on `master`, after a pipeline run, once a day, and on
  demand with `just site publish`. A build that cannot reach the database,
  or finds no meetings, fails instead of publishing an empty site.
- **Secrets** live only in GitHub (and in your own shell). Nothing secret
  is in the repository; `.env` files and `.wrangler/` are git-ignored.

## 1. Supabase project

1. Sign up at supabase.com and create a project. Pick an EU region
   (Stockholm, `eu-north-1`, is closest). Save the database password in
   your password manager; you need it below.
2. In the project, press **Connect** and copy the **Session pooler**
   connection string (port 5432). The direct connection is IPv6 only and
   does not work from GitHub Actions or most home networks. Put it, with
   the password filled in, in `.env.supabase`:

   ```sh
   cp .env.supabase.example .env.supabase   # git-ignored; edit VAHTI_DATABASE_URL
   ```

   Then prefix any command with `just prod` to run it against Supabase:
   `just prod db migrate`, `just prod pipeline`. The string is set for that
   one command only, so `.env` stays your local default and nothing else
   on your machine reaches production by accident. `just prod` refuses to
   run without the file or with a local URL, and prints only the host,
   never the password. Keep the string out of `.env` and your shell
   profile (`.zshrc` and the like), which end up in backups and point every
   shell at production.

   To keep the password out of plain files altogether, store the string in
   1Password and write a reference instead,
   `VAHTI_DATABASE_URL=op://<vault>/<item>/<field>`: `just prod` then runs
   the command under `op run` (the 1Password CLI, `brew install
   1password-cli`), which also masks the value in the output.
   `VAHTI_PROD_ENV=<file>` uses another file.
3. Create the tables and load your current data:

   ```sh
   just prod db migrate     # supabase/migrations/ -> the project
   just prod db push        # one-off: your local Postgres (just db up) -> Supabase
   # or, if your data is still in the SQLite file:
   just prod db import      # one-off: data/vahti.sqlite -> Supabase
   just prod status         # reads Supabase
   ```

   `just db push` reads the local database at
   `postgresql://postgres:postgres@localhost:54322/postgres`, so start it
   first (`just db up`). Both copy every Vahti table with its ids and
   refuse a target that already has rows; `--replace` empties it
   first.

   To replace a production database that already has data with your local
   one (say after a long backfill run locally):

   ```sh
   just prod db backup         # production -> local database vahti_backup
   just prod db push-check     # what production has that local lacks
   just prod db push-replace   # replace production with the local database
   just prod status
   ```

   `push replace` matches rows by what they are (a meeting by its URL, a
   document by URL and hash, a person by uuid) and stops, changing
   nothing, if production has any the local database lacks;
   `--force` replaces anyway. LLM replies only production has are
   kept. It runs in one transaction. `just prod db restore` copies
   `vahti_backup` back.
4. Create the site's read-only login:

   ```sh
   just prod db site-role
   ```

   It refuses a local database, whose string would be useless for the
   deploy.
   It prints a connection string for the user `vahti_site.<ref>`, which can
   read only the published tables (organisation, body, meeting, document,
   agenda_item, vote, roster, roster_member, the people tables, and the
   ballot view). Store it as the GitHub secret
   `VAHTI_SITE_DATABASE_URL` (step 3). Running it again sets a new
   password; `VAHTI_SITE_DB_PASSWORD=...` chooses the password yourself.
5. Optional, recommended: the site does not use Supabase's REST API.
   The published tables are readable through it with the public anon key
   (row level security allows reads only), which is harmless since the
   same data is on the site, but if you want it closed, turn off the Data
   API in **Project Settings > Data API**.

From now on any `just` command runs against Supabase with `just prod` in
front: `just prod collect`, `just prod process`, `just prod votes extract`,
`just prod doctor` (which database it reaches), and so on. Without it they
use `.env`, your local database.

On the free plan Supabase pauses a project after a week with no activity.
The daily deploy reads the database, which should keep it awake; if it is
ever paused, restore it from the dashboard.

## 2. Cloudflare

1. Sign up at cloudflare.com. Open **Workers & Pages** once and pick your
   `workers.dev` subdomain when asked.
2. Copy your **Account ID** (on the Workers & Pages overview, or the
   account home page, right-hand side).
3. **My Profile > API Tokens > Create Token**, template **Edit Cloudflare
   Workers**. Set Account Resources to your account and Zone Resources to
   `havain.org`. Copy the token; it is shown once. If a deploy later fails
   on the domain with a permissions error, edit the token and add
   **Zone > DNS > Edit** for `havain.org`.

The first deploy creates the Worker `vahti`, served at `https://havain.org`
and at `https://vahti.<your-subdomain>.workers.dev`.

Do not connect the GitHub repository to the Worker in Cloudflare
(Workers & Pages > vahti > Settings > Build). Deploys go through GitHub
Actions (`deploy.yml`), which has the database secret; Cloudflare's own
Git builds would run without it and fail. If it is connected, use
**Disconnect** there.

### The domain: havain.org

`site/wrangler.jsonc` routes `havain.org` to the Worker as a custom domain.
The deploy creates the DNS record and the certificate itself, but only if
the domain is already an active zone in the same Cloudflare account, so
before the first deploy:

1. **Add a domain** in Cloudflare, `havain.org`, free plan. If the
   registrar is not Cloudflare, change the domain's nameservers at the
   registrar to the two Cloudflare shows, and wait until Cloudflare says
   the domain is active (minutes to a few hours).
2. Remove any existing `A`, `AAAA` or `CNAME` record for `havain.org`
   itself (the apex) in Cloudflare's DNS tab, for example one the import
   copied from the old host; a custom domain cannot be added over one.
   Mail records (`MX`, `TXT`) can stay.
3. Optional: send `www.havain.org` to the site. In DNS add a proxied
   `CNAME www -> havain.org`, then **Rules > Redirect Rules > Create**,
   template "Redirect from WWW to root", status 301.

4. Send plain http to https: **SSL/TLS > Edge Certificates > Always Use
   HTTPS**, on. Cloudflare answers `http://havain.org/...` itself, so a
   visitor who types the address or follows an old http link lands on
   https. Static files never reach the Worker, so this setting is what
   redirects them; the Worker redirects only its own rendered pages. Every
   https response also carries `Strict-Transport-Security` (a year, from
   `dist/_headers` and the Worker), so a browser that has visited once asks
   for https by itself after that. Leave **SSL/TLS > Overview** on Full or
   Full (strict); Flexible is for an http origin and the Worker has none.

Once `https://havain.org` works, set `"workers_dev": false` in
`site/wrangler.jsonc` so the site has one address.

## 3. GitHub secrets

The deploy workflow runs from `master`, so it works once this branch is
merged. To go live before that, deploy from your machine: `npx wrangler
login`, then `just site deploy` (step 4).

In the repository, **Settings > Secrets and variables > Actions > New
repository secret**:

| Secret | Value | Used by |
|---|---|---|
| `VAHTI_SITE_DATABASE_URL` | From `just db site-role` | deploy |
| `CLOUDFLARE_API_TOKEN` | The token from step 2 | deploy |
| `CLOUDFLARE_ACCOUNT_ID` | The account id from step 2 | deploy |
| `VAHTI_DATABASE_URL` | The session pooler string (writing user) | pipeline, only if you turn it on |
| `VAHTI_CONTACT` | The address that goes in the User-Agent | pipeline, only if you turn it on |

Then run the first deploy: **Actions > deploy > Run workflow**, or
`just site publish` (needs the GitHub CLI: `brew install gh`,
`gh auth login`). Until the three deploy secrets are set, the daily deploy
skips itself with a notice instead of failing.

## 4. Updating the site

To collect or extract on your machine straight into Supabase:

```sh
PUBLISH=1 just prod pipeline   # collect, step 2, step 3 (Codex), then rebuild and deploy
```

or the steps one by one: `just prod collect`, `just prod process`,
`just prod votes extract`, `just site publish`.

The daily deploy picks the changes up anyway; `just site publish` just
does it now. To deploy straight from your machine instead, without
GitHub: `npx wrangler login` once, then `just site deploy` (builds from
`VAHTI_DATABASE_URL` and uploads).

## 5. Scheduled collection in GitHub Actions (optional)

`.github/workflows/pipeline.yml` runs the backfill of every enabled source
and step 2 against Supabase, then triggers a deploy. Vote extraction
(step 3, Codex) stays on your machine; new vote candidates wait in the
database until you run `just votes extract`.

- Try it once: **Actions > pipeline > Run workflow** (optionally with a
  few source ids).
- Daily: add the repository **variable** (not secret)
  `VAHTI_PIPELINE_SCHEDULE` = `on` under Settings > Secrets and variables >
  Actions > Variables. It runs at 04:15 UTC.
- Raw files are kept between runs only in the Actions cache (`data/raw`,
  dropped after 7 days unused or past 10 GB). Text is extracted in the
  same run, so the database has everything the site and step 3 need, but
  documents first fetched in Actions are not on your machine:
  `just process ocr` or `--redo ...` for them would report
  missing files. Keeping raw files in Cloudflare R2, as the stack doc
  plans, is the fix if that matters.
- Actions minutes: the repository is private, so runs count against the
  free 2,000 minutes a month. A deploy takes about two minutes; a daily
  collection over all counties is likely 10 to 30.
- No OCR in Actions; scanned PDFs stay `needs_ocr` until you run
  `just process ocr` on your machine with the raw files.

## Before sharing the link

- The representative pages (`/edustajat/`) are still the hand-written
  mock-up of one MP with placeholder links (`site/src/sample/people.ts`).
  Decide whether to publish them before step 5 or hide them.
- Look over the live site once in all three languages, and try a wrong
  address: each language has its own 404 page.

## Secrets checklist

- Never commit a connection string, token or password. `git grep -n
  "pooler.supabase.com"` should find only placeholders like `<password>`.
- If one leaks: reset the database password (Supabase, Project Settings >
  Database) or the site role (`just db site-role`), roll the Cloudflare
  token, and update the GitHub secrets.

## When the deploy fails at "Build from the database"

The log line `[vahti] database unavailable (postgres): ...` names the error
and the host it tried (never the password). The usual causes:

| Error | Cause | Fix |
|---|---|---|
| `ENETUNREACH` / `ENOTFOUND` with `db.<ref>.supabase.co` | The direct connection, which is IPv6 only; GitHub runners have no IPv6 | Use the **Session pooler** string (`...pooler.supabase.com:5432`) |
| `Tenant or user not found` | On the pooler the user must be `<role>.<project-ref>` | Use the string `just db site-role` prints, as is |
| `password authentication failed` | Wrong password, or special characters not URL-encoded | Run `just db site-role` again and store the new string |
| `permission denied for table ...` | The site role predates a migration | `just db migrate`, then deploy again |

Store the secret without quotes or a trailing newline.
