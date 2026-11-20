import { formatDate, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import type { AgendaItem, MeetingSummary, VoteBallot, VoteSummary } from '../db/index.ts';
import { html, type SafeHtml } from './html.ts';
import { layout, localePath, meetingPath } from './layout.ts';
import { CHOICES, countText, reviewBadge, voteBlock, voteLabel, voteSubtitle } from './vote.ts';

/** "Yes 20 · No 55 · Blank 4 · Absent –" */
function countsLine(vote: VoteSummary, locale: Locale): string {
  const t = getDictionary(locale).votes;
  return CHOICES.map((c) => `${t[c]} ${countText(vote.counts[c], locale)}`).join(' · ');
}

export interface MeetingData {
  meeting: MeetingSummary;
  items: readonly AgendaItem[];
  /** The meeting's votes and their ballots; empty before step 3. */
  votes?: readonly VoteSummary[];
  ballots?: readonly VoteBallot[];
}

/** Link to a page of a PDF; browsers' built-in viewers honour #page=N. */
function pdfPageUrl(url: string, page: number): string {
  return `${url.split('#')[0]}#page=${page}`;
}

export function meetingTitle(meeting: MeetingSummary, locale: Locale): string {
  const body = localisedName({ name_fi: meeting.body_fi, name_sv: meeting.body_sv }, locale);
  return `${body} ${formatDate(meeting.held_on, locale)}`;
}

function itemBlock(
  item: AgendaItem,
  votes: readonly VoteSummary[],
  ballots: readonly VoteBallot[],
  locale: Locale,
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
${votes.map((v) => voteBlock(v, ballots.filter((b) => b.vote_id === v.id), locale))}
<details>
<summary>${t.showText}</summary>
<div class="item-text">${item.text}</div>
</details>
</li>
`;
}

export function renderMeeting(locale: Locale, data: MeetingData): string {
  const dict = getDictionary(locale);
  const t = dict.meeting;
  const { meeting, items } = data;
  const votes = data.votes ?? [];
  const ballots = data.ballots ?? [];
  // The "only votes" filter hides nothing when every item has a vote (Eduskunta).
  const filterable =
    (meeting.vote_candidates > 0 || votes.length > 0) &&
    items.some((i) => i.vote_candidate !== 1 && !votes.some((v) => v.agenda_item_id === i.id));
  const org = localisedName({ name_fi: meeting.organisation_fi, name_sv: meeting.organisation_sv }, locale);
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
  ),
)}</ol>`;

  const body = html`<p><a href="${localePath(locale)}">← ${t.back}</a></p>
<h1>${title}</h1>
<p>${org}. <a href="${meeting.source_url}" rel="external">${t.source}</a></p>
${
  votes.length > 0 &&
  html`<h2>${dict.stats.votes} (${votes.length})</h2>
<ul class="vote-index">
${votes.map(
  (v) =>
    html`<li><a href="#v${v.id}">${voteLabel(v, ' · ')}</a>${voteSubtitle(v) && html` · ${voteSubtitle(v)}`} <span class="muted">${countsLine(v, locale)}</span>${reviewBadge(v, locale)}</li>\n`,
)}</ul>`
}
<h2>${t.itemsHeading} (${items.length})</h2>
${list}`;

  return layout({
    locale,
    title,
    body,
    scripts: filterable ? ['item-filter'] : [],
    pathFor: (l) => meetingPath(l, meeting.id),
  });
}
