import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { getOverview, listRecentVotes, openDatabase, parseTarget } from '../src/db/index.ts';
import { toPostgresPlaceholders } from '../src/db/postgres.ts';

/** The tables the pipeline writes today (pipeline/raw_store.py), trimmed to what the site reads. */
const PIPELINE_SCHEMA = `
CREATE TABLE organisation (id INTEGER PRIMARY KEY, slug TEXT, name_fi TEXT NOT NULL, name_sv TEXT,
  kind TEXT, platform TEXT, base_url TEXT);
CREATE TABLE body (id INTEGER PRIMARY KEY, organisation_id INTEGER, name_fi TEXT NOT NULL,
  name_sv TEXT, kind TEXT);
CREATE TABLE meeting (id INTEGER PRIMARY KEY, body_id INTEGER, held_on TEXT, source_url TEXT);
CREATE TABLE document (id INTEGER PRIMARY KEY, meeting_id INTEGER, kind TEXT);
INSERT INTO organisation VALUES (1, 'pirha', 'Pirkanmaan hyvinvointialue', NULL, 'county', 'cloudnc', 'https://example.org');
INSERT INTO body VALUES (1, 1, 'Aluevaltuusto', NULL, 'council');
INSERT INTO meeting VALUES (1, 1, '2025-11-03', 'https://example.org/meeting/1');
INSERT INTO document VALUES (1, 1, 'minutes'), (2, 1, 'item');
`;

/** Tables from vahti-stack.md section 4 that arrive with build step 5. */
const VOTE_SCHEMA = `
CREATE TABLE agenda_item (id INTEGER PRIMARY KEY, meeting_id INTEGER, section_no TEXT, title TEXT);
CREATE TABLE vote (id INTEGER PRIMARY KEY, agenda_item_id INTEGER, seq INTEGER, question TEXT,
  yes_means TEXT, no_means TEXT, stated_yes INTEGER, stated_no INTEGER, stated_blank INTEGER,
  stated_absent INTEGER, status TEXT);
INSERT INTO agenda_item VALUES (1, 1, '12', 'Talousarvio 2026');
INSERT INTO vote VALUES (1, 1, 1, 'Talousarvio 2026', 'Esitys', 'Muutosesitys', 45, 30, 2, 2, 'valid');
INSERT INTO vote VALUES (2, 1, 2, 'Ponsi', 'Esitys', 'Ponsi', 40, 39, 0, 0, 'needs_review');
`;

function makeDb(schema: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'vahti-')), 'vahti.sqlite');
  const db = new DatabaseSync(path);
  db.exec(schema);
  db.close();
  return path;
}

describe('parseTarget', () => {
  it('defaults to the repo data directory', () => {
    const t = parseTarget(undefined);
    assert.equal(t.engine, 'sqlite');
    assert.ok(t.engine === 'sqlite' && t.path.endsWith(join('data', 'vahti.sqlite')));
  });

  it('recognises Postgres URLs and sqlite: paths', () => {
    assert.deepEqual(parseTarget('postgresql://u:p@h/db'), { engine: 'postgres', url: 'postgresql://u:p@h/db' });
    assert.deepEqual(parseTarget('sqlite:./x.sqlite'), { engine: 'sqlite', path: './x.sqlite' });
  });
});

describe('postgres placeholders', () => {
  it('numbers ? in order', () => {
    assert.equal(toPostgresPlaceholders('a = ? AND b = ? LIMIT ?'), 'a = $1 AND b = $2 LIMIT $3');
  });
});

describe('sqlite store', () => {
  it('returns null when the file is missing', async () => {
    assert.equal(await openDatabase('/nonexistent/vahti.sqlite'), null);
  });

  it('counts the pipeline tables and has no votes before step 5', async () => {
    const db = await openDatabase(makeDb(PIPELINE_SCHEMA));
    assert.ok(db);
    assert.deepEqual(await getOverview(db), { organisations: 1, bodies: 1, meetings: 1, documents: 2 });
    assert.deepEqual(await listRecentVotes(db), []);
    await db.close();
  });

  it('lists only valid votes once the vote tables exist', async () => {
    const db = await openDatabase(makeDb(PIPELINE_SCHEMA + VOTE_SCHEMA));
    assert.ok(db);
    const votes = await listRecentVotes(db);
    assert.equal(votes.length, 1);
    const [vote] = votes;
    assert.equal(vote?.held_on, '2025-11-03');
    assert.equal(vote?.body_fi, 'Aluevaltuusto');
    assert.equal(vote?.section_no, '12');
    assert.equal(vote?.stated_yes, 45);
    assert.equal(vote?.stated_no, 30);
    assert.equal(vote?.source_url, 'https://example.org/meeting/1');
    await db.close();
  });
});
