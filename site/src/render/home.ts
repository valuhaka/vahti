import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import type { MeetingSummary, Overview, Region, VoteSummary } from '../db/index.ts';
import { html, raw, type SafeHtml } from './html.ts';
import { LEVELS, levelOf, type Level } from '../levels.ts';
import { layout, levelPath, localePath, meetingPath, regionPath } from './layout.ts';
import { CHOICES, countText, reviewBadge, voteLabel, voteSubtitle } from './vote.ts';

/** How many of the latest votes a home, level or region page lists. */
export const RECENT_VOTES = 30;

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
 * What a page covers: every level (the home page), one level, or one region.
 * A region page also belongs to its region's level.
 */
export type Scope =
  | { kind: 'all' }
  | { kind: 'level'; level: Level }
  | { kind: 'region'; region: Region };

const ALL: Scope = { kind: 'all' };

function scopeLevel(scope: Scope): Level | null {
  if (scope.kind === 'level') return scope.level;
  if (scope.kind === 'region') return levelOf(scope.region.kind);
  return null;
}

interface Choice {
  href: string;
  label: string;
  selected: boolean;
}

/**
 * The region drop-down. Each option's value is a page URL, and
 * src/client/region-select.ts goes there on change. On the home page the
 * regions are grouped by level, with "All regions" first once there is more
 * than one. On a level or region page only that level's regions are listed,
 * with "All <level>" (the level page) first once the level has more than one.
 * Without JavaScript the same choices are listed as plain links.
 */
function regionSelect(regions: readonly Region[], scope: Scope, locale: Locale): SafeHtml {
  const t = getDictionary(locale);
  const level = scopeLevel(scope);
  const current = scope.kind === 'region' ? scope.region.slug : null;
  const choice = (r: Region, only: boolean): Choice => ({
    href: regionPath(locale, r.slug),
    label: localisedName(r, locale),
    selected: current === r.slug || (current === null && only),
  });

  let first: Choice | null = null;
  let groups: { label: string | null; choices: Choice[] }[];
  if (level === null) {
    if (regions.length > 1) first = { href: localePath(locale), label: t.region.all, selected: current === null };
    const only = regions.length === 1;
    groups = LEVELS.map((l) => ({
      label: t.levels[l].name,
      choices: regions.filter((r) => levelOf(r.kind) === l).map((r) => choice(r, only)),
    }));
    // Regions of a kind with no level still get a page; list them last.
    groups.push({ label: null, choices: regions.filter((r) => levelOf(r.kind) === null).map((r) => choice(r, only)) });
    groups = groups.filter((g) => g.choices.length > 0);
    // One group needs no heading.
    if (groups.length === 1 && groups[0]) groups[0].label = null;
  } else {
    const inLevel = regions.filter((r) => levelOf(r.kind) === level);
    if (inLevel.length > 1) {
      first = { href: levelPath(locale, level), label: t.levels[level].all, selected: current === null };
    }
    groups = [{ label: null, choices: inLevel.map((r) => choice(r, inLevel.length === 1)) }];
  }

  const option = (c: Choice) => html`<option value="${c.href}"${c.selected ? raw(' selected') : ''}>${c.label}</option>\n`;
  const all = [...(first ? [first] : []), ...groups.flatMap((g) => g.choices)];
  return html`<div class="region-select">
<label for="region">${t.region.label}</label>
<select id="region" data-region-select>
${first && option(first)}${groups.map((g) =>
    g.label === null
      ? g.choices.map(option)
      : html`<optgroup label="${g.label}">\n${g.choices.map(option)}</optgroup>\n`,
  )}</select>
<noscript><ul class="region-links">${all.map((c) => html`<li><a href="${c.href}">${c.label}</a></li>`)}</ul></noscript>
</div>`;
}

/**
 * Tabs for the three levels, linking the level pages. The current level is
 * marked, and a level with no regions yet says it is coming.
 */
function levelTabs(regions: readonly Region[], active: Level | null, locale: Locale): SafeHtml {
  const t = getDictionary(locale).levels;
  return html`<nav class="level-tabs" aria-label="${t.label}">
${LEVELS.map((l) => {
  const empty = !regions.some((r) => levelOf(r.kind) === l);
  return html`<a href="${levelPath(locale, l)}"${l === active ? raw(' aria-current="page"') : ''}>${t[l].name}${
    empty && html` <span class="soon">${t.comingSoon}</span>`
  }</a>\n`;
})}</nav>`;
}

function hero(
  locale: Locale,
  data: HomeData,
  meetings: readonly MeetingSummary[],
  scope: Scope,
  levelRegions: readonly Region[],
  votes: number,
): SafeHtml {
  const t = getDictionary(locale);
  const level = scopeLevel(scope);
  const emptyLevel = scope.kind === 'level' && levelRegions.length === 0;
  const parliament = level === 'parliament';
  const figures: [string, number][] = [
    [t.stats.meetings, meetings.length],
    [t.stats.agendaItems, meetings.reduce((n, m) => n + m.items, 0)],
    // Parliament votes come as structured data, so there are no keyword candidates.
    ...(parliament ? [] : [[t.stats.voteCandidates, meetings.reduce((n, m) => n + m.vote_candidates, 0)] as [string, number]]),
    [t.stats.votes, votes],
  ];
  const title = scope.kind === 'level' ? t.levels[scope.level].name : t.home.title;
  const intro = emptyLevel ? t.levels.empty : parliament ? t.parliament.intro : t.home.intro;
  return html`<section class="hero" aria-labelledby="hero-heading">
${levelTabs(data.regions, level, locale)}
<div class="hero-text">
<h1 id="hero-heading">${title}</h1>
<p>${intro}</p>
</div>
${!emptyLevel && levelRegions.length > 0 && regionSelect(data.regions, scope, locale)}
${
  data.overview &&
  !emptyLevel &&
  html`<dl class="hero-figures" aria-label="${t.stats.heading}">
${figures.map(([label, value]) => html`<div><dt>${label}</dt><dd>${formatNumber(value, locale)}</dd></div>\n`)}</dl>`
}
</section>`;
}

function meetingsTable(meetings: readonly MeetingSummary[], locale: Locale, candidates = true): SafeHtml {
  const t = getDictionary(locale).meetings;
  const num = (n: number) => html`<td class="num" data-sort="${n}">${formatNumber(n, locale)}</td>`;
  return html`<div class="scroll">
<table class="sortable">
<thead>
<tr>
<th scope="col" data-type="text">${t.date}</th>
<th scope="col" data-type="text">${t.body}</th>
<th scope="col" class="num" data-type="number">${t.items}</th>
${candidates && html`<th scope="col" class="num" data-type="number">${t.candidates}</th>\n`}<th scope="col" class="num" data-type="number">${t.votes}</th>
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
${num(m.items)}${candidates && num(m.vote_candidates)}${num(m.votes)}
</tr>
`,
)}</tbody>
</table>
</div>`;
}

function votesTable(votes: readonly VoteSummary[], locale: Locale): SafeHtml {
  const t = getDictionary(locale).votes;
  const num = (n: number | null) =>
    html`<td class="num" data-sort="${n ?? -1}">${countText(n, locale)}</td>`;
  return html`<div class="scroll">
<table class="sortable">
<thead>
<tr>
<th scope="col" data-type="text">${t.date}</th>
<th scope="col" data-type="text">${t.body}</th>
<th scope="col" data-type="text">${t.question}</th>
${CHOICES.map((c) => html`<th scope="col" class="num" data-type="number">${t[c]}</th>\n`)}</tr>
</thead>
<tbody>
${votes.map(
  (v) => html`<tr>
<td data-sort="${v.held_on}"><a href="${meetingPath(locale, v.meeting_id)}">${formatDate(v.held_on, locale)}</a></td>
<td>${localisedName({ name_fi: v.body_fi, name_sv: v.body_sv }, locale)}<br><span class="muted">${localisedName(
    { name_fi: v.organisation_fi, name_sv: v.organisation_sv },
    locale,
  )}</span></td>
<td><a href="${meetingPath(locale, v.meeting_id)}#v${v.id}">${voteLabel(v)}</a>${reviewBadge(v, locale)} <a href="${v.source_url}" rel="external" class="muted">${t.source}</a>${
  voteSubtitle(v) && html`<br><span class="muted">${voteSubtitle(v)}</span>`
}</td>
${CHOICES.map((c) => num(v.counts[c]))}
</tr>
`,
)}</tbody>
</table>
</div>`;
}

/**
 * The home page (every level), a level page, or one region's page. Each has
 * the hero with the level tabs and the region drop-down, then the data
 * tables. A level with no regions yet shows only the hero, saying so.
 */
export function renderHome(locale: Locale, data: HomeData, scope: Scope = ALL): string {
  const t = getDictionary(locale);
  const level = scopeLevel(scope);
  // A region of a kind with no level is still shown on its own page.
  const levelRegions =
    scope.kind === 'region' && level === null
      ? [scope.region]
      : data.regions.filter((r) => level === null || levelOf(r.kind) === level);
  const slugs =
    scope.kind === 'region' ? new Set([scope.region.slug]) : new Set(levelRegions.map((r) => r.slug));
  const inScope = <T extends { organisation_slug: string }>(rows: readonly T[]) =>
    scope.kind === 'all' ? rows : rows.filter((r) => slugs.has(r.organisation_slug));
  const meetingRows = inScope(data.meetings);
  const voteRows = inScope(data.votes);
  const emptyLevel = scope.kind === 'level' && levelRegions.length === 0;
  const parliament = level === 'parliament';

  const votes = !data.overview
    ? html`<p class="muted">${t.votes.noDatabase}</p>`
    : voteRows.length === 0
      ? html`<p class="muted">${t.votes.empty}</p>`
      : html`<p>${parliament ? t.parliament.votesIntro : t.votes.intro}</p>
${votesTable(voteRows.slice(0, RECENT_VOTES), locale)}`;

  const meetings =
    meetingRows.length === 0
      ? html`<p class="muted">${data.overview ? t.meetings.empty : t.votes.noDatabase}</p>`
      : meetingsTable(meetingRows, locale, !parliament);

  const body = html`${hero(locale, data, meetingRows, scope, levelRegions, voteRows.length)}
${
  !emptyLevel &&
  html`<section id="votes" aria-labelledby="votes-heading">
<h2 id="votes-heading">${t.votes.heading}</h2>
${votes}
</section>
<section id="meetings" aria-labelledby="meetings-heading">
<h2 id="meetings-heading">${t.meetings.heading}</h2>
<p>${parliament ? t.parliament.meetingsIntro : t.meetings.intro}</p>
${meetings}
</section>`
}`;

  const scripts = [
    ...(!emptyLevel && levelRegions.length > 0 ? ['region-select'] : []),
    ...(voteRows.length > 0 || meetingRows.length > 0 ? ['table-sort'] : []),
  ];
  return layout({
    locale,
    title:
      scope.kind === 'level'
        ? t.levels[scope.level].name
        : scope.kind === 'region'
          ? `${t.home.title} · ${localisedName(scope.region, locale)}`
          : t.home.title,
    body,
    scripts,
    pathFor:
      scope.kind === 'region'
        ? (l) => regionPath(l, scope.region.slug)
        : scope.kind === 'level'
          ? (l) => levelPath(l, scope.level)
          : localePath,
  });
}
