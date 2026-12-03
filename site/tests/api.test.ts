import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiListFiles, apiRouteOf, API_PREFIX } from '../src/api.ts';
import { handle, type Env } from '../src/worker.ts';
import { meetingShardFile, meetingShard, personShardFile, personShard } from '../src/pages.ts';
import type { MeetingSummary, Person, VoteSummary } from '../src/db/index.ts';

const meeting = { id: 12, held_on: '2025-06-01', organisation_slug: 'pirha', body_fi: 'Aluevaltuusto' } as MeetingSummary;
const person = { slug: 'maija-meikalainen', uuid: 'u-1', display_name: 'Maija Meikäläinen', party: null, ballot_count: 3 } as unknown as Person;

/** ASSETS with one meeting shard and one person shard; everything else 404. */
function assets(seen: string[] = []): Env {
  const files: Record<string, unknown> = {
    [`/${meetingShardFile(meetingShard(12))}`]: { '12': { meeting, items: [], votes: [], ballots: [] } },
    [`/${personShardFile(personShard(person.slug))}`]: { [person.slug]: { person, ballots: [] } },
  };
  return {
    ASSETS: {
      fetch: async (input) => {
        const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
        seen.push(path);
        const body = files[path];
        return body ? Response.json(body) : new Response('missing', { status: 404 });
      },
    },
  };
}

test('API routes: meetings by numeric id, people by slug, nothing else', () => {
  assert.deepEqual(apiRouteOf(`${API_PREFIX}/meetings/12.json`), { kind: 'meeting', id: 12 });
  assert.deepEqual(apiRouteOf(`${API_PREFIX}/people/maija-meikalainen.json`), { kind: 'person', slug: 'maija-meikalainen' });
  assert.deepEqual(apiRouteOf(`${API_PREFIX}/`), { kind: 'index' });
  assert.equal(apiRouteOf(`${API_PREFIX}/meetings/abc.json`), null);
  assert.equal(apiRouteOf(`${API_PREFIX}/meetings/12`), null);
  assert.equal(apiRouteOf('/meetings/12.json'), null);
});

test('a meeting is answered from its shard, as JSON anyone may fetch', async () => {
  const res = await handle(new Request(`https://example.org${API_PREFIX}/meetings/12.json`), assets());
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /application\/json/);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  const body = (await res.json()) as { api: string; page: string; meeting: { id: number }; items: unknown[] };
  assert.equal(body.api, 'v1');
  assert.equal(body.meeting.id, 12);
  assert.deepEqual(body.items, []);
  assert.match(body.page, /\/12\/$/);
});

test('a person is answered from its shard', async () => {
  const res = await handle(new Request(`https://example.org${API_PREFIX}/people/${person.slug}.json`), assets());
  assert.equal(res.status, 200);
  const body = (await res.json()) as { person: { slug: string } };
  assert.equal(body.person.slug, person.slug);
});

test('an unknown record is a JSON 404, not the HTML 404 page', async () => {
  for (const path of ['meetings/13.json', 'people/nobody.json', 'nothing-here']) {
    const res = await handle(new Request(`https://example.org${API_PREFIX}/${path}`), assets());
    assert.equal(res.status, 404, path);
    assert.match(res.headers.get('content-type') ?? '', /application\/json/);
    assert.match(((await res.json()) as { index: string }).index, /index\.json$/);
  }
});

test('/api/v1/ leads to the index file', async () => {
  const res = await handle(new Request(`https://example.org${API_PREFIX}/`), assets());
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), `https://example.org${API_PREFIX}/index.json`);
});

test('pages are still rendered as before', async () => {
  const seen: string[] = [];
  const res = await handle(new Request('https://example.org/en/'), assets(seen));
  assert.equal(res.status, 404);
  assert.deepEqual(seen, ['/en/']);
});

test('list files: votes by year, index naming every file', () => {
  const votes = [
    { id: 1, held_on: '2024-05-01' },
    { id: 2, held_on: '2025-02-01' },
    { id: 3, held_on: '2025-09-01' },
  ] as VoteSummary[];
  const files = new Map(
    apiListFiles({ regions: [], parties: [], people: [person], meetings: [meeting], votes }, 'https://havain.org', {
      version: '0.2',
      built: '2026-12-03T00:00:00Z',
    }),
  );
  assert.deepEqual(
    (JSON.parse(files.get('api/v1/votes/2025.json')!) as VoteSummary[]).map((v) => v.id),
    [2, 3],
  );
  const people = JSON.parse(files.get('api/v1/people.json')!) as { slug: string; url: string }[];
  assert.equal(people[0]!.url, `https://havain.org${API_PREFIX}/people/${person.slug}.json`);
  const index = JSON.parse(files.get('api/v1/index.json')!) as { lists: { votes: Record<string, string> } };
  assert.deepEqual(Object.keys(index.lists.votes), ['2024', '2025']);
  assert.equal([...files.keys()].at(-1), 'api/v1/index.json');
});
