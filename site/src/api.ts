/**
 * The public JSON API, /api/v1/ (docs/api.md).
 *
 * Read-only, and made of the same data the pages are: no database on the
 * request path, and no cost beyond the site's own. Every address ends in
 * .json:
 *
 *   /api/v1/index.json            what is here, and when it was built
 *   /api/v1/regions.json          municipalities, wellbeing counties, Eduskunta
 *   /api/v1/parties.json
 *   /api/v1/people.json           everyone, without their ballots
 *   /api/v1/meetings.json         every meeting, without its items
 *   /api/v1/votes/{year}.json     every vote of a year, without ballots
 *   /api/v1/meetings/{id}.json    a meeting: items, votes, named ballots
 *   /api/v1/people/{slug}.json    a person: seats, parties, links, ballots
 *
 * The lists are files the build writes. A meeting or a person is the input
 * of its page: for the pages rendered on request it is already in a shard
 * (src/pages.ts), and the Worker answers from there; for the big pages that
 * are files, the build writes the JSON as a file too. Cloudflare serves
 * files for free, so only the shard answers count against the Worker's
 * daily requests.
 *
 * Fields may be added within v1; a field removed or changed in meaning is a
 * v2.
 */
import type { MeetingSummary, Party, Person, Region, VoteSummary } from './db/index.ts';
import type { MeetingData } from './render/meeting.ts';
import type { PersonData } from './render/person.ts';
import { meetingPath, personPath } from './render/layout.ts';

export const API_VERSION = 'v1';
export const API_DIR = `api/${API_VERSION}`;
export const API_PREFIX = `/${API_DIR}`;

/** Browsers may call the API from any site; it holds only public data. */
export const API_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'cache-control': 'public, max-age=300',
};

/** The _headers rule that gives the API's static files the same CORS header. */
export function apiHeadersRule(): string {
  return `${API_PREFIX}/*\n  Access-Control-Allow-Origin: *\n`;
}

export type ApiRoute = { kind: 'index' } | { kind: 'meeting'; id: number } | { kind: 'person'; slug: string };

const ITEM_ROUTE = new RegExp(`^${API_PREFIX}/(meetings|people)/([a-z0-9-]+)\\.json$`);

/** The API address a path names, or null. Lists are files and never reach the Worker. */
export function apiRouteOf(pathname: string): ApiRoute | null {
  if (pathname === API_PREFIX || pathname === `${API_PREFIX}/`) return { kind: 'index' };
  const m = ITEM_ROUTE.exec(pathname);
  if (!m) return null;
  if (m[1] === 'meetings') return /^[0-9]{1,9}$/.test(m[2]!) ? { kind: 'meeting', id: Number(m[2]) } : null;
  return { kind: 'person', slug: m[2]! };
}

export function apiMeetingFile(id: number): string {
  return `${API_DIR}/meetings/${id}.json`;
}

export function apiPersonFile(slug: string): string {
  return `${API_DIR}/people/${slug}.json`;
}

/** A meeting as the API gives it: its page input, with the page's address. */
export function meetingJson(data: MeetingData, origin: string): string {
  return JSON.stringify({
    api: API_VERSION,
    page: `${origin}${meetingPath('fi', data.meeting.id)}`,
    meeting: data.meeting,
    region: data.region ?? null,
    items: data.items,
    votes: data.votes ?? [],
    ballots: data.ballots ?? [],
  });
}

/** A person as the API gives it. */
export function personJson(data: PersonData, origin: string): string {
  return JSON.stringify({
    api: API_VERSION,
    page: `${origin}${personPath('fi', data.person.slug)}`,
    person: data.person,
    ballots: data.ballots,
  });
}

export interface ApiLists {
  regions: readonly Region[];
  parties: readonly Party[];
  people: readonly Person[];
  meetings: readonly MeetingSummary[];
  votes: readonly VoteSummary[];
}

/** One row of people.json: enough to find a person and fetch the rest. */
function personRow(p: Person, origin: string) {
  return {
    slug: p.slug,
    uuid: p.uuid,
    display_name: p.display_name,
    party: p.party?.slug ?? null,
    ballot_count: p.ballot_count,
    url: `${origin}${API_PREFIX}/people/${p.slug}.json`,
  };
}

/** [path relative to dist/, JSON] for every list file, index.json last. */
export function* apiListFiles(lists: ApiLists, origin: string, meta: { version: string; built: string }): Generator<[string, string]> {
  yield [`${API_DIR}/regions.json`, JSON.stringify(lists.regions)];
  yield [`${API_DIR}/parties.json`, JSON.stringify(lists.parties)];
  yield [`${API_DIR}/people.json`, JSON.stringify(lists.people.map((p) => personRow(p, origin)))];
  yield [
    `${API_DIR}/meetings.json`,
    JSON.stringify(lists.meetings.map((m) => ({ ...m, url: `${origin}${API_PREFIX}/meetings/${m.id}.json` }))),
  ];
  const byYear = new Map<string, VoteSummary[]>();
  for (const v of lists.votes) {
    const year = v.held_on.slice(0, 4);
    const list = byYear.get(year);
    if (list) list.push(v);
    else byYear.set(year, [v]);
  }
  const years = [...byYear.keys()].sort();
  for (const year of years) yield [`${API_DIR}/votes/${year}.json`, JSON.stringify(byYear.get(year))];
  const at = (path: string) => `${origin}${API_PREFIX}/${path}`;
  yield [
    `${API_DIR}/index.json`,
    JSON.stringify(
      {
        api: API_VERSION,
        description:
          'Vahti open data as JSON: read-only, regenerated on every publish. Lists hold summaries; a meeting or a person has the full record, named ballots included. Fields may be added within v1. Credit "Vahti (havain.org)" and, for Parliament\'s votes, Eduskunta.',
        site_version: meta.version,
        built: meta.built,
        license: 'CC-BY-4.0',
        license_url: 'https://creativecommons.org/licenses/by/4.0/',
        bulk_downloads: `${origin}/data/index.json`,
        lists: {
          regions: at('regions.json'),
          parties: at('parties.json'),
          people: at('people.json'),
          meetings: at('meetings.json'),
          votes: Object.fromEntries(years.map((y) => [y, at(`votes/${y}.json`)])),
        },
        items: {
          meeting: at('meetings/{id}.json'),
          person: at('people/{slug}.json'),
        },
      },
      null,
      2,
    ),
  ];
}
