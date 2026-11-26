import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Region, VoteSummary } from '../src/db/index.ts';
import { LOCALES } from '../src/i18n/index.ts';
import { RESERVED_SEGMENTS, searchFile, searchPath } from '../src/render/layout.ts';
import { renderSearch, SEARCH_SORTS } from '../src/render/search.ts';
import { searchRecord, searchRecords } from '../src/search.ts';

const vote: VoteSummary = {
  id: 34,
  meeting_id: 12,
  agenda_item_id: 1,
  held_on: '2025-11-03',
  organisation_slug: 'pirha',
  organisation_fi: 'Pirkanmaan hyvinvointialue',
  organisation_sv: 'Birkalands välfärdsområde',
  body_fi: 'Aluevaltuusto',
  body_sv: 'Välfärdsområdesfullmäktige',
  section_no: '104',
  item_title: 'Talousarvio 2026',
  seq: 1,
  question: 'Kouluverkon muutosesitys',
  yes_means: 'pohjaehdotus',
  no_means: 'Virtasen ehdotus',
  stated_yes: 45,
  stated_no: 30,
  stated_blank: 2,
  stated_absent: null,
  ballots: 0,
  tally: { yes: 0, no: 0, blank: 0, absent: 0 },
  counts: { yes: 45, no: 30, blank: 2, absent: null },
  outcome: 'yes',
  status: 'valid',
  problems: [],
  extracted_by: 'codex',
  source_quote: null,
  source_url: 'https://example.org/m/1',
  source_page: null,
};

const pirha: Region = { slug: 'pirha', name_fi: 'Pirkanmaan hyvinvointialue', name_sv: 'Birkalands välfärdsområde', kind: 'county' };
const eduskunta: Region = { slug: 'eduskunta', name_fi: 'Eduskunta', name_sv: 'Riksdagen', kind: 'parliament' };

describe('search records', () => {
  it('index the text a reader would search for, and link to the vote', () => {
    const r = searchRecord(vote, pirha, { score: 7, close: 0, split: 0, novelty: 0 });
    assert.equal(r.url, '/meetings/12/#v34');
    assert.equal(r.language, 'fi');
    for (const text of ['Talousarvio 2026', 'Kouluverkon muutosesitys', 'Virtasen ehdotus', 'Aluevaltuusto', 'Pirkanmaan hyvinvointialue', 'Birkalands']) {
      assert.ok(r.content.includes(text), text);
    }
    assert.deepEqual(r.filters, { region: ['pirha'], year: ['2025'], level: ['county'], outcome: ['yes'] });
    assert.deepEqual(r.sort, { date: '2025-11-03', interest: '007' });
  });

  it('carry what a result card shows, in every language', () => {
    const { meta } = searchRecord(vote, pirha, undefined);
    assert.equal(meta.title, '§ 104 Kouluverkon muutosesitys');
    // A council vote leads with its question; the item title says what the matter was.
    assert.equal(meta.detail, 'Talousarvio 2026');
    assert.equal(meta.date, '2025-11-03');
    assert.equal(meta.place_fi, 'Aluevaltuusto, Pirkanmaan hyvinvointialue');
    assert.equal(meta.place_sv, 'Välfärdsområdesfullmäktige, Birkalands välfärdsområde');
    assert.equal(meta.place_en, 'Regional council, Pirkanmaan hyvinvointialue');
    assert.equal(meta.yes, '45');
    assert.equal(meta.no, '30');
    assert.equal(meta.outcome, 'yes');
    assert.equal(meta.review, undefined);
    for (const value of Object.values(meta)) assert.equal(typeof value, 'string');
  });

  it("lead with the item title for Eduskunta, and tell its votes apart by question", () => {
    const plenary: VoteSummary = {
      ...vote,
      organisation_slug: 'eduskunta',
      extracted_by: 'source',
      item_title: 'Hallituksen esitys koulumatkatuesta',
      question: 'Ehdotus 2',
      counts: { yes: null, no: null, blank: null, absent: null },
      outcome: null,
      status: 'needs_review',
    };
    const r = searchRecord(plenary, eduskunta, undefined);
    assert.equal(r.meta.title, '§ 104 Hallituksen esitys koulumatkatuesta');
    assert.equal(r.meta.detail, 'Ehdotus 2');
    assert.equal(r.meta.yes, undefined);
    assert.equal(r.meta.review, '1');
    assert.deepEqual(r.filters.level, ['parliament']);
    assert.equal(r.filters.outcome, undefined);
    assert.equal(r.sort.interest, '000');
  });

  it('come one per vote, with each vote’s own region', () => {
    const records = searchRecords([vote, { ...vote, id: 35, organisation_slug: 'eduskunta' }], [pirha, eduskunta], new Map());
    assert.deepEqual(records.map((r) => r.filters.level), [['county'], ['parliament']]);
  });
});

describe('search page', () => {
  it('lives at /search/ in every language, a segment no region may take', () => {
    assert.equal(searchPath('fi'), '/search/');
    assert.equal(searchPath('sv'), '/sv/search/');
    assert.equal(searchFile('en'), 'en/search/index.html');
    assert.ok(RESERVED_SEGMENTS.includes('search'));
    assert.ok(RESERVED_SEGMENTS.includes('pagefind'));
  });

  for (const locale of LOCALES) {
    it(`has the form, the filters from the data and the script (${locale})`, () => {
      const page = renderSearch(locale, { regions: [pirha, eduskunta], years: ['2026', '2025'] });
      assert.match(page, /<form class="vote-filters search-form" role="search"[^>]*data-search>/);
      assert.match(page, /<input type="search" name="q"/);
      assert.match(page, /<option value="pirha" data-level="county">/);
      assert.match(page, /<option value="eduskunta" data-level="parliament">/);
      assert.match(page, /<option value="county">/);
      assert.match(page, /<option value="2026">2026<\/option>/);
      for (const sort of SEARCH_SORTS) assert.match(page, new RegExp(`<option value="${sort}">`));
      assert.match(page, /<script type="module" src="\/assets\/search.js">/);
      const json = page.match(/<script type="application\/json" id="search-strings">(.*?)<\/script>/s);
      assert.ok(json);
      const strings = JSON.parse(json[1]!);
      assert.equal(strings.locale, locale);
      assert.equal(strings.bundle, '/pagefind/');
      assert.equal(strings.prefix, locale === 'fi' ? '/' : `/${locale}/`);
      // Every page links to it from the header.
      assert.match(page, new RegExp(`<a class="icon-btn" href="${searchPath(locale)}"[^>]*aria-current="page"`));
    });
  }

  it('leaves out the level menu when only one level has regions', () => {
    const page = renderSearch('fi', { regions: [pirha], years: [] });
    assert.doesNotMatch(page, /name="level"/);
  });

  it('cannot be broken out of by a string in its JSON', () => {
    const page = renderSearch('fi', { regions: [{ ...pirha, name_fi: '</script><b>' }], years: [] });
    assert.equal(page.match(/<\/script>/g)?.length, page.match(/<script/g)?.length);
  });
});
