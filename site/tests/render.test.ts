import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { VoteSummary } from '../src/db/index.ts';
import { html } from '../src/render/html.ts';
import { renderHome } from '../src/render/home.ts';

const vote: VoteSummary = {
  id: 1,
  held_on: '2025-11-03',
  organisation_fi: 'Pirkanmaan hyvinvointialue',
  organisation_sv: 'Birkalands välfärdsområde',
  body_fi: 'Aluevaltuusto',
  body_sv: 'Välfärdsområdesfullmäktige',
  section_no: '12',
  question: 'Talousarvio <2026>',
  stated_yes: 45,
  stated_no: 30,
  stated_blank: 2,
  stated_absent: 2,
  source_url: 'https://example.org/m/1?a=1&b=2',
};

const overview = { organisations: 1, bodies: 1, meetings: 1, documents: 0 };

describe('html', () => {
  it('escapes interpolated text but not nested html', () => {
    const inner = html`<b>${'<i>'}</b>`;
    assert.equal(html`<p title="${'"x"'}">${inner}</p>`.__html, '<p title="&quot;x&quot;"><b>&lt;i&gt;</b></p>');
  });

  it('drops null, undefined and false', () => {
    assert.equal(html`${null}${undefined}${false}${0}`.__html, '0');
  });
});

describe('renderHome', () => {
  it('sets the language and marks the current locale', () => {
    const page = renderHome('sv', { overview, votes: [] });
    assert.match(page, /<html lang="sv-FI">/);
    assert.match(page, /href="\/sv\/"[^>]*aria-current="page">Svenska/);
    assert.match(page, /Inga omröstningsresultat har publicerats ännu\./);
  });

  it('shows the no-database message when the store is unreachable', () => {
    const page = renderHome('en', { overview: null, votes: [] });
    assert.match(page, /Could not connect to the database/);
    assert.doesNotMatch(page, /stats-heading/);
  });

  it('renders votes escaped, with localised names and the sort script', () => {
    const page = renderHome('sv', { overview, votes: [vote] });
    assert.match(page, /Talousarvio &lt;2026&gt;/);
    assert.match(page, /href="https:\/\/example.org\/m\/1\?a=1&amp;b=2"/);
    assert.match(page, /Välfärdsområdesfullmäktige/);
    assert.match(page, /<script type="module" src="\/assets\/table-sort.js">/);
  });
});
