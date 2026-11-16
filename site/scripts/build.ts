/**
 * Static site build: read the store once, write one HTML file per language
 * into dist/, and copy static/ to dist/assets/. Browser code in src/client
 * is compiled to dist/assets/ by `tsc -p tsconfig.client.json` afterwards
 * (see the `build` script in package.json).
 *
 *   node scripts/build.ts            # reads VAHTI_DATABASE_URL or ../data/vahti.sqlite
 */
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getOverview, listRecentVotes, openDatabase } from '../src/db/index.ts';
import { LOCALES } from '../src/i18n/index.ts';
import type { HomeData } from '../src/render/home.ts';
import { renderHome } from '../src/render/home.ts';
import { localeFile } from '../src/render/layout.ts';

const SITE = fileURLToPath(new URL('..', import.meta.url));
export const DIST = join(SITE, 'dist');

async function loadData(): Promise<HomeData> {
  const db = await openDatabase();
  if (!db) return { overview: null, votes: [] };
  try {
    return { overview: await getOverview(db), votes: await listRecentVotes(db) };
  } finally {
    await db.close();
  }
}

export async function build(): Promise<void> {
  const started = performance.now();
  const data = await loadData();

  await rm(DIST, { recursive: true, force: true });
  await cp(join(SITE, 'static'), join(DIST, 'assets'), { recursive: true });

  for (const locale of LOCALES) {
    const file = join(DIST, localeFile(locale));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, renderHome(locale, data));
  }

  const ms = Math.round(performance.now() - started);
  const source = data.overview ? `${data.votes.length} votes` : 'no database';
  console.log(`[vahti] built ${LOCALES.length} pages (${source}) in ${ms} ms -> ${DIST}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await build();
}
