import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import type { Choice, Person, PersonBallot, PersonSeat } from '../db/index.ts';
import { html, raw, type SafeHtml } from './html.ts';
import { layout, peoplePath, personPath } from './layout.ts';

export interface PersonData {
  person: Person;
  ballots: readonly PersonBallot[];
}

function choiceLabel(choice: Choice | 'tie', locale: Locale): string {
  const t = getDictionary(locale);
  return choice === 'tie' ? t.person.tie : t.votes[choice];
}

function bodyName(row: { body_fi: string; body_sv: string | null }, locale: Locale): string {
  return localisedName({ name_fi: row.body_fi, name_sv: row.body_sv }, locale);
}

function partyName(person: Person, locale: Locale): string | null {
  if (!person.party_fi) return null;
  const name = localisedName({ name_fi: person.party_fi, name_sv: person.party_sv }, locale);
  return person.party_abbreviation ? `${name} (${person.party_abbreviation})` : name;
}

function seatRow(seat: PersonSeat, locale: Locale): SafeHtml {
  const t = getDictionary(locale).person;
  const term = `${seat.term_starts}–${seat.term_ends ?? ''}`;
  const constituency =
    seat.constituency_fi && localisedName({ name_fi: seat.constituency_fi, name_sv: seat.constituency_sv }, locale);
  return html`<tr>
<td>${bodyName(seat, locale)}</td>
<td>${t.roles[seat.role]}</td>
<td>${constituency || html`<span class="muted">–</span>`}</td>
<td>${term}</td>
</tr>
`;
}

/** Share of `part` in `whole` as a whole percent, or a dash with no data. */
function percent(part: number, whole: number, locale: Locale): string {
  return whole === 0 ? '–' : `${formatNumber(Math.round((100 * part) / whole), locale)} %`;
}

/**
 * The votes table and its filters. Every row carries the values the filters
 * test (data-body, data-choice, data-against, data-text), so
 * src/client/person-filter.ts can hide rows without knowing the columns.
 * The filters are hidden in the HTML and shown by that script.
 */
function votesSection(person: Person, ballots: readonly PersonBallot[], locale: Locale): SafeHtml {
  const t = getDictionary(locale);
  const p = t.person;
  const bodies = [...new Map(person.seats.map((s) => [bodyName(s, locale), s])).keys()];
  const choices: Choice[] = ['yes', 'no', 'blank', 'absent'];
  const against = (b: PersonBallot) =>
    b.party_majority !== null && b.choice !== 'absent' && b.choice !== b.party_majority;

  const rows = ballots.map(
    (b) => html`<tr data-body="${bodyName(b, locale)}" data-choice="${b.choice}" data-against="${against(b) ? '1' : '0'}" data-text="${b.question.toLowerCase()}">
<td data-sort="${b.held_on}">${formatDate(b.held_on, locale)}</td>
<td>${bodyName(b, locale)}</td>
<td>${b.section_no ? `§ ${b.section_no} ` : ''}${b.question} <a href="${b.source_url}" rel="external">${t.votes.source}</a></td>
<td><strong>${choiceLabel(b.choice, locale)}</strong></td>
<td>${b.party_majority ? choiceLabel(b.party_majority, locale) : '–'}</td>
<td>${b.outcome ? choiceLabel(b.outcome, locale) : '–'}</td>
</tr>
`,
  );

  return html`<section id="votes" aria-labelledby="votes-heading">
<h2 id="votes-heading">${p.votesHeading}</h2>
<p>${p.votesIntro}</p>
<form class="vote-filters" aria-label="${p.filter}" hidden data-person-filter>
<input type="search" name="q" placeholder="${p.search}" aria-label="${p.search}">
<select name="body" aria-label="${p.body}">
<option value="">${p.allBodies}</option>
${bodies.map((b) => html`<option value="${b}">${b}</option>\n`)}</select>
<select name="choice" aria-label="${p.choice}">
<option value="">${p.allChoices}</option>
${choices.map((c) => html`<option value="${c}">${choiceLabel(c, locale)}</option>\n`)}</select>
<label><input type="checkbox" name="against"> ${p.againstParty}</label>
<output class="muted" data-label="${p.shown}" aria-live="polite"></output>
</form>
<div class="scroll">
<table class="sortable person-votes">
<thead>
<tr>
<th scope="col" data-type="text">${p.date}</th>
<th scope="col" data-type="text">${p.body}</th>
<th scope="col" data-type="text">${p.question}</th>
<th scope="col" data-type="text">${p.choice}</th>
<th scope="col" data-type="text">${p.partyMajority}</th>
<th scope="col" data-type="text">${p.outcome}</th>
</tr>
</thead>
<tbody>
${rows.length > 0 ? rows : html`<tr class="empty"><td colspan="6" class="muted">${p.votesEmpty}</td></tr>\n`}</tbody>
</table>
</div>
</section>`;
}

export function renderPerson(locale: Locale, data: PersonData): string {
  const t = getDictionary(locale);
  const p = t.person;
  const { person, ballots } = data;
  const present = ballots.filter((b) => b.choice !== 'absent');
  const withParty = present.filter((b) => b.party_majority !== null);
  const figures: [string, string][] = [
    [p.voteCount, formatNumber(ballots.length, locale)],
    [p.attendance, percent(present.length, ballots.length, locale)],
    [p.partyLine, percent(withParty.filter((b) => b.choice === b.party_majority).length, withParty.length, locale)],
  ];
  const example = (on: boolean) => on && html` <span class="soon">${p.example}</span>`;
  const emails = person.links.filter((l) => l.kind === 'email');
  const sites = person.links.filter((l) => l.kind === 'website');
  const party = partyName(person, locale);

  const body = html`<p class="back"><a href="${peoplePath(locale)}">← ${p.indexTitle}</a></p>
${person.sample && html`<p class="mock-note">${p.mockNote}</p>`}
<section class="hero person-hero" aria-labelledby="person-heading">
<div class="hero-text">
<h1 id="person-heading">${person.full_name}</h1>
${party && html`<p>${party}</p>`}
</div>
<dl class="contact" aria-label="${p.contact}">
${emails.map((l) => html`<div><dt>${p.email}</dt><dd><a href="${l.url}">${l.label}</a>${example(l.example)}</dd></div>\n`)}${sites.map(
    (l, i) =>
      html`<div><dt>${p.website}${sites.length > 1 ? ` ${i + 1}` : ''}</dt><dd><a href="${l.url}" rel="external">${l.label}</a>${example(l.example)}</dd></div>\n`,
  )}</dl>
<dl class="hero-figures" aria-label="${p.figures}">
${figures.map(([label, value]) => html`<div><dt>${label}</dt><dd>${value}</dd></div>\n`)}</dl>
</section>
<section aria-labelledby="seats-heading">
<h2 id="seats-heading">${p.seatsHeading}</h2>
<div class="scroll">
<table>
<thead>
<tr><th scope="col">${p.body}</th><th scope="col">${p.role}</th><th scope="col">${p.constituency}</th><th scope="col">${p.term}</th></tr>
</thead>
<tbody>
${person.seats.map((s) => seatRow(s, locale))}</tbody>
</table>
</div>
</section>
${votesSection(person, ballots, locale)}`;

  return layout({
    locale,
    title: person.full_name,
    body,
    scripts: ['person-filter', ...(ballots.length > 0 ? ['table-sort'] : [])],
    pathFor: (l) => personPath(l, person.slug),
  });
}

/** The representatives index: for now, the sample profiles. */
export function renderPeople(locale: Locale, people: readonly Person[]): string {
  const p = getDictionary(locale).person;
  const body = html`<h1>${p.indexTitle}</h1>
<p>${p.indexIntro}</p>
<ul class="people">
${people.map(
  (person) =>
    html`<li><a href="${personPath(locale, person.slug)}">${person.full_name}</a>${
      person.party_abbreviation && html` <span class="muted">${person.party_abbreviation}</span>`
    }${person.sample && raw(' ')}${person.sample && html`<span class="soon">${p.example}</span>`}</li>\n`,
)}</ul>`;
  return layout({ locale, title: p.indexTitle, body, pathFor: peoplePath });
}
