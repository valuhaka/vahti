import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import type { AgendaItem, MeetingSummary, Region, VoteSummary } from '../db/index.ts';
import { levelOf } from '../levels.ts';
import type { PartyBallot } from '../parties.ts';
import { html, type SafeHtml } from './html.ts';
import { layout, levelPath, meetingPath, regionPath, votePath, type Crumb } from './layout.ts';
import { countText, reviewBadge, voteBlock, voteList } from './vote.ts';
import { sidesOf } from './vote-page.ts';

export interface MeetingData {
  meeting: MeetingSummary;
  items: readonly AgendaItem[];
  /** The meeting's votes and their ballots, with parties worked out; empty before step 3. */
  votes?: readonly VoteSummary[];
  ballots?: readonly PartyBallot[];
  /** The meeting's organisation, for the breadcrumbs (level, region). */
  region?: Region;
}

/** Link to a page of a PDF; browsers' built-in viewers honour #page=N. */
function pdfPageUrl(url: string, page: number): string {
  return `${url.split('#')[0]}#page=${page}`;
}

export function meetingTitle(meeting: MeetingSummary, locale: Locale): string {
  const body = localisedName({ name_fi: meeting.body_fi, name_sv: meeting.body_sv }, locale);
  return `${body} ${formatDate(meeting.held_on, locale)}`;
}

/**
 * A vote in the item index: one line linking to the vote's own page, with
 * its result in words ("Mietintö voitti äänin 89–88"). It keeps the old
 * anchor (#v12), so links to the vote on this page still land on it.
 */
function voteLine(vote: VoteSummary, locale: Locale): SafeHtml {
  const dict = getDictionary(locale);
  const sides = sidesOf(vote);
  const winner = vote.outcome === 'yes' || vote.outcome === 'no' ? vote.outcome : null;
  const fill = (s: string) =>
    s
      .replace('{yes}', countText(vote.counts.yes, locale))
      .replace('{no}', countText(vote.counts.no, locale))
      .replace('{winner}', winner ? (sides[winner] ?? dict.votes[winner]) : '');
  const result = vote.outcome === 'tie' ? fill(dict.votePage.leadTie) : winner ? fill(dict.votePage.lead) : null;
  return html`<li class="vote-line" id="v${vote.id}"><a href="${votePath(locale, vote.uuid!)}">${dict.meeting.vote} ${vote.seq}: ${
    sides.context ?? vote.question
  }</a>${reviewBadge(vote, locale)}${result && html` <span class="muted">${result}</span>`}</li>`;
}

function itemBlock(
  item: AgendaItem,
  votes: readonly VoteSummary[],
  ballots: readonly PartyBallot[],
  locale: Locale,
  compact: boolean,
): SafeHtml {
  const t = getDictionary(locale).meeting;
  // Items with votes count as candidates for the "only votes" filter too.
  const candidate = item.vote_candidate === 1 || votes.length > 0;
  const links: SafeHtml[] = [];
  if (item.source === 'item_page') {
    links.push(html`<a href="${item.source_url}" rel="external">${t.itemPage}</a>`);
  }
  if (item.minutes_url && item.minutes_page) {
    links.push(
      html`<a href="${pdfPageUrl(item.minutes_url, item.minutes_page)}" rel="external">${t.minutesPage} ${item.minutes_page}</a>`,
    );
  } else if (item.source === 'minutes_pdf') {
    links.push(html`<a href="${item.source_url}" rel="external">${t.fromMinutes}</a>`);
  }
  return html`<li id="s${item.section_no}"${candidate ? html` class="candidate"` : ''} data-candidate="${candidate ? '1' : '0'}">
<h3>§ ${item.section_no} ${item.title ?? ''}</h3>
${
  item.vote_candidate === 1 &&
  votes.length === 0 &&
  html`<p class="flag"><strong>${t.candidate}</strong> ${t.candidateNote}${
    item.vote_terms.length > 0 && html` ${t.terms}: <em>${item.vote_terms.join(', ')}</em>.`
  }</p>`
}
<p class="links">${links.map((l, i) => html`${i > 0 && ' · '}${l}`)}</p>
${
  votes.some((v) => v.uuid) &&
  html`<ul class="vote-lines">${votes.filter((v) => v.uuid).map((v) => voteLine(v, locale))}</ul>`
}
${votes.filter((v) => !v.uuid).map((v) => voteBlock(v, ballots.filter((b) => b.vote_id === v.id), locale, { compact }))}
<details>
<summary>${t.showText}</summary>
<div class="item-text">${item.text}</div>
</details>
</li>
`;
}

/**
 * `compact` writes each named ballot once instead of twice (src/render/vote.ts),
 * for a meeting with so many votes that the page would be too big otherwise.
 */
export function renderMeeting(locale: Locale, data: MeetingData, { compact = false }: { compact?: boolean } = {}): string {
  const dict = getDictionary(locale);
  const t = dict.meeting;
  const { meeting, items } = data;
  const votes = data.votes ?? [];
  const ballots = data.ballots ?? [];
  // The "only votes" filter hides nothing when every item has a vote (Eduskunta).
  const filterable =
    (meeting.vote_candidates > 0 || votes.length > 0) &&
    items.some((i) => i.vote_candidate !== 1 && !votes.some((v) => v.agenda_item_id === i.id));
  const title = meetingTitle(meeting, locale);

  const list =
    items.length === 0
      ? html`<p>${t.noItems}</p>`
      : html`${
          filterable &&
          html`<p class="filter" hidden><label><input type="checkbox" id="only-candidates"> ${t.onlyCandidates}</label></p>`
        }
<ol class="items">
${items.map((item) =>
  itemBlock(
    item,
    votes.filter((v) => v.agenda_item_id === item.id),
    ballots,
    locale,
    compact,
  ),
)}</ol>`;

  const level = data.region ? levelOf(data.region.kind) : null;
  const breadcrumbs: Crumb[] = [
    ...(level ? [{ href: levelPath(locale, level), label: dict.levels[level].name }] : []),
    ...(data.region && !(level === 'parliament')
      ? [{ href: regionPath(locale, data.region.slug), label: localisedName(data.region, locale) }]
      : []),
    { href: '', label: title },
  ];

  const body = html`<section class="page-head" aria-labelledby="meeting-heading">
<div class="page-head-text">
<h1 id="meeting-heading">${title}</h1>
<p><a href="${meeting.source_url}" rel="external">${t.source}</a></p>
${
  (meeting.missing_files ?? 0) > 0 &&
  html`<p class="muted">${
    meeting.missing_files === 1
      ? t.missingOne
      : t.missingMany.replace('{n}', formatNumber(meeting.missing_files ?? 0, locale))
  }</p>`
}
</div>
</section>
${
  votes.length > 0 &&
  html`<section aria-labelledby="votes-heading">
<h2 id="votes-heading">${t.votesHeading} (${votes.length})</h2>
${voteList(votes, locale, { place: false })}
</section>`
}
<section aria-labelledby="items-heading">
<h2 id="items-heading">${t.itemsHeading} (${items.length})</h2>
${list}
</section>`;

  return layout({
    locale,
    title,
    body,
    description: getDictionary(locale).seo.meeting.replace('{name}', title),
    scripts: [...(filterable ? ['item-filter'] : []), ...(ballots.length > 0 ? ['table-sort', 'peek', 'ballots'] : [])],
    breadcrumbs,
    section: level ?? undefined,
    pathFor: (l) => meetingPath(l, meeting.id),
  });
}
