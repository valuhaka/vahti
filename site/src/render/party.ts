/**
 * Party pages: /party/ lists every party with members or votes, and
 * /party/{slug}/ shows one party like a representative's page: its name and
 * figures, its people in Eduskunta and each council, then how it voted.
 */
import type { Choice } from '../db/index.ts';
import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import { cohesion, memberCount, type PartyData, type PartyGroup } from '../parties.ts';
import { html, type SafeHtml } from './html.ts';
import { layout, meetingPath, partiesPath, partyPath, personPath, regionPath } from './layout.ts';
import { partyAbbreviation, partyName } from './person.ts';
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
<td data-sort="${vote.held_on}">${formatDate(vote.held_on, locale)}</td>
<td>${body}</td>
<td><a href="${meetingPath(locale, vote.meeting_id)}#v${vote.id}">${label}</a></td>
${CHOICES.map((c) => html`<td class="num" data-sort="${counts[c]}">${majority === c ? html`<strong>${formatNumber(counts[c], locale)}</strong>` : formatNumber(counts[c], locale)}</td>`)}
<td>${outcomeText(vote, locale) ?? '–'}</td>
</tr>
`;
  });
  return html`<section id="votes" aria-labelledby="votes-heading">
<h2 id="votes-heading">${q.votesHeading}</h2>
${
  data.votes.length === 0
    ? html`<p class="muted">${q.votesEmpty}</p>`
    : html`<form class="vote-filters" aria-label="${p.filter}" hidden data-person-filter>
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
<table class="sortable filtered-votes party-votes">
<thead>
<tr>
<th scope="col" data-type="text">${p.date}</th>
<th scope="col" data-type="text">${p.body}</th>
<th scope="col" data-type="text">${p.question}</th>
${CHOICES.map((c) => html`<th scope="col" class="num" data-type="number">${t.votes[c]}</th>`)}
<th scope="col" data-type="text">${p.outcome}</th>
</tr>
</thead>
<tbody>
${rows}</tbody>
</table>
</div>`
}
</section>`;
}

export function renderParty(locale: Locale, data: PartyData): string {
  const t = getDictionary(locale);
  const q = t.party;
  const name = partyName(data.party, locale);
  const figures: [string, string][] = [
    [q.members, formatNumber(memberCount(data), locale)],
    [q.votes, formatNumber(data.votes.length, locale)],
    [q.cohesion, percentText(cohesion(data), locale)],
  ];
  const body = html`<section class="hero" aria-labelledby="party-heading">
<div class="hero-text">
<h1 id="party-heading">${name}</h1>
<p>${partyAbbreviation(data.party, locale)}</p>
</div>
<dl class="hero-figures" aria-label="${q.figures}">
${figures.map(([label, value]) => html`<div><dt>${label}</dt><dd>${value}</dd></div>\n`)}</dl>
</section>
${
  data.groups.length === 0
    ? html`<section><p class="muted">${q.membersEmpty}</p></section>`
    : data.groups.map((g, i) => groupSection(g, i, locale))
}
${votesSection(data, locale)}`;

  return layout({
    locale,
    title: name,
    body,
    scripts: ['table-sort', ...(data.votes.length > 0 ? ['person-filter'] : [])],
    breadcrumbs: [
      { href: partiesPath(locale), label: q.indexTitle },
      { href: '', label: name },
    ],
    pathFor: (l) => partyPath(l, data.party.slug),
  });
}

/** Every party in one sortable table: members, votes and cohesion. */
export function renderParties(locale: Locale, parties: readonly PartyData[]): string {
  const q = getDictionary(locale).party;
  const body = html`<h1>${q.indexTitle}</h1>
${
  parties.length === 0
    ? html`<p class="muted">${q.indexEmpty}</p>`
    : html`<div class="scroll">
<table class="sortable parties-table">
<thead>
<tr>
<th scope="col" data-type="text">${q.name}</th>
<th scope="col" class="num" data-type="number">${q.members}</th>
<th scope="col" class="num" data-type="number">${q.votes}</th>
<th scope="col" class="num" data-type="number">${q.cohesion}</th>
</tr>
</thead>
<tbody>
${parties.map((p) => {
  const share = cohesion(p);
  return html`<tr>
<td data-sort="${partyName(p.party, locale)}"><a href="${partyPath(locale, p.party.slug)}">${partyName(p.party, locale)}</a> <span class="muted">${partyAbbreviation(p.party, locale)}</span></td>
<td class="num" data-sort="${memberCount(p)}">${formatNumber(memberCount(p), locale)}</td>
<td class="num" data-sort="${p.votes.length}">${formatNumber(p.votes.length, locale)}</td>
<td class="num" data-sort="${share ?? -1}">${percentText(share, locale)}</td>
</tr>
`;
})}</tbody>
</table>
</div>`
}`;
  return layout({
    locale,
    title: q.indexTitle,
    body,
    scripts: parties.length > 0 ? ['table-sort'] : [],
    pathFor: partiesPath,
  });
}
