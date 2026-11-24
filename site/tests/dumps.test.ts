import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { deflateSync, gunzipSync } from 'node:zlib';
import { itemText } from '../src/db/queries.ts';
import { csvField, writeDumps, type DumpData } from '../src/dumps.ts';
import type { AgendaItem, MeetingSummary, VoteBallot, VoteSummary } from '../src/db/index.ts';

describe('item text', () => {
  it('reads zlib-compressed text_z, else plain text', () => {
    const z = deflateSync(Buffer.from('§ 5 Päätös', 'utf8'));
    assert.equal(itemText({ text: '', text_z: new Uint8Array(z) }), '§ 5 Päätös');
    assert.equal(itemText({ text: 'vanha', text_z: null }), 'vanha');
  });
});

describe('open data dumps', () => {
  it('quotes CSV fields only when needed', () => {
    assert.equal(csvField(null), '');
    assert.equal(csvField(12), '12');
    assert.equal(csvField('a,b'), '"a,b"');
    assert.equal(csvField('say "jaa"\n'), '"say ""jaa""\n"');
  });

  it('writes unpacked ballots, item text by year and a manifest', async () => {
    const meeting = { id: 7, held_on: '2025-06-10', organisation_slug: 'pirha', body_fi: 'Aluevaltuusto' } as MeetingSummary;
    const item = { id: 3, section_no: '5', title: 'T', text: 'Teksti, "lainaus"', source: 'item_page' } as AgendaItem;
    const vote = { id: 11, meeting_id: 7, tally: { yes: 1, no: 1, blank: 0, absent: 0 }, problems: [] } as unknown as VoteSummary;
    const ballots: VoteBallot[] = [
      { vote_id: 11, name: 'Aalto', party: 'SDP', choice: 'yes', person_id: 1, person_slug: 'aalto' },
      { vote_id: 11, name: 'Björk', party: null, choice: 'no', person_id: null, person_slug: null },
      { vote_id: 99, name: 'Rejected', party: null, choice: 'no', person_id: null, person_slug: null },
    ];
    const data: DumpData = {
      regions: [{ slug: 'pirha', name_fi: 'Pirha', name_sv: null, kind: 'county' }],
      meetings: [meeting],
      items: new Map([[7, [item]]]),
      votes: [vote],
      ballots: new Map([[7, ballots]]),
      people: [],
      parties: [],
    };
    const dir = await mkdtemp(join(tmpdir(), 'vahti-dumps-'));
    const manifest = await writeDumps(dir, data, new Date('2026-11-25T00:00:00Z'));
    const csv = gunzipSync(await readFile(join(dir, 'ballots.csv.gz'))).toString('utf8');
    assert.equal(csv, 'vote_id,person,name,party,choice\r\n11,aalto,Aalto,SDP,yes\r\n11,,Björk,,no\r\n');
    const text = gunzipSync(await readFile(join(dir, 'agenda_item_text-2025.csv.gz'))).toString('utf8');
    assert.equal(text, 'agenda_item_id,text\r\n3,"Teksti, ""lainaus"""\r\n');
    assert.deepEqual(
      manifest.files.map((f) => [f.path, f.rows]),
      [
        ['ballots.csv.gz', 2], ['votes.csv.gz', 1], ['meetings.csv.gz', 1], ['agenda_items.csv.gz', 1],
        ['people.csv.gz', 0], ['parties.csv.gz', 0], ['organisations.csv.gz', 1], ['vahti.sqlite.gz', null],
        ['agenda_item_text-2025.csv.gz', 1],
      ],
    );
    const sqlite = join(dir, 'check.sqlite');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(sqlite, gunzipSync(await readFile(join(dir, 'vahti.sqlite.gz'))));
    const db = new DatabaseSync(sqlite, { readOnly: true });
    assert.deepEqual({ ...db.prepare('SELECT count(*) AS n FROM ballots').get() }, { n: 2 });
    db.close();
    const index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8'));
    assert.equal(index.generated_at, '2026-11-25T00:00:00.000Z');
  });
});
