import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import type { Overview, VoteSummary } from '../db/index.ts';
import { html, type SafeHtml } from './html.ts';
import { layout } from './layout.ts';

/** What the landing page needs; `null` overview means no database was reachable. */
export interface HomeData {
  overview: Overview | null;
  votes: readonly VoteSummary[];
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

  const body = html`<h1>${t.home.title}</h1>
<p class="lede">${t.home.intro}</p>
<section aria-labelledby="votes-heading">
<h2 id="votes-heading">${t.votes.heading}</h2>
${votes}
</section>
${data.overview && statsList(data.overview, locale)}`;

  return layout({
    locale,
    title: t.home.title,
    body,
    scripts: data.votes.length > 0 ? ['table-sort'] : [],
  });
}
