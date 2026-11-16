import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import type { MeetingSummary, Overview, Region, VoteSummary } from '../db/index.ts';
import { html, raw, type SafeHtml } from './html.ts';
import { layout, localePath, meetingPath, regionPath } from './layout.ts';

/** What the landing page needs; `null` overview means no database was reachable. */
export interface HomeData {
  overview: Overview | null;
  votes: readonly VoteSummary[];
  meetings: readonly MeetingSummary[];
  regions: readonly Region[];
}

function statusLabel(status: string | null, locale: Locale): string {
  const t = getDictionary(locale).meetings;
  if (status === 'minutes') return t.statusMinutes;
  if (status === 'minutes_unchecked') return t.statusUnchecked;
  if (status === 'agenda') return t.statusAgenda;
  return '';
}

/**
 * The region drop-down. Each option's value is the region page's URL, and
 * src/client/region-select.ts goes there on change. "All regions" (the home
 * page) is offered once there is more than one region. Without JavaScript
 * the same choices are listed as plain links.
 */
function regionSelect(regions: readonly Region[], current: Region | null, locale: Locale): SafeHtml {
  const t = getDictionary(locale).region;
  const choices: { href: string; label: string; selected: boolean }[] = [];
  if (regions.length > 1) {
    choices.push({ href: localePath(locale), label: t.all, selected: current === null });
  }
  for (const r of regions) {
    choices.push({
      href: regionPath(locale, r.slug),
      label: localisedName(r, locale),
      selected: current?.slug === r.slug || (current === null && regions.length === 1),
    });
  }
  return html`<div class="region-select">
<label for="region">${t.label}</label>
<select id="region" data-region-select>
${choices.map((c) => html`<option value="${c.href}"${c.selected ? raw(' selected') : ''}>${c.label}</option>\n`)}</select>
<noscript><ul class="region-links">${choices.map((c) => html`<li><a href="${c.href}">${c.label}</a></li>`)}</ul></noscript>
</div>`;
}

function hero(
  locale: Locale,
  data: HomeData,
  meetings: readonly MeetingSummary[],
  current: Region | null,
): SafeHtml {
  const t = getDictionary(locale);
  const figures: [string, number][] = [
    [t.stats.meetings, meetings.length],
    [t.stats.agendaItems, meetings.reduce((n, m) => n + m.items, 0)],
    [t.stats.voteCandidates, meetings.reduce((n, m) => n + m.vote_candidates, 0)],
  ];
  return html`<section class="hero" aria-labelledby="hero-heading">
<div class="hero-text">
<h1 id="hero-heading">${t.home.title}</h1>
<p>${t.home.intro}</p>
</div>
${data.regions.length > 0 && regionSelect(data.regions, current, locale)}
${
  data.overview &&
  html`<dl class="hero-figures" aria-label="${t.stats.heading}">
${figures.map(([label, value]) => html`<div><dt>${label}</dt><dd>${formatNumber(value, locale)}</dd></div>\n`)}</dl>`
}
</section>`;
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

/**
 * The home page (`region` null: every region) or one region's page. Both
 * have the hero with the region drop-down, then the data tables.
 */
export function renderHome(locale: Locale, data: HomeData, region: Region | null = null): string {
  const t = getDictionary(locale);
  const inRegion = <T extends { organisation_slug: string }>(rows: readonly T[]) =>
    region ? rows.filter((r) => r.organisation_slug === region.slug) : rows;
  const meetingRows = inRegion(data.meetings);
  const voteRows = inRegion(data.votes);

  const votes = !data.overview
    ? html`<p class="muted">${t.votes.noDatabase}</p>`
    : voteRows.length === 0
      ? html`<p class="muted">${t.votes.empty}</p>`
      : votesTable(voteRows, locale);

  const meetings =
    meetingRows.length === 0
      ? html`<p class="muted">${data.overview ? t.meetings.empty : t.votes.noDatabase}</p>`
      : meetingsTable(meetingRows, locale);

  const body = html`${hero(locale, data, meetingRows, region)}
<section id="meetings" aria-labelledby="meetings-heading">
<h2 id="meetings-heading">${t.meetings.heading}</h2>
<p>${t.meetings.intro}</p>
${meetings}
</section>
<section aria-labelledby="votes-heading">
<h2 id="votes-heading">${t.votes.heading}</h2>
${votes}
</section>`;

  const scripts = [
    ...(data.regions.length > 0 ? ['region-select'] : []),
    ...(voteRows.length > 0 || meetingRows.length > 0 ? ['table-sort'] : []),
  ];
  return layout({
    locale,
    title: region ? `${t.home.title} · ${localisedName(region, locale)}` : t.home.title,
    body,
    scripts,
    pathFor: region ? (l) => regionPath(l, region.slug) : localePath,
  });
}
