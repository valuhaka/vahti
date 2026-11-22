import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AgendaItem, MeetingSummary, PersonBallot, Region, VoteBallot, VoteSummary } from '../src/db/index.ts';
import { levelOf } from '../src/levels.ts';
import { html } from '../src/render/html.ts';
import { renderHome } from '../src/render/home.ts';
import { RESERVED_SEGMENTS } from '../src/render/layout.ts';
import { renderMeeting } from '../src/render/meeting.ts';
import { notFoundFile, renderNotFound } from '../src/render/not-found.ts';
import { renderPeople, renderPerson } from '../src/render/person.ts';
import { SAMPLE_PEOPLE } from '../src/sample/people.ts';

const vote: VoteSummary = {
  id: 1,
  meeting_id: 7,
  agenda_item_id: 1,
  held_on: '2025-11-03',
  organisation_slug: 'pirha',
  organisation_fi: 'Pirkanmaan hyvinvointialue',
  organisation_sv: 'Birkalands välfärdsområde',
  body_fi: 'Aluevaltuusto',
  body_sv: 'Välfärdsområdesfullmäktige',
  section_no: '104',
  item_title: 'Investoinnit',
  seq: 1,
  question: 'Talousarvio <2026>',
  yes_means: 'pohjaehdotus',
  no_means: 'Virtasen ehdotus',
  stated_yes: 45,
  stated_no: 30,
  stated_blank: 2,
  stated_absent: null,
  ballots: 3,
  tally: { yes: 2, no: 1, blank: 0, absent: 0 },
  counts: { yes: 45, no: 30, blank: 2, absent: null },
  outcome: 'yes',
  status: 'valid',
  problems: [],
  extracted_by: 'codex',
  source_quote: 'JAA 45, EI 30, tyhjiä 2.',
  source_url: 'https://example.org/m/1?a=1&b=2',
  source_page: null,
};

const ballots: VoteBallot[] = [
  { vote_id: 1, name: 'Virtanen Matti', party: null, choice: 'yes' },
  { vote_id: 1, name: 'Korhonen <Liisa>', party: null, choice: 'yes' },
  { vote_id: 1, name: 'Nieminen Pekka', party: 'kok', choice: 'no' },
];

const pirha: Region = {
  slug: 'pirha',
  name_fi: 'Pirkanmaan hyvinvointialue',
  name_sv: 'Birkalands välfärdsområde',
  kind: 'county',
};

const overview = { organisations: 1, bodies: 1, meetings: 1, documents: 0, agendaItems: 0, voteCandidates: 0, votes: 0 };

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
    const page = renderHome('sv', { overview, votes: [], meetings: [], regions: [] });
    assert.match(page, /<html lang="sv-FI">/);
    assert.match(page, /href="\/sv\/"[^>]*aria-current="page">Svenska/);
    assert.match(page, /Inga omröstningsresultat har publicerats ännu\./);
  });

  it('shows the no-database message when the store is unreachable', () => {
    const page = renderHome('en', { overview: null, votes: [], meetings: [], regions: [] });
    assert.match(page, /Could not connect to the database/);
    assert.doesNotMatch(page, /stats-heading/);
  });

  it('renders votes as escaped cards with localised names', () => {
    const page = renderHome('sv', { overview, votes: [vote], meetings: [], regions: [] });
    assert.match(page, /Talousarvio &lt;2026&gt;/);
    assert.match(page, /Välfärdsområdesfullmäktige/);
    // A card per vote, linking to the vote on the meeting page; a missing count is a dash.
    assert.match(page, /<li class="vote-card">/);
    assert.match(page, /href="\/sv\/meetings\/7\/#v1">§ 104 Talousarvio/);
    assert.match(page, /Resultat: <strong>Ja \(pohjaehdotus\)<\/strong>/);
    assert.match(page, /<li class="count-yes">Ja <strong>45<\/strong><\/li>/);
    assert.match(page, /<li class="count-absent">Frånvarande <strong>–<\/strong><\/li>/);
    assert.match(page, /<span class="bar-yes" style="flex-grow: 45"><\/span>/);
    assert.doesNotMatch(page, /bar-absent/);
    assert.doesNotMatch(page, /class="badge"/);
  });

  it('marks votes that failed a check', () => {
    const review: VoteSummary = { ...vote, status: 'needs_review', problems: ['quote_not_found'] };
    const page = renderHome('fi', { overview, votes: [review], meetings: [], regions: [] });
    assert.match(page, /<span class="badge">Tarkistettava<\/span>/);
  });
});

const meeting: MeetingSummary = {
  id: 7,
  held_on: '2025-11-03',
  organisation_slug: 'pirha',
  organisation_fi: 'Pirkanmaan hyvinvointialue',
  organisation_sv: 'Birkalands välfärdsområde',
  body_fi: 'Aluevaltuusto',
  body_sv: 'Välfärdsområdesfullmäktige',
  source_url: 'https://example.org/meeting/7',
  listed_status: 'minutes_unchecked',
  items: 2,
  vote_candidates: 1,
  votes: 0,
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
    const page = renderHome('sv', { overview, votes: [], meetings: [{ ...meeting, votes: 2 }], regions: [pirha] });
    assert.match(page, /href="\/sv\/meetings\/7\/"/);
    assert.match(page, /Ojusterat protokoll/);
    assert.match(page, /<td class="num" data-sort="2">2<\/td>/);
    // Only the votes column: items and keyword candidates are for the meeting page.
    assert.doesNotMatch(page, /Möjliga omröstningar/);
    assert.match(page, /table-sort\.js/);
  });

  it('lists only the latest meetings on the front page, and every one on a level page', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...meeting, id: 100 + i }));
    const data = { overview, votes: [], meetings: many, regions: [pirha] };
    const home = renderHome('fi', data);
    assert.equal(home.match(/href="\/meetings\/1\d\d\/"/g)?.length, 10);
    assert.match(home, /Kaikki kokoukset löytyvät/);
    const level = renderHome('fi', data, { kind: 'level', level: 'county' });
    assert.equal(level.match(/href="\/meetings\/1\d\d\/"/g)?.length, 12);
  });

  it('renders agenda items with flags, page links and escaped text', () => {
    const page = renderMeeting('fi', { meeting, items, region: pirha });
    assert.match(page, /<h1 id="meeting-heading">Aluevaltuusto 3\.11\.2025<\/h1>/);
    // Breadcrumbs: front page, level, region, then the meeting itself.
    assert.match(
      page,
      /<li><a href="\/">Etusivu<\/a><\/li>\n<li><a href="\/wellbeing-counties\/">Hyvinvointialueet<\/a><\/li>\n<li><a href="\/pirha\/">Pirkanmaan hyvinvointialue<\/a><\/li>\n<li><span aria-current="page">Aluevaltuusto 3\.11\.2025<\/span><\/li>/,
    );
    assert.match(page, /<a href="\/wellbeing-counties\/" aria-current="page">Hyvinvointialueet<\/a>/);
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

  it('shows each vote under its item, with counts, result, quote and ballots', () => {
    const page = renderMeeting('fi', { meeting: { ...meeting, votes: 1 }, items, votes: [vote], ballots });
    assert.match(page, /<h2 id="votes-heading">Äänestykset tässä kokouksessa \(1\)<\/h2>/);
    assert.match(page, /<h3><a href="\/meetings\/7\/#v1">§ 104 Talousarvio &lt;2026&gt;<\/a><\/h3>/);
    // The cards on a meeting page leave out the date and body the heading already gives.
    assert.doesNotMatch(page, /card-meta/);
    const item = page.slice(page.indexOf('<li id="s104"'), page.indexOf('<li id="s106"'));
    assert.match(item, /<section class="vote" id="v1">/);
    assert.match(item, /Äänestys 1: Talousarvio &lt;2026&gt;/);
    assert.match(item, /Jaa: pohjaehdotus · Ei: Virtasen ehdotus/);
    assert.match(item, /<td class="num count-yes">45<\/td><td class="num count-no">30<\/td><td class="num count-blank">2<\/td><td class="num count-absent">–<\/td>/);
    assert.match(item, /Tulos: <strong>Jaa \(pohjaehdotus\)<\/strong>/);
    assert.match(item, /JAA 45, EI 30, tyhjiä 2\./);
    assert.match(item, /Nimetyt äänet \(3\)/);
    assert.match(item, /<dt>Jaa \(2\)<\/dt>\n<dd>Virtanen Matti, Korhonen &lt;Liisa&gt;<\/dd>/);
    assert.match(item, /<dt>Ei \(1\)<\/dt>\n<dd>Nieminen Pekka <span class="muted">kok<\/span><\/dd>/);
    // A found vote replaces the keyword flag.
    assert.doesNotMatch(item, /Mahdollinen äänestys/);
    assert.match(page, /item-filter\.js/);
  });

  it('shows why a vote needs review, and says when there are no named ballots', () => {
    const review: VoteSummary = { ...vote, status: 'needs_review', problems: ['count_mismatch: yes stated 45, ballots tally 2'] };
    const page = renderMeeting('en', { meeting, items, votes: [review], ballots: [] });
    assert.match(page, /<span class="badge">To check<\/span>/);
    assert.match(page, /Check: <code>count_mismatch: yes stated 45, ballots tally 2<\/code>/);
    assert.match(page, /The minutes list no named ballots\./);
  });

  it('says when a meeting has not been split yet', () => {
    const page = renderMeeting('en', { meeting: { ...meeting, items: 0, vote_candidates: 0 }, items: [] });
    assert.match(page, /have not been split into agenda items yet/);
    assert.doesNotMatch(page, /item-filter/);
  });
});

describe('layout', () => {
  it('has the theme toggle, hidden until the script shows it, with labels in the page language', () => {
    const page = renderHome('sv', { overview: null, votes: [], meetings: [], regions: [] });
    assert.match(page, /<button type="button" id="theme-toggle" class="text-btn" hidden data-to-dark="Mörkt läge" data-to-light="Ljust läge">/);
    assert.match(page, /<script type="module" src="\/assets\/theme.js">/);
    assert.match(page, /classList.add\('night-mode'\)/);
  });
});

describe('hero and regions', () => {
  const other: MeetingSummary = { ...meeting, id: 8, organisation_slug: 'tampere', items: 5, vote_candidates: 4 };
  const tampere: Region = { slug: 'tampere', name_fi: 'Tampere', name_sv: 'Tammerfors', kind: 'municipality' };

  it('puts the two finders, area and representative, above the lists', () => {
    const page = renderHome('fi', { overview, votes: [], meetings: [meeting], regions: [pirha] });
    assert.match(page, /<h1 id="hero-heading">Miten päättäjäsi äänestävät\?<\/h1>/);
    assert.ok(page.indexOf('class="finders"') < page.indexOf('id="meetings"'));
    assert.match(page, /<h2>Oma alue<\/h2>/);
    assert.match(page, /<form class="finder" role="search" method="get" action="\/person\/">/);
    assert.match(page, /<input type="search" id="person-q" name="q"/);
    assert.match(page, /<a href="\/" aria-current="page">Etusivu<\/a>/);
    assert.doesNotMatch(page, /class="breadcrumbs"/);
  });

  it('offers only the one region, selected, while there is one', () => {
    const page = renderHome('sv', { overview, votes: [], meetings: [meeting], regions: [pirha] });
    assert.match(page, /<label for="region">Välj område<\/label>/);
    assert.match(page, /<option value="\/sv\/pirha\/" selected>Birkalands välfärdsområde<\/option>/);
    assert.doesNotMatch(page, /Välj i listan/);
    assert.match(page, /region-select\.js/);
  });

  it('starts the area finder on a prompt once there are more, and filters a region page', () => {
    const data = { overview, votes: [], meetings: [meeting, other], regions: [pirha, tampere] };
    const home = renderHome('fi', data);
    assert.match(home, /<option value="" selected>Valitse listasta<\/option>/);
    assert.doesNotMatch(home, /<a href="">/);

    const page = renderHome('fi', data, { kind: 'region', region: tampere });
    assert.match(page, /<h1 id="hero-heading">Tampere<\/h1>/);
    // No subtitles: the breadcrumbs say which level the region is on.
    assert.doesNotMatch(page, /class="eyebrow"|class="lead"/);
    assert.match(page, /<li><a href="\/municipalities\/">Kunnat<\/a><\/li>\n<li><span aria-current="page">Tampere<\/span><\/li>/);
    assert.match(page, /<dt>Kokoukset<\/dt><dd>1<\/dd>/);
    assert.match(page, /<title>Tampere · Vahti<\/title>/);
    assert.match(page, /href="\/meetings\/8\/"/);
    assert.doesNotMatch(page, /href="\/meetings\/7\/"/);
    // The language switcher stays on the region.
    assert.match(page, /href="\/sv\/tampere\/" lang="sv"/);
  });
});

describe('levels', () => {
  const eduskunta: Region = { slug: 'eduskunta', name_fi: 'Eduskunta', name_sv: 'Riksdagen', kind: 'parliament' };
  const luvn: Region = {
    slug: 'luvn',
    name_fi: 'Länsi-Uudenmaan hyvinvointialue',
    name_sv: 'Västra Nylands välfärdsområde',
    kind: 'county',
  };
  const luvnMeeting: MeetingSummary = { ...meeting, id: 9, organisation_slug: 'luvn', items: 2, vote_candidates: 0 };
  const eduskuntaMeeting: MeetingSummary = { ...meeting, id: 10, organisation_slug: 'eduskunta', items: 6, vote_candidates: 3 };
  const data = {
    overview,
    votes: [],
    meetings: [meeting, luvnMeeting, eduskuntaMeeting],
    regions: [eduskunta, luvn, pirha],
  };

  it('maps organisation kinds to levels', () => {
    assert.equal(levelOf('parliament'), 'parliament');
    assert.equal(levelOf('county'), 'county');
    assert.equal(levelOf('municipality'), 'municipality');
    assert.equal(levelOf('joint_authority'), null);
  });

  it('puts the levels in the main menu and as cards in every language, with Kunnat coming soon', () => {
    const fi = renderHome('fi', data);
    const menu = fi.slice(fi.indexOf('class="main-nav"'), fi.indexOf('</nav>', fi.indexOf('class="main-nav"')));
    assert.match(menu, /<a href="\/parliament\/">Eduskunta<\/a>/);
    assert.match(menu, /<a href="\/wellbeing-counties\/">Hyvinvointialueet<\/a>/);
    assert.match(menu, /<a href="\/municipalities\/">Kunnat<\/a>/);
    assert.ok(menu.indexOf('>Eduskunta<') < menu.indexOf('>Hyvinvointialueet<'));
    assert.ok(menu.indexOf('>Hyvinvointialueet<') < menu.indexOf('>Kunnat<'));
    assert.match(fi, /<a class="level-card" href="\/municipalities\/">\n<span class="level-name">Kunnat<\/span>/);
    assert.match(fi, /<span class="level-meta"><span class="soon">tulossa<\/span><\/span>/);

    const sv = renderHome('sv', data);
    assert.match(sv, /<a href="\/sv\/wellbeing-counties\/">Välfärdsområden<\/a>/);
    assert.match(sv, /<span class="soon">kommer<\/span>/);
    const en = renderHome('en', data);
    assert.match(en, /<a href="\/en\/parliament\/">Parliament<\/a>/);
    assert.match(en, /<span class="soon">coming soon<\/span>/);
  });

  it('groups the area finder by level, without Eduskunta', () => {
    const page = renderHome('fi', data);
    assert.match(page, /<option value="" selected>Valitse listasta<\/option>/);
    // One group needs no heading; Eduskunta is not an area.
    assert.match(page, /<option value="\/luvn\/">Länsi-Uudenmaan hyvinvointialue<\/option>/);
    assert.doesNotMatch(page, /<option value="\/eduskunta\/"/);
    assert.doesNotMatch(page, /<optgroup/);
  });

  it('filters a level page and its drop-down to that level', () => {
    const page = renderHome('fi', data, { kind: 'level', level: 'county' });
    assert.match(page, /<title>Hyvinvointialueet · Vahti<\/title>/);
    assert.match(page, /<a href="\/wellbeing-counties\/" aria-current="page">Hyvinvointialueet<\/a>/);
    assert.match(page, /<option value="\/wellbeing-counties\/" selected>Kaikki hyvinvointialueet<\/option>/);
    assert.match(page, /<option value="\/luvn\/">Länsi-Uudenmaan hyvinvointialue<\/option>/);
    assert.doesNotMatch(page, /<option value="\/eduskunta\/"/);
    assert.doesNotMatch(page, /<optgroup/);
    assert.match(page, /<dt>Kokoukset<\/dt><dd>2<\/dd>/);
    assert.match(page, /href="\/meetings\/9\/"/);
    assert.doesNotMatch(page, /href="\/meetings\/10\/"/);
    assert.match(page, /href="\/sv\/wellbeing-counties\/" lang="sv"/);
  });

  it('presents parliament votes from open data, without keyword candidates', () => {
    const plenary: VoteSummary = {
      ...vote,
      id: 20,
      meeting_id: 10,
      organisation_slug: 'eduskunta',
      organisation_fi: 'Eduskunta',
      organisation_sv: 'Riksdagen',
      body_fi: 'Täysistunto',
      body_sv: 'Plenum',
      section_no: '3.2',
      item_title: 'Pääluokka 26 Sisäministeriön hallinnonala',
      question: '26.01.50, mietintö / 5',
      extracted_by: 'source',
      source_quote: null,
    };
    const page = renderHome('fi', { ...data, votes: [plenary] }, { kind: 'level', level: 'parliament' });
    assert.match(page, /eduskunnan avoimesta datasta/);
    assert.doesNotMatch(page, /Mahdolliset äänestykset/);
    // The terse question is no longer shown as a subtitle under the item title.
    assert.doesNotMatch(page, /26\.01\.50, mietintö/);
    assert.match(page, /<dt>Äänestykset<\/dt><dd>1<\/dd>/);
    assert.match(page, /#v20">§ 3\.2 Pääluokka 26 Sisäministeriön hallinnonala<\/a>/);
    // One organisation: the cards leave its name out.
    assert.match(page, /<p class="card-meta"><time datetime="2025-11-03">3\.11\.2025<\/time> · Täysistunto<\/p>/);
    // Parliament has the name search for MPs.
    assert.match(page, /action="\/person\/"/);
    // The Eduskunta region page reads the same.
    const region = renderHome('fi', { ...data, votes: [plenary] }, { kind: 'region', region: eduskunta });
    assert.match(region, /eduskunnan avoimesta datasta/);
  });

  it('marks the level of a region page and lists only its level', () => {
    const page = renderHome('sv', data, { kind: 'region', region: luvn });
    assert.match(page, /<a href="\/sv\/wellbeing-counties\/" aria-current="page">Välfärdsområden<\/a>/);
    assert.match(page, /<option value="\/sv\/wellbeing-counties\/">Alla välfärdsområden<\/option>/);
    assert.match(page, /<option value="\/sv\/luvn\/" selected>Västra Nylands välfärdsområde<\/option>/);
    assert.doesNotMatch(page, /<option value="\/sv\/eduskunta\/"/);
  });

  it('has no drop-down on a level with only one region', () => {
    const page = renderHome('fi', data, { kind: 'level', level: 'parliament' });
    assert.doesNotMatch(page, /data-region-select/);
    assert.doesNotMatch(page, /region-select\.js/);
  });

  it('shows Kunnat as coming soon, without a drop-down or tables', () => {
    const page = renderHome('fi', data, { kind: 'level', level: 'municipality' });
    assert.match(page, /<h1 id="hero-heading">Kunnat<\/h1>/);
    assert.match(page, /Tämän tason tietoja ei ole vielä kerätty/);
    assert.match(page, /<a href="\/municipalities\/" aria-current="page">Kunnat<\/a>/);
    assert.doesNotMatch(page, /data-region-select/);
    assert.doesNotMatch(page, /<table/);
    assert.doesNotMatch(page, /class="figures"/);
    assert.doesNotMatch(page, /region-select\.js/);
    assert.match(renderHome('en', data, { kind: 'level', level: 'municipality' }), /Data for this level has not been collected yet/);
  });

  it('reserves the level segments so no region slug can take them', () => {
    for (const segment of ['parliament', 'wellbeing-counties', 'municipalities']) {
      assert.ok(RESERVED_SEGMENTS.includes(segment), segment);
    }
  });
});


describe('representative page', () => {
  const orpo = SAMPLE_PEOPLE[0]!;
  const ballot: PersonBallot = {
    vote_id: 1,
    held_on: '2025-11-03',
    organisation_slug: 'eduskunta',
    body_fi: 'Eduskunta',
    body_sv: 'Riksdagen',
    section_no: '4',
    question: 'Talousarvio <2026>',
    yes_means: 'Valiokunnan mietintö',
    no_means: 'Vastalause',
    choice: 'no',
    outcome: 'yes',
    party_majority: 'yes',
    source_url: 'https://example.org/ptk',
    source_page: 3,
  };

  it('shows the sample profile, marked as a mock-up, with an empty votes list', () => {
    const page = renderPerson('fi', { person: orpo, ballots: [] });
    assert.match(page, /<h1 id="person-heading">Petteri Orpo<\/h1>/);
    assert.match(page, /<p>Kansallinen Kokoomus \(KOK\)<\/p>/);
    assert.match(page, /class="mock-note">Malli:/);
    assert.match(page, /<dt>Sähköposti<\/dt><dd><a href="mailto:petteri.orpo@eduskunta.fi">/);
    assert.match(page, /<dt>Kotisivu 1<\/dt>/);
    assert.match(page, /<dt>Kotisivu 2<\/dt>/);
    assert.match(page, /<span class="soon">esimerkki<\/span>/);
    assert.match(page, /<td>Pääministeri<\/td>/);
    assert.match(page, /<td>Varsinais-Suomen vaalipiiri<\/td>/);
    assert.match(page, /<td>2023–2027<\/td>/);
    assert.match(page, /<dt>Läsnäolo<\/dt><dd>–<\/dd>/);
    assert.match(page, /<form class="vote-filters"[^>]* hidden data-person-filter>/);
    assert.match(page, /Äänestyksiä ei ole vielä kerätty\./);
    assert.match(page, /person-filter\.js/);
    assert.match(page, /href="\/sv\/person\/petteri-orpo\/" lang="sv"/);
  });

  it('translates the profile', () => {
    const sv = renderPerson('sv', { person: orpo, ballots: [] });
    assert.match(sv, /<p>Samlingspartiet \(KOK\)<\/p>/);
    assert.match(sv, /<td>Statsminister<\/td>/);
    assert.match(sv, /<td>Egentliga Finlands valkrets<\/td>/);
    const en = renderPerson('en', { person: orpo, ballots: [] });
    assert.match(en, /No votes have been collected yet\./);
    assert.match(en, /<option value="">All bodies<\/option>/);
  });

  it('lists ballots with the data the filters need, and computes the figures', () => {
    const absent: PersonBallot = { ...ballot, vote_id: 2, choice: 'absent', question: 'Toinen' };
    const page = renderPerson('fi', { person: orpo, ballots: [ballot, absent] });
    assert.match(page, /<tr data-body="Eduskunta" data-choice="no" data-against="1" data-text="talousarvio &lt;2026&gt;">/);
    assert.match(page, /data-choice="absent" data-against="0"/);
    assert.match(page, /<td><strong>Ei<\/strong><\/td>/);
    assert.match(page, /<dt>Äänestykset<\/dt><dd>2<\/dd>/);
    assert.match(page, /<dt>Läsnäolo<\/dt><dd>50 %<\/dd>/);
    assert.match(page, /<dt>Puolueen linjassa<\/dt><dd>0 %<\/dd>/);
    assert.doesNotMatch(page, /votesEmpty|ei ole vielä kerätty/);
  });

  it('lists the profiles on the index, and the header links it', () => {
    const page = renderPeople('en', SAMPLE_PEOPLE);
    assert.match(page, /<a href="\/en\/person\/petteri-orpo\/">Petteri Orpo<\/a>/);
    assert.match(page, /<a href="\/en\/person\/" aria-current="page">Representatives<\/a>/);
    assert.ok(RESERVED_SEGMENTS.includes('person'));
  });
});

describe('not found page', () => {
  it('is written where Cloudflare looks for it, per locale', () => {
    assert.equal(notFoundFile('fi'), '404.html');
    assert.equal(notFoundFile('sv'), 'sv/404.html');
    assert.equal(notFoundFile('en'), 'en/404.html');
  });

  it('links back to the locale front page', () => {
    const page = renderNotFound('sv');
    assert.match(page, /<html lang="sv/);
    assert.match(page, /Sidan hittades inte/);
    assert.match(page, /<a href="\/sv\/">Till startsidan<\/a>/);
  });
});
