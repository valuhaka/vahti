import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import {
  getMeeting,
  getOverview,
  listAgendaItems,
  listBallots,
  listMeetings,
  listRegions,
  listVotes,
  openDatabase,
  parseTarget,
} from '../src/db/index.ts';
import { toPostgresPlaceholders } from '../src/db/postgres.ts';

/** The tables the pipeline writes today (pipeline/raw_store.py), trimmed to what the site reads. */
const PIPELINE_SCHEMA = `
CREATE TABLE organisation (id INTEGER PRIMARY KEY, slug TEXT, name_fi TEXT NOT NULL, name_sv TEXT,
  kind TEXT, platform TEXT, base_url TEXT);
CREATE TABLE body (id INTEGER PRIMARY KEY, organisation_id INTEGER, name_fi TEXT NOT NULL,
  name_sv TEXT, kind TEXT);
CREATE TABLE meeting (id INTEGER PRIMARY KEY, body_id INTEGER, held_on TEXT, source_url TEXT,
  listed_status TEXT);
CREATE TABLE document (id INTEGER PRIMARY KEY, meeting_id INTEGER, kind TEXT, source_url TEXT);
INSERT INTO organisation VALUES (1, 'pirha', 'Pirkanmaan hyvinvointialue', NULL, 'county', 'cloudnc', 'https://example.org');
INSERT INTO body VALUES (1, 1, 'Aluevaltuusto', NULL, 'council');
INSERT INTO meeting VALUES (1, 1, '2025-11-03', 'https://example.org/meeting/1', 'minutes');
INSERT INTO document VALUES (1, 1, 'minutes', 'https://example.org/minutes.pdf'),
  (2, 1, 'item', 'https://example.org/item/9');
`;

/** The shared vote tables (pipeline/raw_store.py), as step 3 and Eduskunta write them. */
const VOTE_SCHEMA = `
CREATE TABLE agenda_item (id INTEGER PRIMARY KEY, meeting_id INTEGER, section_no TEXT, title TEXT,
  document_id INTEGER, vote_candidate INTEGER);
CREATE TABLE vote (id INTEGER PRIMARY KEY, agenda_item_id INTEGER, seq INTEGER, question TEXT,
  yes_means TEXT, no_means TEXT, stated_yes INTEGER, stated_no INTEGER, stated_blank INTEGER,
  stated_absent INTEGER, stated_total INTEGER, status TEXT, problems TEXT, extracted_by TEXT,
  source_url TEXT, source_page INTEGER, source_quote TEXT, external_id TEXT);
CREATE TABLE ballot (id INTEGER PRIMARY KEY, vote_id INTEGER, name TEXT, party TEXT,
  person_external_id TEXT, person_id INTEGER, choice TEXT);
INSERT INTO agenda_item VALUES (1, 1, '12', 'Talousarvio 2026', 2, 1), (2, 1, '9', 'Aloite', 1, 0);
INSERT INTO vote VALUES
  (1, 1, 1, 'Talousarvio 2026', 'Esitys', 'Muutosesitys', 45, 30, 2, NULL, NULL, 'valid', '[]',
   'codex', NULL, NULL, 'JAA 45, EI 30', NULL),
  (2, 1, 2, 'Ponsi', 'Esitys', 'Ponsi', NULL, NULL, NULL, NULL, NULL, 'needs_review',
   '["quote_not_found"]', 'codex', NULL, NULL, 'x', NULL),
  (3, 2, 1, 'Hylätty', NULL, NULL, 1, 1, 0, 0, NULL, 'rejected', '[]', 'codex', NULL, NULL, 'y', NULL);
INSERT INTO ballot (vote_id, name, party, choice) VALUES
  (2, 'Virtanen', NULL, 'no'), (2, 'Korhonen', NULL, 'yes'), (2, 'Nieminen', NULL, 'no'),
  (3, 'Virtanen', NULL, 'yes');
`;

/** The tables build step 2 adds (pipeline/raw_store.py), trimmed to what the site reads. */
const STEP2_SCHEMA = `
CREATE TABLE agenda_item (id INTEGER PRIMARY KEY, meeting_id INTEGER, section_no TEXT, title TEXT,
  text TEXT, document_id INTEGER, source TEXT, minutes_document_id INTEGER, minutes_page INTEGER,
  vote_candidate INTEGER, vote_terms TEXT, vote_attachment_ids TEXT, updated_at TEXT);
INSERT INTO agenda_item VALUES
  (1, 1, '10', 'Kymmenes', 'teksti', 2, 'item_page', 1, 4, 1, '["äänestys","jaa"]', '[]', ''),
  (2, 1, '9', 'Yhdeksäs', 'teksti', 1, 'minutes_pdf', 1, 2, 0, '[]', '[]', ''),
  (3, 1, '9a', 'Lisäasia', 'teksti', 1, 'minutes_pdf', NULL, NULL, NULL, NULL, NULL, '');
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
    assert.deepEqual(await getOverview(db), {
      organisations: 1,
      bodies: 1,
      meetings: 1,
      documents: 2,
      agendaItems: 0,
      voteCandidates: 0,
      votes: 0,
    });
    const [meeting] = await listMeetings(db);
    assert.equal(meeting?.items, 0);
    assert.deepEqual(await listAgendaItems(db, 1), []);
    assert.deepEqual(await listVotes(db), []);
    assert.deepEqual(await listBallots(db, 1), []);
    await db.close();
  });

  it('lists meetings and agenda items from step 2', async () => {
    const db = await openDatabase(makeDb(PIPELINE_SCHEMA + STEP2_SCHEMA));
    assert.ok(db);
    const overview = await getOverview(db);
    assert.equal(overview.agendaItems, 3);
    assert.equal(overview.voteCandidates, 1);

    const [meeting] = await listMeetings(db);
    assert.equal(meeting?.items, 3);
    assert.equal(meeting?.vote_candidates, 1);
    assert.equal(meeting?.listed_status, 'minutes');
    assert.equal(meeting?.organisation_slug, 'pirha');
    assert.deepEqual(await listRegions(db), [
      { slug: 'pirha', name_fi: 'Pirkanmaan hyvinvointialue', name_sv: null, kind: 'county' },
    ]);
    assert.equal((await getMeeting(db, 1))?.body_fi, 'Aluevaltuusto');
    assert.equal(await getMeeting(db, 99), null);

    const items = await listAgendaItems(db, 1);
    assert.deepEqual(
      items.map((i) => i.section_no),
      ['9', '9a', '10'],
    );
    const [nine, nineA, ten] = items;
    assert.deepEqual(ten?.vote_terms, ['äänestys', 'jaa']);
    assert.equal(ten?.source_url, 'https://example.org/item/9');
    assert.equal(ten?.minutes_url, 'https://example.org/minutes.pdf');
    assert.equal(ten?.minutes_page, 4);
    assert.equal(nine?.source, 'minutes_pdf');
    assert.deepEqual(nineA?.vote_terms, []);
    assert.equal(nineA?.minutes_url, null);
    await db.close();
  });

  it('lists votes per meeting with counts, leaving out rejected ones', async () => {
    const db = await openDatabase(makeDb(PIPELINE_SCHEMA + VOTE_SCHEMA));
    assert.ok(db);
    assert.equal((await getOverview(db)).votes, 2);
    const [meeting] = await listMeetings(db);
    assert.equal(meeting?.votes, 2);

    const votes = await listVotes(db);
    assert.deepEqual(
      votes.map((v) => [v.id, v.section_no, v.seq, v.status]),
      [
        [1, '12', 1, 'valid'],
        [2, '12', 2, 'needs_review'],
      ],
    );
    const [first, second] = votes;
    assert.equal(first?.held_on, '2025-11-03');
    assert.equal(first?.meeting_id, 1);
    assert.equal(first?.body_fi, 'Aluevaltuusto');
    assert.equal(first?.item_title, 'Talousarvio 2026');
    // Stated counts win; a count the source omits stays null when there are no ballots.
    assert.deepEqual(first?.counts, { yes: 45, no: 30, blank: 2, absent: null });
    assert.equal(first?.outcome, 'yes');
    assert.equal(first?.ballots, 0);
    // Falls back to the item page when the vote has no page of its own.
    assert.equal(first?.source_url, 'https://example.org/item/9');
    // No stated counts: the ballots are tallied.
    assert.deepEqual(second?.counts, { yes: 1, no: 2, blank: 0, absent: 0 });
    assert.equal(second?.outcome, 'no');
    assert.deepEqual(second?.problems, ['quote_not_found']);

    const ballots = await listBallots(db, 1);
    assert.deepEqual(
      ballots.map((b) => [b.vote_id, b.name, b.choice]),
      [
        [2, 'Virtanen', 'no'],
        [2, 'Korhonen', 'yes'],
        [2, 'Nieminen', 'no'],
      ],
    );
    await db.close();
  });

  it('reads vote tables written before the problems column', async () => {
    const schema = VOTE_SCHEMA.replace(' problems TEXT,', '').replace(/'(\[\]|\["quote_not_found"\])',\s*/g, '');
    const db = await openDatabase(makeDb(PIPELINE_SCHEMA + schema));
    assert.ok(db);
    const votes = await listVotes(db);
    assert.equal(votes.length, 2);
    assert.deepEqual(votes[1]?.problems, []);
    await db.close();
  });
});

describe('describeError', () => {
  it('lists the inner errors of an empty AggregateError and hides the password', async () => {
    const { describeError, parseTarget } = await import('../src/db/client.ts');
    const inner = Object.assign(new Error('connect ENETUNREACH'), {
      code: 'ENETUNREACH',
      address: '2a05:d016::1',
      port: 5432,
    });
    const target = parseTarget('postgresql://postgres:s3cret@db.abcd.supabase.co:5432/postgres');
    const text = describeError(new AggregateError([inner], ''), target);
    assert.match(text, /ENETUNREACH 2a05:d016::1:5432/);
    assert.match(text, /postgres@db\.abcd\.supabase\.co:5432/);
    assert.match(text, /Session pooler/);
    assert.doesNotMatch(text, /s3cret/);
  });

  it('hints at the pooler user name', async () => {
    const { describeError, parseTarget } = await import('../src/db/client.ts');
    const target = parseTarget('postgresql://vahti_site:x@aws-0-eu-north-1.pooler.supabase.com:5432/postgres');
    assert.match(describeError(new Error('Tenant or user not found'), target), /vahti_site\.abcd/);
  });
});
