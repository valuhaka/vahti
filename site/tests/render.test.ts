import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AgendaItem, MeetingSummary, VoteSummary } from '../src/db/index.ts';
import { html } from '../src/render/html.ts';
import { renderHome } from '../src/render/home.ts';
import { renderMeeting } from '../src/render/meeting.ts';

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

const overview = { organisations: 1, bodies: 1, meetings: 1, documents: 0, agendaItems: 0, voteCandidates: 0 };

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
    const page = renderHome('sv', { overview, votes: [], meetings: [] });
    assert.match(page, /<html lang="sv-FI">/);
    assert.match(page, /href="\/sv\/"[^>]*aria-current="page">Svenska/);
    assert.match(page, /Inga omröstningsresultat har publicerats ännu\./);
  });

  it('shows the no-database message when the store is unreachable', () => {
    const page = renderHome('en', { overview: null, votes: [], meetings: [] });
    assert.match(page, /Could not connect to the database/);
    assert.doesNotMatch(page, /stats-heading/);
  });

  it('renders votes escaped, with localised names and the sort script', () => {
    const page = renderHome('sv', { overview, votes: [vote], meetings: [] });
    assert.match(page, /Talousarvio &lt;2026&gt;/);
    assert.match(page, /href="https:\/\/example.org\/m\/1\?a=1&amp;b=2"/);
    assert.match(page, /Välfärdsområdesfullmäktige/);
    assert.match(page, /<script type="module" src="\/assets\/table-sort.js">/);
  });
});

const meeting: MeetingSummary = {
  id: 7,
  held_on: '2025-11-03',
  organisation_fi: 'Pirkanmaan hyvinvointialue',
  organisation_sv: 'Birkalands välfärdsområde',
  body_fi: 'Aluevaltuusto',
  body_sv: 'Välfärdsområdesfullmäktige',
  source_url: 'https://example.org/meeting/7',
  listed_status: 'minutes_unchecked',
  items: 2,
  vote_candidates: 1,
};

const items: AgendaItem[] = [
  {
    id: 1,
    section_no: '104',
    title: 'Investoinnit <2026>',
    text: 'Rivi 1\nJAA 52, EI 27',
    source: 'item_page',
    source_url: 'https://example.org/item/104',
    minutes_url: 'https://example.org/minutes.pdf',
    minutes_page: 3,
    vote_candidate: 1,
    vote_terms: ['äänestettävä', 'jaa'],
  },
  {
    id: 2,
    section_no: '106',
    title: 'Aloite',
    text: 'Merkittiin tiedoksi.',
    source: 'minutes_pdf',
    source_url: 'https://example.org/minutes.pdf',
    minutes_url: 'https://example.org/minutes.pdf',
    minutes_page: 5,
    vote_candidate: 0,
    vote_terms: [],
  },
];

describe('meetings', () => {
  it('lists meetings on the home page with links to their pages', () => {
    const page = renderHome('sv', { overview, votes: [], meetings: [meeting] });
    assert.match(page, /href="\/sv\/meetings\/7\/"/);
    assert.match(page, /Ojusterat protokoll/);
    assert.match(page, /<td class="num" data-sort="1">1<\/td>/);
    assert.match(page, /table-sort\.js/);
  });

  it('renders agenda items with flags, page links and escaped text', () => {
    const page = renderMeeting('fi', { meeting, items });
    assert.match(page, /<h1>Aluevaltuusto 3\.11\.2025<\/h1>/);
    assert.match(page, /§ 104 Investoinnit &lt;2026&gt;/);
    assert.match(page, /<li id="s104" class="candidate" data-candidate="1">/);
    assert.match(page, /Mahdollinen äänestys/);
    assert.match(page, /äänestettävä, jaa/);
    assert.match(page, /href="https:\/\/example.org\/item\/104"/);
    assert.match(page, /href="https:\/\/example.org\/minutes.pdf#page=3"[^>]*>Pöytäkirja, sivu 3</);
    assert.match(page, /<li id="s106" data-candidate="0">/);
    assert.match(page, /item-filter\.js/);
    // The language switcher points at the same meeting in each language.
    assert.match(page, /href="\/en\/meetings\/7\/" lang="en"/);
  });

  it('says when a meeting has not been split yet', () => {
    const page = renderMeeting('en', { meeting: { ...meeting, items: 0, vote_candidates: 0 }, items: [] });
    assert.match(page, /have not been split into agenda items yet/);
    assert.doesNotMatch(page, /item-filter/);
  });
});

describe('layout', () => {
  it('has the theme toggle, hidden until the script shows it, with labels in the page language', () => {
    const page = renderHome('sv', { overview: null, votes: [], meetings: [] });
    assert.match(page, /<button type="button" id="theme-toggle" class="icon-btn abs-right" hidden data-to-dark="Mörkt läge" data-to-light="Ljust läge">/);
    assert.match(page, /<script type="module" src="\/assets\/theme.js">/);
    assert.match(page, /classList.add\('night-mode'\)/);
  });
});
