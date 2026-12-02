import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, type Env } from '../src/worker.ts';
import { HSTS, SITE_ORIGIN } from '../src/render/layout.ts';
import { SITE_HOST } from '../src/origin.ts';

const assets: Env = { ASSETS: { fetch: async () => new Response('static', { status: 200 }) } };

test('plain http to the site redirects to https, keeping path and query', async () => {
  const res = await handle(new Request(`http://${SITE_HOST}/en/people/?q=x`), assets);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), `${SITE_ORIGIN}/en/people/?q=x`);
});

test('local http is served as is', async () => {
  const res = await handle(new Request('http://localhost:4321/'), assets);
  assert.equal(res.status, 200);
});

test('https is served as is', async () => {
  const res = await handle(new Request(`${SITE_ORIGIN}/`), assets);
  assert.equal(res.status, 200);
});

test('HSTS lasts at least six months', () => {
  const age = Number(/max-age=(\d+)/.exec(HSTS)?.[1]);
  assert.ok(age >= 182 * 24 * 3600);
});
