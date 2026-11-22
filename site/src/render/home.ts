import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import type { MeetingSummary, Overview, Region, VoteSummary } from '../db/index.ts';
import { html, raw, type SafeHtml } from './html.ts';
import { LEVELS, levelOf, type Level } from '../levels.ts';
import { layout, levelPath, localePath, meetingPath, peoplePath, regionPath, type Crumb } from './layout.ts';
import { voteList } from './vote.ts';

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
    // The front page's finder starts on a prompt rather than on a page.
    if (regions.length > 1) first = { href: '', label: t.region.placeholder, selected: current === null };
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
<noscript><ul class="region-links">${all
  .filter((c) => c.href !== '')
  .map((c) => html`<li><a href="${c.href}">${c.label}</a></li>`)}</ul></noscript>
</div>`;
}

/** The latest votes and meetings the front page lists; level and region pages list more. */
export const HOME_VOTES = 10;
export const HOME_MEETINGS = 10;

/** The two ways in on the front page: pick your area, or find your representative by name. */
function finders(data: HomeData, locale: Locale): SafeHtml {
  const t = getDictionary(locale);
  // Parliament is not an area: it has its own page and the name search.
  const areas = data.regions.filter((r) => levelOf(r.kind) !== 'parliament');
  return html`<div class="finders">
${
  areas.length > 0 &&
  html`<div class="finder">
<h2>${t.home.areaHeading}</h2>
<p>${t.home.areaText}</p>
${regionSelect(areas, ALL, locale)}
</div>
`
}${personFinder(locale)}
</div>`;
}

/** A name search that opens the representatives browser, which filters by `q`. */
function personFinder(locale: Locale): SafeHtml {
  const t = getDictionary(locale).home;
  return html`<form class="finder" role="search" method="get" action="${peoplePath(locale)}">
<h2>${t.personHeading}</h2>
<p>${t.personText}</p>
<label for="person-q">${t.personLabel}</label>
<div class="search-row">
<input type="search" id="person-q" name="q" autocomplete="name">
<button type="submit" class="button">${t.search}</button>
</div>
<p class="finder-more"><a href="${peoplePath(locale)}">${t.browsePeople}</a></p>
</form>`;
}

/** Cards linking the three level pages, each with what it covers and how many votes it has. */
function levelCards(data: HomeData, locale: Locale): SafeHtml {
  const t = getDictionary(locale);
  return html`<section class="levels" aria-labelledby="levels-heading">
<h2 id="levels-heading">${t.levels.heading}</h2>
<ul class="level-cards">
${LEVELS.map((l) => {
  const slugs = new Set(data.regions.filter((r) => levelOf(r.kind) === l).map((r) => r.slug));
  const votes = data.votes.filter((v) => slugs.has(v.organisation_slug)).length;
  return html`<li><a class="level-card" href="${levelPath(locale, l)}">
<span class="level-name">${t.levels[l].name}</span>
<span class="level-desc">${t.levels[l].desc}</span>
<span class="level-meta">${
    slugs.size === 0
      ? html`<span class="soon">${t.levels.comingSoon}</span>`
      : `${t.stats.votes}: ${formatNumber(votes, locale)}`
  }</span>
</a></li>
`;
})}</ul>
</section>`;
}

/** Meeting and vote counts under a level or region heading. */
function figures(meetings: number, votes: number, locale: Locale): SafeHtml {
  const t = getDictionary(locale).stats;
  return html`<dl class="figures" aria-label="${t.heading}">
<div><dt>${t.meetings}</dt><dd>${formatNumber(meetings, locale)}</dd></div>
<div><dt>${t.votes}</dt><dd>${formatNumber(votes, locale)}</dd></div>
</dl>`;
}

function meetingsTable(meetings: readonly MeetingSummary[], locale: Locale, organisation: boolean): SafeHtml {
  const t = getDictionary(locale).meetings;
  return html`<div class="scroll">
<table class="sortable">
<thead>
<tr>
<th scope="col" data-type="text">${t.date}</th>
<th scope="col" data-type="text">${t.body}</th>
<th scope="col" class="num" data-type="number">${t.votes}</th>
</tr>
</thead>
<tbody>
${meetings.map(
  (m) => html`<tr>
<td data-sort="${m.held_on}"><a href="${meetingPath(locale, m.id)}">${formatDate(m.held_on, locale)}</a></td>
<td>${localisedName({ name_fi: m.body_fi, name_sv: m.body_sv }, locale)}${
    organisation &&
    html`, ${localisedName({ name_fi: m.organisation_fi, name_sv: m.organisation_sv }, locale)}`
  }${m.listed_status && m.listed_status !== 'minutes' && html` <span class="muted">(${statusLabel(m.listed_status, locale)})</span>`}</td>
<td class="num" data-sort="${m.votes}">${formatNumber(m.votes, locale)}</td>
</tr>
`,
)}</tbody>
</table>
</div>`;
}

/**
 * The front page (every level), a level page, or one region's page.
 *
 * The front page is for a voter who wants to find their own area or
 * representative: a search band with both, cards for the three levels, then
 * the latest votes and meetings. A level or region page has a heading with
 * its figures and a region drop-down, then its votes and every meeting. A
 * level with no regions yet says its data is coming.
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
  const home = scope.kind === 'all';
  const hasPicker = home
    ? data.regions.some((r) => levelOf(r.kind) !== 'parliament')
    : !emptyLevel && levelRegions.length > 1;
  // The organisation's name is left out where the page is about one organisation.
  const organisation = scope.kind !== 'region' && levelRegions.length !== 1;

  const shownVotes = voteRows.slice(0, home ? HOME_VOTES : RECENT_VOTES);
  const votes = !data.overview
    ? html`<p class="notice">${t.votes.noDatabase}</p>`
    : voteRows.length === 0
      ? html`<p class="notice">${t.votes.empty}</p>`
      : html`${voteList(shownVotes, locale, { organisation })}
<p class="note">${parliament ? t.parliament.votesIntro : t.votes.intro}</p>`;

  const shownMeetings = home ? meetingRows.slice(0, HOME_MEETINGS) : meetingRows;
  const meetings =
    meetingRows.length === 0
      ? html`<p class="notice">${data.overview ? t.meetings.empty : t.votes.noDatabase}</p>`
      : html`${meetingsTable(shownMeetings, locale, organisation)}
${home && meetingRows.length > shownMeetings.length && html`<p class="note">${t.meetings.latestNote}</p>`}`;

  let top: SafeHtml;
  let breadcrumbs: Crumb[] = [];
  if (home) {
    top = html`<section class="band hero-band" aria-labelledby="hero-heading">
<div class="container">
<h1 id="hero-heading">${t.home.title}</h1>
<p class="lead">${t.home.intro}</p>
${finders(data, locale)}
</div>
</section>
${levelCards(data, locale)}`;
  } else {
    const levelName = level && t.levels[level].name;
    const title = scope.kind === 'region' ? localisedName(scope.region, locale) : (levelName ?? '');
    const intro =
      scope.kind === 'level'
        ? emptyLevel
          ? t.levels.empty
          : parliament
            ? t.parliament.intro
            : t.levels[scope.level].desc
        : parliament
          ? t.parliament.intro
          : null;
    if (scope.kind === 'region' && level) {
      breadcrumbs = [{ href: levelPath(locale, level), label: t.levels[level].name }, { href: '', label: title }];
    } else {
      breadcrumbs = [{ href: '', label: title }];
    }
    const picker = hasPicker && regionSelect(data.regions, scope, locale);
    top = html`<section class="page-head" aria-labelledby="hero-heading">
<div class="page-head-text">
${scope.kind === 'region' && levelName && html`<p class="eyebrow">${levelName}</p>\n`}<h1 id="hero-heading">${title}</h1>
${intro && html`<p class="lead">${intro}</p>\n`}${data.overview && !emptyLevel && figures(meetingRows.length, voteRows.length, locale)}
</div>
${picker}
</section>
${parliament && html`<section class="band person-band">\n<div class="container">\n${personFinder(locale)}\n</div>\n</section>`}`;
  }

  const body = html`${top}
${
  !emptyLevel &&
  html`<section id="votes" aria-labelledby="votes-heading">
<h2 id="votes-heading">${t.votes.heading}</h2>
${votes}
</section>
<section id="meetings" aria-labelledby="meetings-heading">
<h2 id="meetings-heading">${home ? t.meetings.latest : t.meetings.heading}</h2>
<p>${parliament ? t.parliament.meetingsIntro : t.meetings.intro}</p>
${meetings}
</section>`
}`;

  const scripts = [
    ...(hasPicker ? ['region-select'] : []),
    ...(meetingRows.length > 0 ? ['table-sort'] : []),
  ];
  return layout({
    locale,
    title:
      scope.kind === 'level'
        ? t.levels[scope.level].name
        : scope.kind === 'region'
          ? localisedName(scope.region, locale)
          : t.home.title,
    body,
    scripts,
    breadcrumbs,
    section: level ?? (home ? 'home' : undefined),
    pathFor:
      scope.kind === 'region'
        ? (l) => regionPath(l, scope.region.slug)
        : scope.kind === 'level'
          ? (l) => levelPath(l, scope.level)
          : localePath,
  });
}
