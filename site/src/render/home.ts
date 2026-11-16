import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import type { MeetingSummary, Overview, VoteSummary } from '../db/index.ts';
import { html, type SafeHtml } from './html.ts';
import { layout, meetingPath } from './layout.ts';

/** What the landing page needs; `null` overview means no database was reachable. */
export interface HomeData {
  overview: Overview | null;
  votes: readonly VoteSummary[];
  meetings: readonly MeetingSummary[];
}

function statusLabel(status: string | null, locale: Locale): string {
  const t = getDictionary(locale).meetings;
  if (status === 'minutes') return t.statusMinutes;
  if (status === 'minutes_unchecked') return t.statusUnchecked;
  if (status === 'agenda') return t.statusAgenda;
  return '';
}

function meetingsTable(meetings: readonly MeetingSummary[], locale: Locale): SafeHtml {
  const t = getDictionary(locale).meetings;
  const num = (n: number) => html`<td class="num" data-sort="${n}">${formatNumber(n, locale)}</td>`;
  return html`<div class="scroll">
<table class="sortable">
<thead>
<tr>
<th scope="col" data-type="text">${t.date}</th>
<th scope="col" data-type="text">${t.body}</th>
<th scope="col" class="num" data-type="number">${t.items}</th>
<th scope="col" class="num" data-type="number">${t.candidates}</th>
</tr>
</thead>
<tbody>
${meetings.map(
  (m) => html`<tr>
<td data-sort="${m.held_on}"><a href="${meetingPath(locale, m.id)}">${formatDate(m.held_on, locale)}</a></td>
<td>${localisedName({ name_fi: m.body_fi, name_sv: m.body_sv }, locale)}, ${localisedName(
    { name_fi: m.organisation_fi, name_sv: m.organisation_sv },
    locale,
  )}${m.listed_status && m.listed_status !== 'minutes' && html` <span class="muted">(${statusLabel(m.listed_status, locale)})</span>`}</td>
${num(m.items)}${num(m.vote_candidates)}
</tr>
`,
)}</tbody>
</table>
</div>`;
}

function votesTable(votes: readonly VoteSummary[], locale: Locale): SafeHtml {
  const t = getDictionary(locale).votes;
  const num = (n: number) => html`<td class="num" data-sort="${n}">${formatNumber(n, locale)}</td>`;
  return html`<div class="scroll">
<table class="sortable">
<thead>
<tr>
<th scope="col" data-type="text">${t.date}</th>
<th scope="col" data-type="text">${t.body}</th>
<th scope="col" data-type="text">${t.question}</th>
<th scope="col" class="num" data-type="number">${t.yes}</th>
<th scope="col" class="num" data-type="number">${t.no}</th>
<th scope="col" class="num" data-type="number">${t.blank}</th>
<th scope="col" class="num" data-type="number">${t.absent}</th>
</tr>
</thead>
<tbody>
${votes.map(
  (v) => html`<tr>
<td data-sort="${v.held_on}">${formatDate(v.held_on, locale)}</td>
<td>${localisedName({ name_fi: v.body_fi, name_sv: v.body_sv }, locale)}<br><span class="muted">${localisedName(
    { name_fi: v.organisation_fi, name_sv: v.organisation_sv },
    locale,
  )}</span></td>
<td>${v.section_no ? `§ ${v.section_no} ` : ''}${v.question} <a href="${v.source_url}" rel="external">${t.source}</a></td>
${num(v.stated_yes)}${num(v.stated_no)}${num(v.stated_blank)}${num(v.stated_absent)}
</tr>
`,
)}</tbody>
</table>
</div>`;
}

function statsList(overview: Overview, locale: Locale): SafeHtml {
  const t = getDictionary(locale).stats;
  const rows: [string, number][] = [
    [t.organisations, overview.organisations],
    [t.bodies, overview.bodies],
    [t.meetings, overview.meetings],
    [t.documents, overview.documents],
    [t.agendaItems, overview.agendaItems],
    [t.voteCandidates, overview.voteCandidates],
  ];
  return html`<section aria-labelledby="stats-heading">
<h2 id="stats-heading">${t.heading}</h2>
<dl class="stats">
${rows.map(([label, value]) => html`<div><dt>${label}</dt><dd>${formatNumber(value, locale)}</dd></div>\n`)}</dl>
</section>`;
}

export function renderHome(locale: Locale, data: HomeData): string {
  const t = getDictionary(locale);
  const votes = !data.overview
    ? html`<p class="muted">${t.votes.noDatabase}</p>`
    : data.votes.length === 0
      ? html`<p class="muted">${t.votes.empty}</p>`
      : votesTable(data.votes, locale);

  const meetings =
    data.meetings.length === 0
      ? html`<p class="muted">${data.overview ? t.meetings.empty : t.votes.noDatabase}</p>`
      : meetingsTable(data.meetings, locale);

  const body = html`<h1>${t.home.title}</h1>
<p class="lede">${t.home.intro}</p>
<section id="meetings" aria-labelledby="meetings-heading">
<h2 id="meetings-heading">${t.meetings.heading}</h2>
<p>${t.meetings.intro}</p>
${meetings}
</section>
<section aria-labelledby="votes-heading">
<h2 id="votes-heading">${t.votes.heading}</h2>
${votes}
</section>
${data.overview && statsList(data.overview, locale)}`;

  return layout({
    locale,
    title: t.home.title,
    body,
    scripts: data.votes.length > 0 || data.meetings.length > 0 ? ['table-sort'] : [],
  });
}
