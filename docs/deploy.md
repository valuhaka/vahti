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
   make db push             # one-off: your local Postgres (make db up) -> Supabase
   # or, if your data is still in the SQLite file:
   make db import           # one-off: data/vahti.sqlite -> Supabase
   make status              # now reads Supabase
   ```

   `make db push` reads the local database at
   `postgresql://postgres:postgres@localhost:54322/postgres`, so start it
   first (`make db up`), and keep `VAHTI_DATABASE_URL` set to Supabase in
   the same shell. Both copy every Vahti table with its ids and refuse a
   target that already has rows; `ARGS=--replace` empties it first.
4. Create the site's read-only login:

   ```sh
   make db site role
   ```

   Run it with `VAHTI_DATABASE_URL` pointing at Supabase (it refuses a
   local database, whose string would be useless for the deploy). A value
   in your shell wins over `.env`, so check with `echo $VAHTI_DATABASE_URL`.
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

Once `https://havain.org` works, set `"workers_dev": false` in
`site/wrangler.jsonc` so the site has one address.

## 3. GitHub secrets

The deploy workflow runs from `master`, so it works once this branch is
merged. To go live before that, deploy from your machine: `npx wrangler
login`, then `make site deploy` (step 4).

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

## When the deploy fails at "Build from the database"

The log line `[vahti] database unavailable (postgres): ...` names the error
and the host it tried (never the password). The usual causes:

| Error | Cause | Fix |
|---|---|---|
| `ENETUNREACH` / `ENOTFOUND` with `db.<ref>.supabase.co` | The direct connection, which is IPv6 only; GitHub runners have no IPv6 | Use the **Session pooler** string (`...pooler.supabase.com:5432`) |
| `Tenant or user not found` | On the pooler the user must be `<role>.<project-ref>` | Use the string `make db site role` prints, as is |
| `password authentication failed` | Wrong password, or special characters not URL-encoded | Run `make db site role` again and store the new string |
| `permission denied for table ...` | The site role predates a migration | `make db migrate`, then deploy again |

Store the secret without quotes or a trailing newline.
