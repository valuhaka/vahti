import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, type Env } from '../src/worker.ts';
import { HSTS } from '../src/render/layout.ts';

const assets: Env = { ASSETS: { fetch: async () => new Response('static', { status: 200 }) } };

test('plain http to havain.org redirects to https, keeping path and query', async () => {
  const res = await handle(new Request('http://havain.org/en/people/?q=x'), assets);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), 'https://havain.org/en/people/?q=x');
});

test('local http is served as is', async () => {
  const res = await handle(new Request('http://localhost:4321/'), assets);
  assert.equal(res.status, 200);
});

test('https is served as is', async () => {
  const res = await handle(new Request('https://havain.org/'), assets);
  assert.equal(res.status, 200);
});

test('HSTS lasts at least six months', () => {
  const age = Number(/max-age=(\d+)/.exec(HSTS)?.[1]);
  assert.ok(age >= 182 * 24 * 3600);
});
