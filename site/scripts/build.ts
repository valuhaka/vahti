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
import type { AgendaItem } from '../src/db/index.ts';
import { getOverview, listAgendaItems, listMeetings, listRecentVotes, openDatabase } from '../src/db/index.ts';
import { LOCALES } from '../src/i18n/index.ts';
import type { HomeData } from '../src/render/home.ts';
import { renderHome } from '../src/render/home.ts';
import { localeFile, meetingFile } from '../src/render/layout.ts';
import { renderMeeting } from '../src/render/meeting.ts';

const SITE = fileURLToPath(new URL('..', import.meta.url));
export const DIST = join(SITE, 'dist');

interface SiteData extends HomeData {
  /** Agenda items per meeting id. */
  items: Map<number, AgendaItem[]>;
}

async function loadData(): Promise<SiteData> {
  const db = await openDatabase();
  if (!db) return { overview: null, votes: [], meetings: [], items: new Map() };
  try {
    const meetings = await listMeetings(db);
    const items = new Map<number, AgendaItem[]>();
    for (const m of meetings) items.set(m.id, await listAgendaItems(db, m.id));
    return { overview: await getOverview(db), votes: await listRecentVotes(db), meetings, items };
  } finally {
    await db.close();
  }
}

async function write(relative: string, content: string): Promise<void> {
  const file = join(DIST, relative);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
}

export async function build(): Promise<void> {
  const started = performance.now();
  const data = await loadData();

  await rm(DIST, { recursive: true, force: true });
  await cp(join(SITE, 'static'), join(DIST, 'assets'), { recursive: true });

  let pages = 0;
  for (const locale of LOCALES) {
    await write(localeFile(locale), renderHome(locale, data));
    pages += 1;
    for (const meeting of data.meetings) {
      const items = data.items.get(meeting.id) ?? [];
      await write(meetingFile(locale, meeting.id), renderMeeting(locale, { meeting, items }));
      pages += 1;
    }
  }

  const ms = Math.round(performance.now() - started);
  const itemCount = [...data.items.values()].reduce((n, list) => n + list.length, 0);
  const source = data.overview
    ? `${data.meetings.length} meetings, ${itemCount} agenda items, ${data.votes.length} votes`
    : 'no database';
  console.log(`[vahti] built ${pages} pages (${source}) in ${ms} ms -> ${DIST}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await build();
}
