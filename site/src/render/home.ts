import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import type { MeetingSummary, Overview, Region, VoteSummary } from '../db/index.ts';
import { html, raw, type SafeHtml } from './html.ts';
import { levelOf, type Level } from '../levels.ts';
import { layout, levelPath, meetingPath, regionPath } from './layout.ts';
import { voteTable } from './vote.ts';
import type { Interest } from '../interest.ts';

/** How many votes a level or region page lists: the most interesting ones. */
export const MAX_VOTES = 200;

/** What a level or region page needs; `null` overview means no database was reachable. */
export interface HomeData {
  overview: Overview | null;
  votes: readonly VoteSummary[];
  meetings: readonly MeetingSummary[];
  regions: readonly Region[];
  /** Each vote's interestingness by vote id (src/interest.ts); missing scores count as 0. */
  interest?: ReadonlyMap<number, Interest>;
}

function statusLabel(status: string | null, locale: Locale): string {
  const t = getDictionary(locale).meetings;
  if (status === 'minutes') return t.statusMinutes;
  if (status === 'minutes_unchecked') return t.statusUnchecked;
  if (status === 'agenda') return t.statusAgenda;
  return '';
}

/**
 * What a page covers: one level, or one region. A region page also belongs
 * to its region's level, unless its kind has none.
 */
export type Scope = { kind: 'level'; level: Level } | { kind: 'region'; region: Region };

function scopeLevel(scope: Scope): Level | null {
  return scope.kind === 'level' ? scope.level : levelOf(scope.region.kind);
}

interface Choice {
  href: string;
  label: string;
  selected: boolean;
}

/**
 * The region drop-down of a level or region page: that level's regions, with
 * "All <level>" (the level page) first once the level has more than one. Each
 * option's value is a page URL, and src/client/region-select.ts goes there
 * on change. Without JavaScript the same choices are listed as plain links.
 */
function regionSelect(regions: readonly Region[], level: Level, current: string | null, locale: Locale): SafeHtml {
  const t = getDictionary(locale);
  const inLevel = regions.filter((r) => levelOf(r.kind) === level);
  const choices: Choice[] = inLevel.map((r) => ({
    href: regionPath(locale, r.slug),
    label: localisedName(r, locale),
    selected: current === r.slug || (current === null && inLevel.length === 1),
  }));
  if (inLevel.length > 1) {
    choices.unshift({ href: levelPath(locale, level), label: t.levels[level].all, selected: current === null });
  }
  return html`<div class="region-select">
<label for="region">${t.region.label}</label>
<select id="region" data-region-select>
${choices.map((c) => html`<option value="${c.href}"${c.selected ? raw(' selected') : ''}>${c.label}</option>\n`)}</select>
<noscript><ul class="region-links">${choices.map((c) => html`<li><a href="${c.href}">${c.label}</a></li>`)}</ul></noscript>
</div>`;
}

/**
 * A long table shown by its top, fading out, with a button under it to show
 * the rest (src/client/peek.ts). Without JavaScript the whole table shows.
 */
function peek(content: SafeHtml, locale: Locale): SafeHtml {
  const t = getDictionary(locale).votes;
  return html`<div class="peek" data-peek data-more="${t.showAll}" data-less="${t.showLess}">
${content}
</div>`;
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
 * A level page or one region's page: a heading with its figures and a region
 * drop-down, then its latest votes and every meeting. A level with no regions
 * yet says its data is coming. The front page is src/render/landing.ts.
 */
export function renderHome(locale: Locale, data: HomeData, scope: Scope): string {
  const t = getDictionary(locale);
  const level = scopeLevel(scope);
  // A region of a kind with no level is still shown on its own page.
  const levelRegions =
    scope.kind === 'region' && level === null
      ? [scope.region]
      : data.regions.filter((r) => levelOf(r.kind) === level);
  const slugs =
    scope.kind === 'region' ? new Set([scope.region.slug]) : new Set(levelRegions.map((r) => r.slug));
  const inScope = <T extends { organisation_slug: string }>(rows: readonly T[]) =>
    rows.filter((r) => slugs.has(r.organisation_slug));
  const meetingRows = inScope(data.meetings);
  const voteRows = inScope(data.votes);
  const emptyLevel = scope.kind === 'level' && levelRegions.length === 0;
  const hasPicker = level !== null && !emptyLevel && levelRegions.length > 1;
  // The organisation's name is left out where the page is about one organisation.
  const organisation = scope.kind !== 'region' && levelRegions.length !== 1;

  // Most interesting first; ties newest first (voteRows is newest first already).
  const scoreOf = (v: VoteSummary) => data.interest?.get(v.id)?.score ?? 0;
  const shownVotes = [...voteRows].sort((a, b) => scoreOf(b) - scoreOf(a)).slice(0, MAX_VOTES);
  const votes = !data.overview
    ? html`<p class="notice">${t.votes.noDatabase}</p>`
    : voteRows.length === 0
      ? html`<p class="notice">${t.votes.empty}</p>`
      : html`${
          voteRows.length > shownVotes.length &&
          html`<p class="muted table-note">${t.votes.shownOf
            .replace('{shown}', formatNumber(shownVotes.length, locale))
            .replace('{total}', formatNumber(voteRows.length, locale))}</p>
`
        }${voteTable(shownVotes, locale, { organisation, interest: data.interest ?? new Map() })}`;

  const meetings =
    meetingRows.length === 0
      ? html`<p class="notice">${data.overview ? t.meetings.empty : t.votes.noDatabase}</p>`
      : meetingsTable(meetingRows, locale, organisation);

  const levelName = level && t.levels[level].name;
  const title = scope.kind === 'region' ? localisedName(scope.region, locale) : (levelName ?? '');
  const picker =
    hasPicker && level !== null && regionSelect(data.regions, level, scope.kind === 'region' ? scope.region.slug : null, locale);

  const body = html`<section class="page-head" aria-labelledby="hero-heading">
<div class="page-head-text">
<h1 id="hero-heading">${title}</h1>
${emptyLevel && html`<p class="notice">${t.levels.empty}</p>\n`}${data.overview && !emptyLevel && figures(meetingRows.length, voteRows.length, locale)}
</div>
${picker}
</section>
${
  !emptyLevel &&
  html`<section id="votes" aria-labelledby="votes-heading">
<h2 id="votes-heading">${t.votes.heading} <span class="muted count">${formatNumber(voteRows.length, locale)}</span></h2>
${peek(votes, locale)}
</section>
<section id="meetings" aria-labelledby="meetings-heading">
<h2 id="meetings-heading">${t.meetings.heading} <span class="muted count">${formatNumber(meetingRows.length, locale)}</span></h2>
${peek(meetings, locale)}
</section>`
}`;

  const scripts = [
    ...(hasPicker ? ['region-select'] : []),
    ...(meetingRows.length > 0 || shownVotes.length > 0 ? ['table-sort', 'peek'] : []),
  ];
  return layout({
    locale,
    title,
    body,
    scripts,
    section: level ?? undefined,
    pathFor: scope.kind === 'region' ? (l) => regionPath(l, scope.region.slug) : (l) => levelPath(l, scope.level),
  });
}
