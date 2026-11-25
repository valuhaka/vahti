/**
 * Static site build: read the store once, write one HTML file per language
 * into dist/, and copy static/ to dist/assets/. Browser code in src/client
 * is compiled to dist/assets/ by `tsc -p tsconfig.client.json` afterwards
 * (see the `build` script in package.json).
 *
 *   node scripts/build.ts            # reads VAHTI_DATABASE_URL or ../data/vahti.sqlite
 *
 * With VAHTI_REQUIRE_DATA=1 (set by `make site deploy` and the deploy
 * workflow) the build fails instead of writing the empty state when the
 * database cannot be reached or has no meetings, so a broken connection is
 * never published over the live site.
 */
import { existsSync } from 'node:fs';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgendaItem, Party, Person, PersonBallot, VoteBallot, VoteSummary } from '../src/db/index.ts';
import {
  getOverview,
  listAgendaItemsByMeeting,
  listBallotsByMeeting,
  listMeetings,
  listParties,
  listPeople,
  listPersonBallots,
  listRegions,
  listVotes,
  openDatabase,
} from '../src/db/index.ts';
import { writeDumps, type Manifest } from '../src/dumps.ts';
import { LOCALES } from '../src/i18n/index.ts';
import type { HomeData } from '../src/render/home.ts';
import { REST_FILE, renderHome, renderVoteRest } from '../src/render/home.ts';
import { AUTHOR_THUMBNAIL, renderAbout } from '../src/render/about.ts';
import { renderLanding } from '../src/render/landing.ts';
import { loadCountySources } from '../src/sources.ts';
import { LEVELS, LEVEL_SEGMENT, OLD_LEVEL_SEGMENT } from '../src/levels.ts';
import { interestScores } from '../src/interest.ts';
import { COMMONS_IMAGES } from '../src/render/landing.ts';
import { PartyBook, memberCount, partyPages, type PartyBallot } from '../src/parties.ts';
import {
  RESERVED_SEGMENTS,
  aboutFile,
  levelFile,
  localeFile,
  meetingFile,
  partyFile,
  personFile,
  regionFile,
} from '../src/render/layout.ts';
import { renderMeeting } from '../src/render/meeting.ts';
import { notFoundFile, renderNotFound } from '../src/render/not-found.ts';
import { renderParties, renderParty } from '../src/render/party.ts';
import { renderPeople, renderPerson } from '../src/render/person.ts';

const SITE = fileURLToPath(new URL('..', import.meta.url));
export const DIST = join(SITE, 'dist');

interface SiteData extends HomeData {
  /** Agenda items per meeting id. */
  items: Map<number, AgendaItem[]>;
  /** Named ballots per meeting id. */
  ballots: Map<number, VoteBallot[]>;
  /** Representatives (pipeline/people.py), by family name. */
  people: Person[];
  /** Each person's ballots by person id, newest first. */
  personBallots: Map<number, PersonBallot[]>;
  /** Party rows (pipeline/people.py). */
  parties: Party[];
}

/** VAHTI_REQUIRE_DATA=1 (or true): a build for publishing, which must have data. */
export function requireData(value: string | undefined = process.env.VAHTI_REQUIRE_DATA): boolean {
  return /^(1|true|yes)$/i.test(value?.trim() ?? '');
}

async function loadData(): Promise<SiteData> {
  const db = await openDatabase();
  if (!db && requireData()) {
    throw new Error('VAHTI_REQUIRE_DATA is set but the database is unavailable (see the warning above)');
  }
  if (!db) {
    return {
      overview: null,
      votes: [],
      meetings: [],
      regions: [],
      items: new Map(),
      ballots: new Map(),
      people: [],
      personBallots: new Map(),
      parties: [],
    };
  }
  try {
    if ((await db.hasTable('extracted_vote')) && !(await db.hasTable('vote'))) {
      console.warn(
        '[vahti] votes are still in extracted_vote; run `make votes` once to move them into vote/ballot',
      );
    }
    const meetings = await listMeetings(db);
    if (meetings.length === 0 && requireData()) {
      throw new Error('VAHTI_REQUIRE_DATA is set but the database has no meetings');
    }
    // Whole tables in one query each, grouped by meeting here: a query per
    // meeting cost one network round trip each against Supabase.
    const items = await listAgendaItemsByMeeting(db);
    const ballots = await listBallotsByMeeting(db);
    const regions = await listRegions(db);
    for (const r of regions) {
      if (!/^[a-z0-9-]+$/.test(r.slug) || RESERVED_SEGMENTS.includes(r.slug)) {
        throw new Error(`organisation slug "${r.slug}" cannot be a URL segment for its region page`);
      }
    }
    const votes = await listVotes(db);
    const people = await listPeople(db);
    for (const p of people) {
      if (!/^[a-z0-9-]+$/.test(p.slug)) throw new Error(`person slug "${p.slug}" cannot be a URL segment`);
    }
    const personBallots = await listPersonBallots(db, votes);
    const parties = await listParties(db);
    for (const p of parties) {
      if (!/^[a-z0-9-]+$/.test(p.slug)) throw new Error(`party slug "${p.slug}" cannot be a URL segment`);
    }
    return { overview: await getOverview(db), votes, meetings, regions, items, ballots, people, personBallots, parties };
  } finally {
    await db.close();
  }
}

/**
 * A party's logo, when static/party-logos/ has one named by its slug
 * (kok.svg, sd.png, ...). Copied to /assets/ with the rest of static/.
 */
function partyLogo(slug: string): string | null {
  for (const ext of ['svg', 'png', 'webp']) {
    if (existsSync(join(SITE, 'static', 'party-logos', `${slug}.${ext}`))) return `/assets/party-logos/${slug}.${ext}`;
  }
  return null;
}

/** Next to a level or region page, the votes it leaves out, for its table's card (src/client/peek.ts). */
async function writeRest(pageFile: string, rows: string | null): Promise<void> {
  if (rows !== null) await write(join(dirname(pageFile), REST_FILE), rows);
}

async function write(relative: string, content: string): Promise<void> {
  const file = join(DIST, relative);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
}

export async function build(): Promise<void> {
  const started = performance.now();
  const data = await loadData();
  // Reading and rendering are logged apart, so a slow build shows which one grew.
  const loaded = Math.round(performance.now() - started);

  await rm(DIST, { recursive: true, force: true });
  await cp(join(SITE, 'static'), join(DIST, 'assets'), { recursive: true });

  // Parties: each ballot's party, how each party voted, and who sits for it.
  const book = new PartyBook(data.parties, data.people);
  const voteById = new Map(data.votes.map((v) => [v.id, v]));
  const resolved = new Map<number, PartyBallot[]>();
  for (const [meetingId, list] of data.ballots) resolved.set(meetingId, book.resolve(list, voteById));
  const parties = partyPages(book, data.votes, [...resolved.values()].flat(), data.people, data.regions);
  const listed = parties.filter((p) => memberCount(p) > 0 || p.votes.length > 0);
  const interest = interestScores(data.votes, [...resolved.values()].flat());
  const home = { ...data, interest };

  // Front page: local copies of the Commons images when static/lander/ has them.
  const images = Object.fromEntries(
    Object.entries(COMMONS_IMAGES).map(([key, img]) => [
      key,
      existsSync(join(SITE, 'static', 'lander', img.file)) ? `/assets/lander/${img.file}` : img.url,
    ]),
  );
  const landing = { images, parties: book.bySlug, logo: partyLogo };

  const votesByMeeting = new Map<number, VoteSummary[]>();
  for (const v of data.votes) {
    const list = votesByMeeting.get(v.meeting_id);
    if (list) list.push(v);
    else votesByMeeting.set(v.meeting_id, [v]);
  }
  const regionBySlug = new Map(data.regions.map((r) => [r.slug, r]));

  // Open data: the same rows, unpacked, as files to download (src/dumps.ts).
  // Only with a database: the empty state has nothing to publish.
  const dumps: Manifest | null = data.overview ? await writeDumps(join(DIST, 'data'), data) : null;

  // The About page's sources table: the registry as it is in this checkout.
  const meetingCounts = new Map<string, number>();
  for (const m of data.meetings) meetingCounts.set(m.organisation_slug, (meetingCounts.get(m.organisation_slug) ?? 0) + 1);
  const about = {
    counties: loadCountySources(join(SITE, '..')),
    meetings: data.overview ? meetingCounts : null,
    regions: new Set(regionBySlug.keys()),
    dumps,
    // The author's photo as a small local thumbnail once `make site images` has made it.
    authorPhoto: existsSync(join(SITE, 'static', 'about', AUTHOR_THUMBNAIL)) ? `/assets/about/${AUTHOR_THUMBNAIL}` : undefined,
  };

  let pages = 0;
  for (const locale of LOCALES) {
    await write(localeFile(locale), renderLanding(locale, landing));
    await write(aboutFile(locale), renderAbout(locale, about));
    await write(notFoundFile(locale), renderNotFound(locale));
    pages += 2;
    for (const level of LEVELS) {
      await write(levelFile(locale, level), renderHome(locale, home, { kind: 'level', level }));
      await writeRest(levelFile(locale, level), renderVoteRest(locale, home, { kind: 'level', level }));
      pages += 1;
    }
    for (const region of data.regions) {
      await write(regionFile(locale, region.slug), renderHome(locale, home, { kind: 'region', region }));
      await writeRest(regionFile(locale, region.slug), renderVoteRest(locale, home, { kind: 'region', region }));
      pages += 1;
    }
    // Representatives: the browser, and one page per person.
    await write(personFile(locale, null), renderPeople(locale, data.people));
    pages += 1;
    for (const person of data.people) {
      const ballots = data.personBallots.get(person.id) ?? [];
      await write(personFile(locale, person.slug), renderPerson(locale, { person, ballots }));
      pages += 1;
    }
    // Parties: the index, and one page per party.
    await write(partyFile(locale, null), renderParties(locale, listed, partyLogo));
    pages += 1;
    for (const party of parties) {
      await write(partyFile(locale, party.party.slug), renderParty(locale, party, partyLogo(party.party.slug)));
      pages += 1;
    }
    for (const meeting of data.meetings) {
      const items = data.items.get(meeting.id) ?? [];
      const votes = votesByMeeting.get(meeting.id) ?? [];
      const ballots = resolved.get(meeting.id) ?? [];
      const region = regionBySlug.get(meeting.organisation_slug);
      await write(meetingFile(locale, meeting.id), renderMeeting(locale, { meeting, items, votes, ballots, region }));
      pages += 1;
    }
  }

  // The level pages' old English addresses (/wellbeing-counties/, ...) redirect to the new ones.
  const redirects = LOCALES.flatMap((locale) => {
    const prefix = locale === 'fi' ? '/' : `/${locale}/`;
    return LEVELS.filter((l) => OLD_LEVEL_SEGMENT[l] !== LEVEL_SEGMENT[l]).flatMap((l) => [
      `${prefix}${OLD_LEVEL_SEGMENT[l]} ${prefix}${LEVEL_SEGMENT[l]}/ 301`,
      `${prefix}${OLD_LEVEL_SEGMENT[l]}/* ${prefix}${LEVEL_SEGMENT[l]}/ 301`,
    ]);
  });
  await write('_redirects', `${redirects.join('\n')}\n`);

  const ms = Math.round(performance.now() - started);
  const itemCount = [...data.items.values()].reduce((n, list) => n + list.length, 0);
  const source = data.overview
    ? `${data.regions.length} regions, ${data.meetings.length} meetings, ${itemCount} agenda items, ${data.votes.length} votes, ${data.people.length} people, ${listed.length} parties`
    : 'no database';
  // Peak memory, so a build that grows towards the deploy runner's limit shows in the log.
  const peak = Math.round(process.resourceUsage().maxRSS / 1024);
  console.log(
    `[vahti] built ${pages} pages (${source}) in ${ms} ms (database ${loaded} ms, pages ${ms - loaded} ms), peak ${peak} MB -> ${DIST}`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await build();
}
