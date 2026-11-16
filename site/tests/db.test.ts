import Database from 'better-sqlite3';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getOverview, listRecentVotes, openDatabase, parseTarget } from '../src/lib/db';
import { toPostgresPlaceholders } from '../src/lib/db/postgres';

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
  const db = new Database(path);
  db.exec(schema);
  db.close();
  return path;
}

describe('parseTarget', () => {
  it('defaults to the repo data directory', () => {
    const t = parseTarget(undefined);
    expect(t.engine).toBe('sqlite');
    expect(t.engine === 'sqlite' && t.path.endsWith(join('data', 'vahti.sqlite'))).toBe(true);
  });

  it('recognises Postgres URLs and sqlite: paths', () => {
    expect(parseTarget('postgresql://u:p@h/db')).toEqual({ engine: 'postgres', url: 'postgresql://u:p@h/db' });
    expect(parseTarget('sqlite:./x.sqlite')).toEqual({ engine: 'sqlite', path: './x.sqlite' });
  });
});

describe('postgres placeholders', () => {
  it('numbers ? in order', () => {
    expect(toPostgresPlaceholders('a = ? AND b = ? LIMIT ?')).toBe('a = $1 AND b = $2 LIMIT $3');
  });
});

describe('sqlite store', () => {
  it('returns null when the file is missing', async () => {
    expect(await openDatabase('/nonexistent/vahti.sqlite')).toBeNull();
  });

  it('counts the pipeline tables and has no votes before step 5', async () => {
    const db = await openDatabase(makeDb(PIPELINE_SCHEMA));
    expect(db).not.toBeNull();
    expect(await getOverview(db!)).toEqual({ organisations: 1, bodies: 1, meetings: 1, documents: 2 });
    expect(await listRecentVotes(db!)).toEqual([]);
    await db!.close();
  });

  it('lists only valid votes once the vote tables exist', async () => {
    const db = await openDatabase(makeDb(PIPELINE_SCHEMA + VOTE_SCHEMA));
    const votes = await listRecentVotes(db!);
    expect(votes).toHaveLength(1);
    expect(votes[0]).toMatchObject({
      held_on: '2025-11-03',
      body_fi: 'Aluevaltuusto',
      section_no: '12',
      stated_yes: 45,
      stated_no: 30,
      source_url: 'https://example.org/meeting/1',
    });
    await db!.close();
  });
});
