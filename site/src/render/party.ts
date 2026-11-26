/**
 * Party pages: /party/ lists every party with members or votes, and
 * /party/{slug}/ shows one party like a representative's page: its name and
 * figures, its people in Eduskunta and each council, then how it voted.
 */
import type { Choice } from '../db/index.ts';
import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import { cohesion, isParliamentaryGroup, memberCount, seatCount, type PartyData, type PartyGroup } from '../parties.ts';
import { LEVELS } from '../levels.ts';
import { html, type SafeHtml } from './html.ts';
import { peek } from './card-table.ts';
import { layout, meetingPath, partiesPath, partyPath, personPath, regionPath } from './layout.ts';
import { partyAbbreviationShown, partyName } from './person.ts';
import { countyFigure, parliamentFigure, seatLegend } from './seat-figures.ts';
import type { CountyMapFile, FigureSeat } from '../seat-figures.ts';
import { CHOICES, outcomeText, voteLabel } from './vote.ts';

function percentText(share: number | null, locale: Locale): string {
  return share === null ? '–' : `${formatNumber(Math.round(100 * share), locale)} %`;
}

function bodyName(row: { body_fi: string; body_sv: string | null }, locale: Locale): string {
  return localisedName({ name_fi: row.body_fi, name_sv: row.body_sv }, locale);
}

function choiceText(choice: Choice | null, locale: Locale): string {
  return choice === null ? '–' : getDictionary(locale).votes[choice];
}

/** One organisation's members: a heading and a sortable table. */
function groupSection(group: PartyGroup, index: number, locale: Locale): SafeHtml {
  const t = getDictionary(locale);
  const p = t.person;
  const name = localisedName({ name_fi: group.organisation_fi, name_sv: group.organisation_sv }, locale);
  const districts = group.members.some((m) => m.constituency_fi);
  const roles = group.members.some((m) => m.roles.length > 0);
  const roleNames: Record<string, string> = p.roles;
  const id = `group-${index}`;
  return html`<section aria-labelledby="${id}">
<h2 id="${id}">${group.organisation_slug ? html`<a href="${regionPath(locale, group.organisation_slug)}">${name}</a>` : name} <span class="muted count">${formatNumber(group.members.length, locale)}</span></h2>
${
  !districts && !roles
    ? html`<ul class="name-columns">
${group.members.map((m) => html`<li>${m.slug ? html`<a href="${personPath(locale, m.slug)}">${m.name}</a>` : m.name}</li>\n`)}</ul>`
    : html`<div class="scroll">
<table class="sortable party-members">
<thead><tr>
<th scope="col" data-type="text">${p.name}</th>
${districts && html`<th scope="col" data-type="text">${p.constituency}</th>`}
${roles && html`<th scope="col" data-type="text">${p.role}</th>`}
</tr></thead>
<tbody>
${group.members.map(
  (m) => html`<tr>
<td>${m.slug ? html`<a href="${personPath(locale, m.slug)}">${m.name}</a>` : m.name}</td>
${districts && html`<td>${m.constituency_fi ? localisedName({ name_fi: m.constituency_fi, name_sv: m.constituency_sv }, locale) : ''}</td>`}
${roles && html`<td>${m.roles.map((r) => roleNames[r] ?? r).join(', ')}</td>`}
</tr>
`,
)}</tbody>
</table>
</div>`
}
</section>
`;
}

/** People who left the party for another: name, when they left, their party now. */
function formerSection(data: PartyData, locale: Locale): SafeHtml | false {
  if (data.former.length === 0) return false;
  const t = getDictionary(locale);
  const q = t.party;
  return html`<section aria-labelledby="former-heading">
<h2 id="former-heading">${q.formerHeading} <span class="muted count">${formatNumber(data.former.length, locale)}</span></h2>
<p class="muted">${q.formerIntro}</p>
<div class="scroll">
<table class="sortable party-former">
<thead><tr>
<th scope="col" data-type="text">${t.person.name}</th>
<th scope="col" data-type="text">${q.left}</th>
<th scope="col" data-type="text">${q.now}</th>
</tr></thead>
<tbody>
${data.former.map(
  (m) => html`<tr>
<td><a href="${personPath(locale, m.slug)}">${m.name}</a></td>
<td data-sort="${m.until ?? ''}">${m.until ? formatDate(m.until, locale) : '–'}</td>
<td>${m.now ? html`<a href="${partyPath(locale, m.now.slug)}">${partyName(m.now, locale)}</a>` : html`<span class="muted">${q.noneNow}</span>`}</td>
</tr>
`,
)}</tbody>
</table>
</div>
</section>`;
}

/**
 * The party's votes: date, body, item, how many of its members voted each
 * way, its majority and the result. Rows carry data-* values for
 * src/client/person-filter.ts (data-against: the party split).
 */
function votesSection(data: PartyData, locale: Locale): SafeHtml {
  const t = getDictionary(locale);
  const p = t.person;
  const q = t.party;
  const bodies = [...new Set(data.votes.map((v) => bodyName(v.vote, locale)))];
  // An item voted on more than once (Eduskunta often) gets "Vote N" after its title.
  const perItem = new Map<number, number>();
  for (const { vote } of data.votes) perItem.set(vote.agenda_item_id, (perItem.get(vote.agenda_item_id) ?? 0) + 1);
  const rows = data.votes.map(({ vote, counts, majority, dissent }) => {
    const body = bodyName(vote, locale);
    const label = (perItem.get(vote.agenda_item_id) ?? 0) > 1 ? `${voteLabel(vote)} · ${t.meeting.vote} ${vote.seq}` : voteLabel(vote);
    return html`<tr data-body="${body}" data-choice="${majority ?? ''}" data-against="${dissent > 0 ? '1' : '0'}" data-text="${label.toLowerCase()}">
<td class="nowrap meta" data-sort="${vote.held_on}">${formatDate(vote.held_on, locale)}</td>
<td class="meta">${body}</td>
<td class="vote-name"><a href="${meetingPath(locale, vote.meeting_id)}#v${vote.id}">${label}</a></td>
${CHOICES.map((c) => html`<td class="num count" data-label="${t.votes[c]}" data-sort="${counts[c]}">${majority === c ? html`<strong>${formatNumber(counts[c], locale)}</strong>` : formatNumber(counts[c], locale)}</td>`)}
<td class="outcome" data-label="${p.outcome}">${outcomeText(vote, locale) ?? '–'}</td>
</tr>
`;
  });
  return html`<section id="votes" aria-labelledby="votes-heading">
<h2 id="votes-heading">${q.votesHeading}</h2>
${
  data.votes.length === 0
    ? html`<p class="muted">${q.votesEmpty}</p>`
    : peek(
        html`<form class="vote-filters" aria-label="${p.filter}" hidden data-person-filter>
<input type="search" name="q" placeholder="${p.search}" aria-label="${p.search}">
${
  bodies.length > 1 &&
  html`<select name="body" aria-label="${p.body}">
<option value="">${p.allBodies}</option>
${bodies.map((b) => html`<option value="${b}">${b}</option>\n`)}</select>`
}
<select name="choice" aria-label="${q.majority}">
<option value="">${p.allChoices}</option>
${(['yes', 'no', 'blank'] as const).map((c) => html`<option value="${c}">${choiceText(c, locale)}</option>\n`)}</select>
<label><input type="checkbox" name="against"> ${q.split}</label>
<output class="muted" data-label="${p.shown}" aria-live="polite"></output>
</form>
<div class="scroll">
<table class="sortable stack filtered-votes party-votes">
<thead>
<tr>
<th scope="col" data-type="text">${p.date}</th>
<th scope="col" data-type="text">${p.body}</th>
<th scope="col" data-type="text">${p.question}</th>
${CHOICES.map((c) => html`<th scope="col" class="num count" data-type="number">${t.votes[c]}</th>`)}
<th scope="col" data-type="text">${p.outcome}</th>
</tr>
</thead>
<tbody>
${rows}</tbody>
</table>
</div>`,
        locale,
        { title: `${partyName(data.party, locale)}: ${q.votesHeading}` },
      )
}
</section>`;
}

/**
 * One party's page. `logo` is the URL of the party's logo when the site has
 * one (static/party-logos/<slug>.svg or .png, see scripts/build.ts).
 */
export function renderParty(locale: Locale, data: PartyData, logo: string | null = null): string {
  const t = getDictionary(locale);
  const q = t.party;
  const name = partyName(data.party, locale);
  const abbr = partyAbbreviationShown(data.party, locale);
  const figures: [string, string][] = [
    ...LEVELS.map((l): [string, string] => [t.levels[l].name, formatNumber(seatCount(data, l), locale)]),
    [q.votes, formatNumber(data.votes.length, locale)],
    [q.cohesion, percentText(cohesion(data), locale)],
  ];
  const body = html`<section class="hero" aria-labelledby="party-heading">
<div class="hero-text">
<h1 id="party-heading">${name}</h1>
${abbr && html`<p>${abbr}</p>`}
${isParliamentaryGroup(data.party) && html`<p class="muted">${q.groupNote}</p>`}
</div>
${logo && html`<img class="party-logo" src="${logo}" alt="${q.logo}: ${name}">`}
<dl class="hero-figures" aria-label="${q.figures}">
${figures.map(([label, value]) => html`<div><dt>${label}</dt><dd>${value}</dd></div>\n`)}</dl>
</section>
${
  data.groups.length === 0
    ? html`<section><p class="muted">${q.membersEmpty}</p></section>`
    : data.groups.map((g, i) => groupSection(g, i, locale))
}
${formerSection(data, locale)}
${votesSection(data, locale)}`;

  return layout({
    locale,
    title: name,
    body,
    scripts: ['table-sort', ...(data.votes.length > 0 ? ['person-filter', 'peek'] : [])],
    breadcrumbs: [
      { href: partiesPath(locale), label: q.indexTitle },
      { href: '', label: name },
    ],
    pathFor: (l) => partyPath(l, data.party.slug),
  });
}

/** A party's small logo before its name in the parties table, or an empty space of its size. */
function partyMark(src: string | null): SafeHtml {
  return src
    ? html`<img class="party-mark" src="${src}" alt="" width="28" height="28" loading="lazy">`
    : html`<span class="party-mark" aria-hidden="true"></span>`;
}

/** Soft hyphens in the long compound column names, so the table fits a phone. */
const BREAKS: Readonly<Record<string, string>> = {
  Hyvinvointialueet: 'Hyvinvointi\u00ADalueet',
  Välfärdsområden: 'Välfärds\u00ADområden',
};
function breakable(name: string): string {
  return BREAKS[name] ?? name;
}

/**
 * Parties (or groups) in one sortable table: how many representatives each
 * has in Eduskunta, in the hyvinvointialue councils and in the municipal
 * councils. Built in order of Eduskunta seats, then the other two.
 */
function partiesTable(
  parties: readonly PartyData[],
  locale: Locale,
  logo: (slug: string) => string | null,
  caption: string | null = null,
): SafeHtml {
  const t = getDictionary(locale);
  const q = t.party;
  // Logos line up in a column of their own; a party without one keeps the space.
  const hasLogos = parties.some((p) => logo(p.party.slug) !== null);
  const rows = parties
    .map((p) => ({ p, seats: LEVELS.map((l) => seatCount(p, l)) }))
    .sort((a, b) => b.seats[0]! - a.seats[0]! || b.seats[1]! - a.seats[1]! || b.seats[2]! - a.seats[2]!);
  return html`<div class="scroll">
<table class="sortable parties-table">
${caption && html`<caption>${caption}</caption>`}
<thead>
<tr>
<th scope="col" data-type="text">${q.name}</th>
${LEVELS.map((l, i) => html`<th scope="col" class="num" data-type="number"${i === 0 ? html` aria-sort="descending"` : ''}>${breakable(t.levels[l].name)}</th>\n`)}</tr>
</thead>
<tbody>
${rows.map(({ p, seats }) => {
  const abbr = partyAbbreviationShown(p.party, locale);
  return html`<tr>
<td class="party-name" data-sort="${partyName(p.party, locale)}">${
    hasLogos && partyMark(logo(p.party.slug))
  }<a href="${partyPath(locale, p.party.slug)}">${partyName(p.party, locale)}</a>${abbr && html` <span class="muted">${abbr}</span>`}</td>
${seats.map((n) => html`<td class="num" data-sort="${n}">${n === 0 ? html`<span class="muted">–</span>` : formatNumber(n, locale)}</td>\n`)}</tr>
`;
})}</tbody>
</table>
</div>`;
}

/**
 * Every party in one sortable table; Eduskunta groups that are not parties
 * (parties.ts PARLIAMENTARY_GROUPS) in a second one below it.
 */
/** What the seat figures above the parties table are drawn from (src/seat-figures.ts). */
export interface SeatFigures {
  /** Eduskunta's seats in seat-number order; null without the seating file. */
  parliament: readonly FigureSeat[] | null;
  /** County councillors by organisation slug. */
  councils: ReadonlyMap<string, readonly FigureSeat[]>;
  map: CountyMapFile | null;
}

/**
 * Eduskunta's hall, then the county councils on a map: each a figure with
 * its heading above and the colour key below; the sources last.
 */
function seatFigures(figures: SeatFigures, locale: Locale): SafeHtml {
  const t = getDictionary(locale).seats;
  const hall = figures.parliament && figures.parliament.length > 0 ? figures.parliament : null;
  const councillors = figures.map ? [...figures.councils.values()].flat() : [];
  if (!hall && councillors.length === 0) return html``;
  const missing = figures.map?.regions.some((r) => r.slug && !figures.councils.get(r.slug)?.length);
  return html`<div class="parties-figures">
${
  hall &&
  html`<section class="seat-figures" aria-labelledby="hall-heading">
<h2 id="hall-heading">${t.parliamentTitle}</h2>
${parliamentFigure(hall, locale)}
${seatLegend(hall, locale)}
</section>`
}
${
  councillors.length > 0 &&
  html`<section class="seat-figures counties" aria-labelledby="counties-heading">
<h2 id="counties-heading">${t.countyTitle}</h2>
${countyFigure(figures.map!, figures.councils, locale)}
${seatLegend(councillors, locale)}
${missing && html`<p class="muted seat-sources">${t.countyEmpty}</p>`}
</section>`
}
<p class="muted seat-sources">${t.sources}</p>
</div>
`;
}

export function renderParties(
  locale: Locale,
  all: readonly PartyData[],
  figures: SeatFigures | null = null,
  logo: (slug: string) => string | null = () => null,
): string {
  const q = getDictionary(locale).party;
  const parties = all.filter((p) => !isParliamentaryGroup(p.party));
  const groups = all.filter((p) => isParliamentaryGroup(p.party) && (p.votes.length > 0 || memberCount(p) > 0));
  // Figures first in the source, so a narrow screen shows them above the
  // tables; a wide one puts them in the right-hand column (style.css).
  const body = html`<h1>${q.indexTitle}</h1>
<div class="parties-layout">
${figures && seatFigures(figures, locale)}
<div class="parties-tables">
${parties.length === 0 ? html`<p class="muted">${q.indexEmpty}</p>` : partiesTable(parties, locale, logo)}
${
  groups.length > 0 &&
  html`<section aria-labelledby="groups-heading">
<h2 id="groups-heading">${q.groupsTitle}</h2>
<p class="muted">${q.groupsIntro}</p>
${partiesTable(groups, locale, logo)}
</section>`
}
</div>
</div>`;
  return layout({
    locale,
    title: q.indexTitle,
    body,
    scripts: all.length > 0 ? ['table-sort'] : [],
    pathFor: partiesPath,
  });
}
