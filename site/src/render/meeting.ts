import { formatDate, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import type { AgendaItem, MeetingSummary } from '../db/index.ts';
import { html, type SafeHtml } from './html.ts';
import { layout, localePath, meetingPath } from './layout.ts';

export interface MeetingData {
  meeting: MeetingSummary;
  items: readonly AgendaItem[];
}

/** Link to a page of a PDF; browsers' built-in viewers honour #page=N. */
function pdfPageUrl(url: string, page: number): string {
  return `${url.split('#')[0]}#page=${page}`;
}

export function meetingTitle(meeting: MeetingSummary, locale: Locale): string {
  const body = localisedName({ name_fi: meeting.body_fi, name_sv: meeting.body_sv }, locale);
  return `${body} ${formatDate(meeting.held_on, locale)}`;
}

function itemBlock(item: AgendaItem, locale: Locale): SafeHtml {
  const t = getDictionary(locale).meeting;
  const candidate = item.vote_candidate === 1;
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
  candidate &&
  html`<p class="flag"><strong>${t.candidate}.</strong> ${t.candidateNote}${
    item.vote_terms.length > 0 && html` ${t.terms}: <em>${item.vote_terms.join(', ')}</em>.`
  }</p>`
}
<p class="links">${links.map((l, i) => html`${i > 0 && ' · '}${l}`)}</p>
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
  const org = localisedName({ name_fi: meeting.organisation_fi, name_sv: meeting.organisation_sv }, locale);
  const title = meetingTitle(meeting, locale);

  const list =
    items.length === 0
      ? html`<p>${t.noItems}</p>`
      : html`${
          meeting.vote_candidates > 0 &&
          html`<p class="filter" hidden><label><input type="checkbox" id="only-candidates"> ${t.onlyCandidates}</label></p>`
        }
<ol class="items">
${items.map((item) => itemBlock(item, locale))}</ol>`;

  const body = html`<p><a href="${localePath(locale)}">← ${t.back}</a></p>
<h1>${title}</h1>
<p>${org}. <a href="${meeting.source_url}" rel="external">${t.source}</a></p>
<h2>${t.itemsHeading} (${items.length})</h2>
${list}`;

  return layout({
    locale,
    title,
    body,
    scripts: meeting.vote_candidates > 0 ? ['item-filter'] : [],
    pathFor: (l) => meetingPath(l, meeting.id),
  });
}
