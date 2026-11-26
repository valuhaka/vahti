/**
 * The search page (/search/, /sv/search/, /en/search/): a search box and
 * filters over the Pagefind index of every vote (src/search.ts). The
 * results are found and drawn in the browser by src/client/search.ts; this
 * page holds the form, with every filter's options made here from the
 * data, and the strings the script needs.
 *
 * The form starts from the URL (?q=, ?level=, ?region=, ?year=, ?outcome=,
 * ?sort=), so other pages and people can link to a search.
 */
import type { Region } from '../db/index.ts';
import { LOCALE_TAGS, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import { LEVELS, levelOf } from '../levels.ts';
import { SEARCH_DIR } from '../search.ts';
import { html, raw } from './html.ts';
import { layout, localePath, searchPath } from './layout.ts';

export interface SearchPageData {
  regions: readonly Region[];
  /** Years that have votes, newest first. */
  years: readonly string[];
}

/** The sort orders the page offers, in menu order; the client maps each to Pagefind's `sort`. */
export const SEARCH_SORTS = ['relevance', 'newest', 'oldest', 'interest'] as const;

/** JSON for a <script type="application/json">: "<" escaped so no string can close the element. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

export function renderSearch(locale: Locale, data: SearchPageData): string {
  const t = getDictionary(locale);
  const s = t.search;
  const collator = new Intl.Collator(locale);
  const groups = LEVELS.map((level) => ({
    level,
    regions: data.regions
      .filter((r) => levelOf(r.kind) === level)
      .map((r) => ({ slug: r.slug, name: localisedName(r, locale) }))
      .sort((a, b) => collator.compare(a.name, b.name)),
  })).filter((g) => g.regions.length > 0);

  // What src/client/search.ts needs to draw results in this language.
  const strings = {
    locale,
    tag: LOCALE_TAGS[locale],
    prefix: localePath(locale),
    bundle: `/${SEARCH_DIR}/`,
    yes: t.votes.yes,
    no: t.votes.no,
    review: t.votes.needsReview,
    prompt: s.prompt,
    searching: s.searching,
    count: s.count,
    none: s.none,
    unavailable: s.unavailable,
  };

  const sortLabel = {
    relevance: s.sortRelevance,
    newest: s.sortNewest,
    oldest: s.sortOldest,
    interest: s.sortInterest,
  } as const;

  const body = html`<h1>${s.heading}</h1>
<p class="lead">${s.intro}</p>
<form class="vote-filters search-form" role="search" action="${searchPath(locale)}" method="get" data-search>
<input type="search" name="q" placeholder="${s.placeholder}" aria-label="${s.label}" autocomplete="off" enterkeyhint="search">
${
  groups.length > 1 &&
  html`<select name="level" aria-label="${s.level}">
<option value="">${s.allLevels}</option>
${groups.map((g) => html`<option value="${g.level}">${t.levels[g.level].name}</option>\n`)}</select>`
}
<select name="region" aria-label="${s.region}">
<option value="">${s.allRegions}</option>
${groups.map(
  (g) => html`<optgroup label="${t.levels[g.level].name}">
${g.regions.map((r) => html`<option value="${r.slug}" data-level="${g.level}">${r.name}</option>\n`)}</optgroup>
`,
)}</select>
<select name="year" aria-label="${s.year}">
<option value="">${s.allYears}</option>
${data.years.map((y) => html`<option value="${y}">${y}</option>\n`)}</select>
<select name="outcome" aria-label="${s.outcome}">
<option value="">${s.anyOutcome}</option>
<option value="yes">${s.outcomeYes}</option>
<option value="no">${s.outcomeNo}</option>
<option value="tie">${s.outcomeTie}</option>
</select>
<select name="sort" aria-label="${s.sort}">
${SEARCH_SORTS.map((key) => html`<option value="${key}">${sortLabel[key]}</option>\n`)}</select>
</form>
<noscript><p class="muted">${s.noScript}</p></noscript>
<p class="muted search-status" aria-live="polite" data-search-status></p>
<div class="search-results">
<ul class="vote-list" data-search-results></ul>
<button type="button" class="peek-toggle" hidden data-search-more>${s.more}</button>
</div>
<script type="application/json" id="search-strings">${raw(scriptJson(strings))}</script>
`;

  return layout({
    locale,
    title: s.title,
    body,
    scripts: ['search'],
    pathFor: searchPath,
    breadcrumbs: [{ href: searchPath(locale), label: s.title }],
  });
}
