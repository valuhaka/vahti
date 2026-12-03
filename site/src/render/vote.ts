/**
 * Votes on the meeting page: one block per vote under its agenda item, with
 * the counts, what yes and no meant, the result, the source quote, how each
 * party voted and the named ballots in a sortable table.
 */
import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import type { Choice, Party, VoteSummary } from '../db/index.ts';
import { dissents, type PartyBallot } from '../parties.ts';
import { html, raw, type SafeHtml } from './html.ts';
import { aboutPath, meetingPath, partyPath, personPath, voteHref, votePath } from './layout.ts';
import type { Interest } from '../interest.ts';
import { partyAbbreviation, partyName } from './person.ts';
import { problemText } from './problems.ts';
import { reportHref } from '../report.ts';
import { reportFlag } from './report-flag.ts';
import { peek } from './card-table.ts';
import { fullVoteName, shortVoteName } from './vote-name.ts';

export const CHOICES: readonly Choice[] = ['yes', 'no', 'blank', 'absent'];

/** A count, or empty when the source does not give it. */
export function countText(n: number | null, locale: Locale): string {
  return n === null ? '' : formatNumber(n, locale);
}

/** "Yes (Board's proposal)", or "Tie". */
export function outcomeText(vote: VoteSummary, locale: Locale): string | null {
  const t = getDictionary(locale).votes;
  if (vote.outcome === null) return null;
  if (vote.outcome === 'tie') return t.tie;
  const means = vote.outcome === 'yes' ? vote.yes_means : vote.no_means;
  return means ? `${t[vote.outcome]} (${means})` : t[vote.outcome];
}

/**
 * The vote's main label. Votes from a structured source (Eduskunta) have a
 * terse question such as "26.01.50, mietintö / 5", so they lead with the
 * agenda item's title instead; extracted votes lead with their question.
 */
export function voteLabel(vote: VoteSummary, separator = ' '): string {
  const section = vote.section_no ? `§ ${vote.section_no}${separator}` : '';
  return `${section}${vote.extracted_by === 'source' && vote.item_title ? vote.item_title : vote.question}`;
}

export function reviewBadge(vote: VoteSummary, locale: Locale): SafeHtml | false {
  return vote.status === 'needs_review' && html` <span class="badge">${getDictionary(locale).votes.needsReview}</span>`;
}

/** "Jaa 102 – Ei 71", the side that won in bold. */
export function tally(vote: VoteSummary, locale: Locale): SafeHtml {
  const t = getDictionary(locale).votes;
  const side = (c: 'yes' | 'no') => {
    const text = `${t[c]} ${countText(vote.counts[c], locale)}`.trim();
    return vote.outcome === c ? html`<strong>${text}</strong>` : text;
  };
  return html`<span class="tally">${side('yes')} – ${side('no')}</span>`;
}

/**
 * One vote in a list: the item, linking to the vote on its meeting page,
 * then one quiet line with the date, the body and the yes / no tally.
 * `place` adds the date and body (left out on the meeting page itself), and
 * `organisation` the organisation's name (left out on a region's own page).
 */
export function voteCard(
  vote: VoteSummary,
  locale: Locale,
  {
    place = true,
    organisation = true,
    repeated = false,
  }: { place?: boolean; organisation?: boolean; repeated?: boolean } = {},
): SafeHtml {
  // An item voted on several times (Eduskunta often) reads the same on every
  // card; the vote's number and question tell them apart.
  const which =
    repeated &&
    html`<p class="card-meta">${getDictionary(locale).meeting.vote} ${vote.seq}${
      vote.question && !voteLabel(vote).endsWith(vote.question) ? `: ${vote.question}` : ''
    }</p>`;
  const where = [
    localisedName({ name_fi: vote.body_fi, name_sv: vote.body_sv }, locale),
    organisation && localisedName({ name_fi: vote.organisation_fi, name_sv: vote.organisation_sv }, locale),
  ].filter(Boolean);
  return html`<li class="vote-card">
<h3><a href="${voteHref(locale, vote)}">${voteLabel(vote)}</a>${reviewBadge(vote, locale)}</h3>
<p class="card-meta">${
    place && html`<time datetime="${vote.held_on.slice(0, 10)}">${formatDate(vote.held_on, locale)}</time> · ${where.join(', ')} · `
  }${tally(vote, locale)}</p>
${which}</li>
`;
}

/** Votes as a list of cards. */
export function voteList(
  votes: readonly VoteSummary[],
  locale: Locale,
  options?: { place?: boolean; organisation?: boolean },
): SafeHtml {
  const perItem = new Map<number, number>();
  for (const v of votes) perItem.set(v.agenda_item_id, (perItem.get(v.agenda_item_id) ?? 0) + 1);
  return html`<ul class="vote-list">
${votes.map((v) => voteCard(v, locale, { ...options, repeated: (perItem.get(v.agenda_item_id) ?? 0) > 1 }))}</ul>`;
}

/** The order of the count columns in the votes table. */
const TABLE_CHOICES: readonly Choice[] = ['yes', 'no', 'absent', 'blank'];

/**
 * Votes as a full sortable table, for the level and region pages: the
 * vote's short name (linking to the vote on its meeting page, the full name
 * on hover), the four counts with the winning side in bold, the date,
 * the body that voted, and last its interestingness when `interest` is
 * given (the rows come in that order; a "?" after the column's name links
 * to its explanation on the About page). `organisation` adds the organisation's name under
 * the body where the page covers several.
 */
export function voteTable(
  votes: readonly VoteSummary[],
  locale: Locale,
  {
    organisation = true,
    interest,
    all = votes,
  }: { organisation?: boolean; interest?: ReadonlyMap<number, Interest>; all?: readonly VoteSummary[] } = {},
): SafeHtml {
  const t = getDictionary(locale).votes;
  return html`<div class="scroll">
<table class="sortable stack vote-table">
<thead>
<tr>
<th scope="col" data-type="text">${t.question}</th>
${TABLE_CHOICES.map((c) => html`<th scope="col" class="num count" data-type="number">${t[c]}</th>`)}
<th scope="col" data-type="text">${t.date}</th>
<th scope="col" data-type="text">${t.body}</th>
${
  interest &&
  html`<th scope="col" class="num interest" data-type="number" aria-sort="descending">${t.interest}<sup class="th-help"><a href="${aboutPath(locale)}#ranking" aria-label="${t.interestHelp}" data-tip="${t.interestHelp}">?</a></sup></th>\n`
}</tr>
</thead>
<tbody>
${voteRows(votes, locale, { organisation, interest, all })}</tbody>
</table>
</div>`;
}

/**
 * The rows of voteTable, on their own: the level and region pages write the
 * rows they leave out to a file the table's card fetches (src/client/peek.ts).
 * `all` is every vote of the page, so an item voted on more than once gets
 * "Vote N" whichever of its votes are in `votes`.
 */
export function voteRows(
  votes: readonly VoteSummary[],
  locale: Locale,
  {
    organisation = true,
    interest,
    all = votes,
  }: { organisation?: boolean; interest?: ReadonlyMap<number, Interest>; all?: readonly VoteSummary[] } = {},
): SafeHtml {
  const dict = getDictionary(locale);
  const t = dict.votes;
  const perItem = new Map<number, number>();
  for (const v of all) perItem.set(v.agenda_item_id, (perItem.get(v.agenda_item_id) ?? 0) + 1);
  return html`${votes.map((v) => {
    const label = voteLabel(v);
    const full = fullVoteName(label);
    const short = shortVoteName(label);
    const repeated = (perItem.get(v.agenda_item_id) ?? 0) > 1;
    return html`<tr>
<td class="vote-name" data-sort="${short}"><a href="${voteHref(locale, v)}"${short !== full ? html` title="${full}"` : ''}>${short}</a>${reviewBadge(v, locale)}${
      repeated && html`<span class="vote-seq">${dict.meeting.vote} ${v.seq}</span>`
    }</td>
${TABLE_CHOICES.map((c) => {
  const n = v.counts[c];
  const text = countText(n, locale);
  return html`<td class="num count" data-label="${t[c]}" data-sort="${n ?? -1}">${v.outcome === c ? html`<strong>${text}</strong>` : text}</td>`;
})}
<td class="nowrap meta" data-sort="${v.held_on}"><time datetime="${v.held_on.slice(0, 10)}">${formatDate(v.held_on, locale)}</time></td>
<td class="meta">${localisedName({ name_fi: v.body_fi, name_sv: v.body_sv }, locale)}${
      organisation &&
      html`<span class="vote-org">${localisedName({ name_fi: v.organisation_fi, name_sv: v.organisation_sv }, locale)}</span>`
    }</td>
${
  interest &&
  html`<td class="num interest" data-label="${t.interest}" data-sort="${interest.get(v.id)?.score ?? 0}">${formatNumber(interest.get(v.id)?.score ?? 0, locale)}</td>\n`
}</tr>
`;
  })}`;
}

/** A party as a short link to its page: the abbreviation, the full name on hover. */
export function partyLink(party: Party, locale: Locale, { full = false }: { full?: boolean } = {}): SafeHtml {
  const name = partyName(party, locale);
  return full
    ? html`<a href="${partyPath(locale, party.slug)}">${name}</a>`
    : html`<a href="${partyPath(locale, party.slug)}"><abbr title="${name}">${partyAbbreviation(party, locale)}</abbr></a>`;
}

/** A ballot's party: a link when it is a known party, else the text as printed. */
function ballotParty(b: PartyBallot, locale: Locale, full = false): SafeHtml | string {
  if (b.party_row) return partyLink(b.party_row, locale, { full });
  return b.party ?? '';
}

/** Lucide's chevron-right (ISC), turned down by CSS while the party is open. */
const CHEVRON = raw(
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m9 18 6-6-6-6"/></svg>',
);

/** Ballots in choice order, then by name: the order of both views. */
const collators = new Map<Locale, Intl.Collator>();

function inChoiceOrder(ballots: readonly PartyBallot[], locale: Locale): PartyBallot[] {
  // One collator per locale: making one per call was a tenth of a build's rendering.
  let collator = collators.get(locale);
  if (!collator) {
    collator = new Intl.Collator(locale);
    collators.set(locale, collator);
  }
  return [...ballots].sort(
    (a, b) => CHOICES.indexOf(a.choice) - CHOICES.indexOf(b.choice) || collator.compare(a.name, b.name),
  );
}

/** The ballots by party, largest first; null when fewer than two parties are known. */
function partyGroups(ballots: readonly PartyBallot[]): PartyBallot[][] | null {
  const groups = new Map<string, PartyBallot[]>();
  for (const b of ballots) {
    const key = b.party_row?.slug ?? (b.party ? `?${b.party}` : '');
    const list = groups.get(key);
    if (list) list.push(b);
    else groups.set(key, [b]);
  }
  const named = [...groups.keys()].filter((k) => k !== '');
  if (named.length < 2) return null;
  // Ballots with no party go last, whatever their number.
  return [...groups.entries()]
    .sort(([ka, a], [kb, b]) => Number(ka === '') - Number(kb === '') || b.length - a.length)
    .map(([, list]) => list);
}

/** A member's name, linked to their page when known. */
function memberName(b: PartyBallot, locale: Locale): SafeHtml | string {
  return b.person_slug ? html`<a href="${personPath(locale, b.person_slug)}">${b.name}</a>` : b.name;
}

/**
 * How each party voted, one row per party with its majority in bold, and
 * under each party its members, folded until the party's row is opened
 * (src/client/ballots.ts). A member's row marks the column of their vote,
 * in the warning colour when it went against the party's majority. The
 * table sorts by party, and the members within each party.
 */
const viewIcon = (d: string) =>
  `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="${d}"/></svg>`;
/** What each view looks like: blocks for the parties, a bulleted list for the members. */
const VIEW_ICONS = {
  parties: viewIcon('M3 5h7v6H3zM14 5h7v6h-7zM3 15h7v4H3zM14 15h7v4h-7z'),
  members: viewIcon('M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'),
};

/**
 * The first column's header in a vote's two ballot tables: a two-part switch
 * between the parties and every member (src/client/ballots.ts): the current
 * view underlined, the other outlined like a button, each with an icon of
 * what it shows. Without JavaScript both tables show and the plain header does.
 */
function viewSwitch(current: 'parties' | 'members', plain: string, locale: Locale): SafeHtml {
  const t = getDictionary(locale).votes;
  const part = (view: 'parties' | 'members', label: string, title: string) =>
    html`<button type="button" data-view-to="${view}" aria-pressed="${String(view === current)}" title="${title}">${raw(
      VIEW_ICONS[view],
    )}${label}</button>`;
  return html`<span class="view-plain">${plain}</span><span class="view-switch" role="group" aria-label="${t.view}" hidden>${part(
    'parties',
    t.party,
    t.groupByParty,
  )}${part('members', t.member, t.allMembers)}</span>`;
}

function groupedTable(groups: readonly PartyBallot[][], locale: Locale, { members = true } = {}): SafeHtml {
  const t = getDictionary(locale).votes;
  return html`<div class="scroll">
<table class="sortable grouped compact ballot-groups">
<caption class="sr-only">${t.byParty}</caption>
<thead><tr><th scope="col" data-type="text" data-nosort>${viewSwitch('parties', `${t.party} / ${t.member.toLowerCase()}`, locale)}</th>${CHOICES.map(
    (c) => html`<th scope="col" class="num" data-type="number">${t[c]}</th>`,
  )}</tr></thead>
<tbody>
${groups.map((list, i) => {
  const first = list[0]!;
  const majority = first.majority;
  const known = Boolean(first.party_row || first.party);
  const name = first.party_row ? partyName(first.party_row, locale) : (first.party ?? t.noParty);
  const id = `g${first.vote_id}-${i}`;
  return html`<tr class="group-head" data-group="${id}">
<th scope="row" data-sort="${name}">${
    members &&
    html`<button type="button" class="group-toggle" hidden aria-expanded="false" aria-label="${t.partyMembers}: ${name}" title="${t.partyMembers}">${CHEVRON}</button>`
  }${
    first.party_row
      ? html`<a href="${partyPath(locale, first.party_row.slug)}"><span class="party-full">${name}</span><abbr class="party-short" title="${name}">${partyAbbreviation(first.party_row, locale)}</abbr></a>`
      : known
        ? name
        : html`<span class="muted">${name}</span>`
  } <span class="group-size">(${formatNumber(list.length, locale)})</span></th>
${CHOICES.map((c) => {
  const n = list.filter((b) => b.choice === c).length;
  return html`<td class="num" data-sort="${n}">${majority === c ? html`<strong>${formatNumber(n, locale)}</strong>` : formatNumber(n, locale)}</td>`;
})}
</tr>
${(members ? inChoiceOrder(list, locale) : []).map((b) => {
  const against = dissents(b);
  return html`<tr class="group-member${against ? ' dissent' : ''}" data-group="${id}">
<td data-sort="${b.name}">${memberName(b, locale)}${against && html` <span class="against">${t.againstMark}</span>`}</td>
${CHOICES.map((c) =>
  b.choice === c
    ? html`<td class="num mark" data-sort="1"><span aria-hidden="true">●</span><span class="sr-only">${t[c]}</span></td>`
    : html`<td class="num" data-sort="0"></td>`,
)}
</tr>
`;
})}`;
})}</tbody>
</table>
</div>`;
}

/**
 * Every named ballot in a sortable table: member (linked to their page when
 * known), party (linked to its page), vote, and whether the vote went
 * against the party's majority. Built in choice order, then by name.
 */
function ballotTable(ballots: readonly PartyBallot[], locale: Locale, title: string, withSwitch = false): SafeHtml {
  const t = getDictionary(locale).votes;
  const withParty = ballots.some((b) => b.party_row || b.party);
  const rows = inChoiceOrder(ballots, locale);
  return peek(
    html`<div class="scroll">
<table class="sortable compact ballot-table">
<caption>${t.ballotsCount.replace('{n}', formatNumber(ballots.length, locale))}</caption>
<thead><tr>
${
  withSwitch
    ? html`<th scope="col" data-type="text" data-nosort>${viewSwitch('members', t.member, locale)}</th>`
    : html`<th scope="col" data-type="text">${t.member}</th>`
}
${withParty && html`<th scope="col" data-type="text">${t.party}</th>`}
<th scope="col" data-type="number">${t.choice}</th>
${withParty && html`<th scope="col" data-type="number">${t.against}</th>`}
</tr></thead>
<tbody>
${rows.map(
  (b) => html`<tr${dissents(b) ? html` class="dissent"` : ''}>
<td>${memberName(b, locale)}</td>
${withParty && html`<td>${ballotParty(b, locale)}</td>`}
<td data-sort="${CHOICES.indexOf(b.choice)}">${t[b.choice]}</td>
${withParty && html`<td class="against" data-sort="${dissents(b) ? 0 : 1}">${dissents(b) && t.againstMark}</td>`}
</tr>
`,
)}</tbody>
</table>
</div>`,
    locale,
    { title },
  );
}

/**
 * The named ballots: by party, each party opening to its members, with a
 * button above that swaps in every member in one list (the table that folds
 * and opens in a card, src/render/card-table.ts). With fewer than two known
 * parties only the list shows. Without JavaScript both show, the parties
 * open.
 *
 * `compact` leaves the members out of the parties' table, so each member is
 * written once instead of twice. A meeting page that would be too big
 * otherwise is built that way (scripts/build.ts, COMPACT_PAGE_BYTES).
 */
export function ballotsSection(ballots: readonly PartyBallot[], locale: Locale, title: string, compact = false): SafeHtml {
  const t = getDictionary(locale).votes;
  const groups = partyGroups(ballots);
  if (!groups) return ballotTable(ballots, locale, title);
  return html`<div class="ballots" data-ballots>
<div class="ballots-view" data-view="parties">
${groupedTable(groups, locale, { members: !compact })}
</div>
<div class="ballots-view" data-view="members">
${ballotTable(ballots, locale, title, true)}
</div>
<p class="ballots-count">${t.ballotsCount.replace('{n}', formatNumber(ballots.length, locale))}</p>
</div>`;
}

export function voteBlock(
  vote: VoteSummary,
  ballots: readonly PartyBallot[],
  locale: Locale,
  { compact = false }: { compact?: boolean } = {},
): SafeHtml {
  const dict = getDictionary(locale);
  const t = dict.votes;
  const outcome = outcomeText(vote, locale);
  const means = [
    vote.yes_means && html`${t.yes}: ${vote.yes_means}`,
    vote.no_means && html`${t.no}: ${vote.no_means}`,
  ].filter((x): x is SafeHtml => Boolean(x));
  return html`<section class="vote" id="v${vote.id}">
${reportFlag(locale, reportHref(locale, voteHref(locale, vote)), 'report-flag report-flag-small')}
<h4>${dict.meeting.vote} ${vote.seq}: ${vote.question}${reviewBadge(vote, locale)}</h4>
${means.length > 0 && html`<p class="means">${means.map((m, i) => html`${i > 0 && ' · '}${m}`)}</p>`}
${outcome && html`<p class="outcome">${t.outcome}: <strong>${outcome}</strong></p>`}
${vote.uuid && html`<p class="own-page"><a href="${votePath(locale, vote.uuid)}">${dict.votePage.ownPage}</a></p>`}
<table class="counts">
<thead><tr>${CHOICES.map((c) => html`<th scope="col" class="num">${t[c]}</th>`)}</tr></thead>
<tbody><tr>${CHOICES.map((c) => html`<td class="num count-${c}">${countText(vote.counts[c], locale)}</td>`)}</tr></tbody>
</table>
${
  vote.status === 'needs_review' &&
  html`<p class="review">${t.needsReviewNote}${
    vote.problems.length > 0 && html` ${t.problems}: ${vote.problems.map((p) => problemText(p, locale)).join('; ')}.`
  }</p>`
}
${vote.source_quote && html`<blockquote><span class="muted">${t.quote}:</span> ${vote.source_quote}</blockquote>`}
${
  ballots.length > 0
    ? ballotsSection(ballots, locale, `${dict.meeting.vote} ${vote.seq}: ${t.ballots}`, compact)
    : html`<p class="muted">${t.ballotsMissing}</p>`
}
<p class="muted provenance">${vote.extracted_by === 'source' ? t.fromSource : t.extracted}.</p>
</section>
`;
}
