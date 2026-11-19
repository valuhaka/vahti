# Deploying Vahti: Supabase and Cloudflare

How the public site is hosted, and the steps only you can do (accounts,
keys, DNS). Everything else is in the repository.

## How it fits together

```
your machine                     GitHub Actions                 Cloudflare
-------------                    --------------                 ----------
make pipeline             ─┐     pipeline.yml (optional,        Worker "vahti"
make votes extract (Codex) ├──►  daily: backfill + step 2) ──┐  serving site/dist
make site publish ─────────┘            │                     │   as static files
        │                               ▼                     │        ▲
        ▼                        deploy.yml: build site/ ─────┴────────┘
   Supabase Postgres  ◄──────────  from the database (read-only role),
   (VAHTI_DATABASE_URL)            then `wrangler deploy`
```

- **Supabase** holds the data. The pipeline writes to it with the
  `postgres` user; the site build reads it with a read-only role.
- **Cloudflare** serves the built site as static files (Workers static
  assets, configured in `site/wrangler.jsonc`). There is no server code and
  the database is never reachable from the public site.
- **GitHub Actions** builds and deploys (`.github/workflows/deploy.yml`):
  after a site change on `master`, after a pipeline run, once a day, and on
  demand with `make site publish`. A build that cannot reach the database,
  or finds no meetings, fails instead of publishing an empty site.
- **Secrets** live only in GitHub (and in your own shell). Nothing secret
  is in the repository; `.env` files and `.wrangler/` are git-ignored.

## 1. Supabase project

1. Sign up at supabase.com and create a project. Pick an EU region
   (Stockholm, `eu-north-1`, is closest). Save the database password in
   your password manager; you need it below.
2. In the project, press **Connect** and copy the **Session pooler**
   connection string (port 5432). The direct connection is IPv6 only and
   does not work from GitHub Actions or most home networks. Fill in the
   password:

   ```sh
   export VAHTI_DATABASE_URL='postgresql://postgres.<ref>:<password>@aws-0-eu-north-1.pooler.supabase.com:5432/postgres'
   ```

   Keep this out of the repository. A shell profile, a password manager
   CLI or `direnv` with a git-ignored `.envrc` all work.
3. Create the tables and load your current data:

   ```sh
   make db migrate          # supabase/migrations/ -> the project
   make db import           # one-off: copies data/vahti.sqlite into it
   make status              # now reads Supabase
   ```

   If you have been on the local Postgres from `make db up` instead of the
   SQLite file, dump and restore it, or ask for an import from Postgres.
4. Create the site's read-only login:

   ```sh
   make db site role
   ```

   It prints a connection string for the user `vahti_site.<ref>`, which can
   read only the published tables (organisation, body, meeting, document,
   agenda_item, vote, ballot). Store it as the GitHub secret
   `VAHTI_SITE_DATABASE_URL` (step 3). Running it again sets a new
   password; `VAHTI_SITE_DB_PASSWORD=...` chooses the password yourself.
5. Optional, recommended: the site does not use Supabase's REST API.
   The published tables are readable through it with the public anon key
   (row level security allows reads only), which is harmless since the
   same data is on the site, but if you want it closed, turn off the Data
   API in **Project Settings > Data API**.

From now on every `make` target on your machine uses Supabase while
`VAHTI_DATABASE_URL` is set (in your shell or in `.env`, which every `make`
command reads; `make doctor` shows which database it reaches): `make collect`, `make process`,
`make votes extract`, and so on. Unset it to go back to the local file.

On the free plan Supabase pauses a project after a week with no activity.
The daily deploy reads the database, which should keep it awake; if it is
ever paused, restore it from the dashboard.

## 2. Cloudflare

1. Sign up at cloudflare.com. Open **Workers & Pages** once and pick your
   `workers.dev` subdomain when asked.
2. Copy your **Account ID** (on the Workers & Pages overview, or the
   account home page, right-hand side).
3. **My Profile > API Tokens > Create Token**, template **Edit Cloudflare
   Workers**. Limit it to your account (and to your zone, if you add a
   domain later). Copy the token; it is shown once.

The first deploy creates the Worker `vahti`; the site is then at
`https://vahti.<your-subdomain>.workers.dev`.

### Your own domain (optional)

1. Add the domain to Cloudflare (**Add a domain**, free plan) and change the
   nameservers at your registrar to the two Cloudflare gives you. For a
   `.fi` domain that is in your registrar's control panel. Wait until
   Cloudflare says the domain is active.
2. In `site/wrangler.jsonc`, uncomment `routes` and set the host name, e.g.
   `{ "pattern": "vahti.fi", "custom_domain": true }`, and commit. The next
   deploy creates the DNS record and certificate. (Or add it by hand:
   Workers & Pages > vahti > Settings > Domains & Routes > Add > Custom
   domain.)
3. To keep the `workers.dev` address from being indexed once the domain
   works, set `"workers_dev": false` in the same file.

## 3. GitHub secrets

In the repository, **Settings > Secrets and variables > Actions > New
repository secret**:

| Secret | Value | Used by |
|---|---|---|
| `VAHTI_SITE_DATABASE_URL` | From `make db site role` | deploy |
| `CLOUDFLARE_API_TOKEN` | The token from step 2 | deploy |
| `CLOUDFLARE_ACCOUNT_ID` | The account id from step 2 | deploy |
| `VAHTI_DATABASE_URL` | The session pooler string (writing user) | pipeline, only if you turn it on |
| `VAHTI_CONTACT` | The address that goes in the User-Agent | pipeline, only if you turn it on |

Then run the first deploy: **Actions > deploy > Run workflow**, or
`make site publish` (needs the GitHub CLI: `brew install gh`,
`gh auth login`). Until the three deploy secrets are set, the daily deploy
skips itself with a notice instead of failing.

## 4. Updating the site

After you collect or extract on your machine (with `VAHTI_DATABASE_URL`
pointing at Supabase):

```sh
make pipeline PUBLISH=1   # collect, step 2, step 3 (Codex), then rebuild and deploy
```

or the steps one by one: `make collect`, `make process`,
`make votes extract`, `make site publish`.

The daily deploy picks the changes up anyway; `make site publish` just
does it now. To deploy straight from your machine instead, without
GitHub: `npx wrangler login` once, then `make site deploy` (builds from
`VAHTI_DATABASE_URL` and uploads).

## 5. Scheduled collection in GitHub Actions (optional)

`.github/workflows/pipeline.yml` runs the backfill of every enabled source
and step 2 against Supabase, then triggers a deploy. Vote extraction
(step 3, Codex) stays on your machine; new vote candidates wait in the
database until you run `make votes extract`.

- Try it once: **Actions > pipeline > Run workflow** (optionally with a
  few source ids).
- Daily: add the repository **variable** (not secret)
  `VAHTI_PIPELINE_SCHEDULE` = `on` under Settings > Secrets and variables >
  Actions > Variables. It runs at 04:15 UTC.
- Raw files are kept between runs only in the Actions cache (`data/raw`,
  dropped after 7 days unused or past 10 GB). Text is extracted in the
  same run, so the database has everything the site and step 3 need, but
  documents first fetched in Actions are not on your machine:
  `make process ocr` or `ARGS="--redo ..."` for them would report
  missing files. Keeping raw files in Cloudflare R2, as the stack doc
  plans, is the fix if that matters.
- Actions minutes: the repository is private, so runs count against the
  free 2,000 minutes a month. A deploy takes about two minutes; a daily
  collection over all counties is likely 10 to 30.
- No OCR in Actions; scanned PDFs stay `needs_ocr` until you run
  `make process ocr` on your machine with the raw files.

## Before sharing the link

- The representative pages (`/person/`) are still the hand-written
  mock-up of one MP with placeholder links (`site/src/sample/people.ts`).
  Decide whether to publish them before step 5 or hide them.
- Look over the live site once in all three languages, and try a wrong
  address: each language has its own 404 page.

## Secrets checklist

- Never commit a connection string, token or password. `git grep -n
  "pooler.supabase.com"` should find only placeholders like `<password>`.
- If one leaks: reset the database password (Supabase, Project Settings >
  Database) or the site role (`make db site role`), roll the Cloudflare
  token, and update the GitHub secrets.
