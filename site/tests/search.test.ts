import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Region, VoteSummary } from '../src/db/index.ts';
import { LOCALES } from '../src/i18n/index.ts';
import { RESERVED_SEGMENTS } from '../src/render/layout.ts';
import { renderLanding } from '../src/render/landing.ts';
import { SEARCH_EXAMPLES, searchBox, searchHref } from '../src/render/search.ts';
import { searchRecord, searchRecords } from '../src/search.ts';

const vote: VoteSummary = {
  id: 34,
  uuid: null,
  meeting_id: 12,
  agenda_item_id: 1,
  held_on: '2025-11-03',
  organisation_slug: 'pirha',
  organisation_fi: 'Pirkanmaan hyvinvointialue',
  organisation_sv: 'Birkalands välfärdsområde',
  body_fi: 'Aluevaltuusto',
  body_sv: 'Välfärdsområdesfullmäktige',
  body_kind: 'council',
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
    const r = searchRecord(vote, pirha);
    assert.equal(r.url, '/kokoukset/12/#v34');
    assert.equal(r.language, 'fi');
    for (const text of ['Talousarvio 2026', 'Kouluverkon muutosesitys', 'Virtasen ehdotus', 'Aluevaltuusto', 'Pirkanmaan hyvinvointialue', 'Birkalands']) {
      assert.ok(r.content.includes(text), text);
    }
    assert.deepEqual(r.filters, { level: ['county'] });
  });

  it('carry what a result card shows, in every language', () => {
    const { meta } = searchRecord(vote, pirha);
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
    const r = searchRecord(plenary, eduskunta);
    assert.equal(r.meta.title, '§ 104 Hallituksen esitys koulumatkatuesta');
    assert.equal(r.meta.detail, 'Ehdotus 2');
    assert.equal(r.meta.yes, undefined);
    assert.equal(r.meta.review, '1');
    assert.deepEqual(r.filters, { level: ['parliament'] });
  });

  it('come one per vote, with each vote’s own region', () => {
    const records = searchRecords([vote, { ...vote, id: 35, organisation_slug: 'eduskunta' }], [pirha, eduskunta]);
    assert.deepEqual(records.map((r) => r.filters.level), [['county'], ['parliament']]);
  });
});

describe('search box on the front page', () => {
  for (const locale of LOCALES) {
    it(`sits above the cards, with the level menu, the examples and the script (${locale})`, () => {
      const page = renderLanding(locale, { levels: ['parliament', 'county'] });
      const box = page.indexOf('data-search-box');
      assert.ok(box > 0 && box < page.indexOf('data-landing-cards'));
      // The question stays as the page's heading, for screen readers only.
      assert.match(page, /<h1 id="hero-heading" class="sr-only">/);
      assert.match(page, /<div class="landing-search" hidden data-search-box>/);
      assert.match(page, /<input type="search" name="q"/);
      assert.match(page, /<option value="parliament">/);
      assert.match(page, /<option value="county">/);
      assert.doesNotMatch(page, /<option value="municipality">/);
      // Level is the only filter.
      assert.equal(page.match(/<select /g)?.length, 1);
      for (const q of SEARCH_EXAMPLES) {
        assert.ok(page.includes(`href="${searchHref(locale, q)}" data-search-example="${q}"><em>${q}</em></a>`), q);
      }
      assert.match(page, /<script type="module" src="\/assets\/search.js">/);
      const json = page.match(/<script type="application\/json" id="search-strings">(.*?)<\/script>/s);
      assert.ok(json);
      const strings = JSON.parse(json[1]!);
      assert.equal(strings.locale, locale);
      assert.equal(strings.bundle, '/pagefind/');
      assert.equal(strings.prefix, locale === 'fi' ? '/' : `/${locale}/`);
    });
  }

  it('reads "Hae esimerkiksi: alijäämä, ukraina, maahanmuutto", the words in italics', () => {
    const text = renderLanding('fi').match(/<p class="search-examples">(.*?)<\/p>/s)?.[1]?.replace(/<[^>]+>/g, '');
    assert.equal(text, 'Hae esimerkiksi: alijäämä, ukraina, maahanmuutto');
  });

  it('links the examples to a search on the front page of the same language', () => {
    assert.equal(searchHref('fi', 'alijäämä'), '/?q=alij%C3%A4%C3%A4m%C3%A4');
    assert.equal(searchHref('sv', 'ukraina'), '/sv/?q=ukraina');
    assert.deepEqual([...SEARCH_EXAMPLES], ['alijäämä', 'ukraina', 'maahanmuutto']);
  });

  it('leaves out the level menu with one level, and no page has its own search address', () => {
    assert.equal(searchBox('fi', ['county']).__html.includes('name="level"'), false);
    assert.ok(RESERVED_SEGMENTS.includes('pagefind'));
    assert.ok(!RESERVED_SEGMENTS.includes('search'));
    assert.doesNotMatch(renderLanding('fi'), /href="\/search\/"/);
  });
});
