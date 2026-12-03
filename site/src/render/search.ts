/**
 * The search box at the top of the front page (src/render/landing.ts): a
 * keyword search over the Pagefind index of every vote (src/search.ts),
 * narrowed by level, with three example searches under it. The results are
 * found and drawn in the browser by src/client/search.ts, as rows of a vote
 * table like the level pages' one, in place of the front page's cards while a search is open.
 *
 * The box starts from the URL (?q=, ?level=), so a search can be linked:
 * /?q=ukraina. Everything here is hidden in the HTML and shown by the
 * script, so without JavaScript no dead control appears.
 */
import { LOCALE_TAGS, getDictionary, type Locale } from '../i18n/index.ts';
import type { Level } from '../levels.ts';
import { SEARCH_DIR } from '../search.ts';
import { html, raw, type SafeHtml } from './html.ts';
import { localePath } from './layout.ts';

/** The example searches under the box, the same in every language: the votes are in Finnish. */
export const SEARCH_EXAMPLES = ['alijäämä', 'ukraina', 'maahanmuutto'] as const;

/** JSON for a <script type="application/json">: "<" escaped so no string can close the element. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

/** A link that opens a search on the front page, e.g. /sv/?q=ukraina. */
export function searchHref(locale: Locale, query: string): string {
  return `${localePath(locale)}?q=${encodeURIComponent(query)}`;
}

/**
 * The search form, the example links and the (empty) results. `levels` are
 * the levels that have votes, for the level menu; with one or none the menu
 * is left out.
 */
export function searchBox(locale: Locale, levels: readonly Level[]): SafeHtml {
  const t = getDictionary(locale);
  const s = t.search;

  // What src/client/search.ts needs to draw results in this language.
  const strings = {
    locale,
    tag: LOCALE_TAGS[locale],
    prefix: localePath(locale),
    bundle: `/${SEARCH_DIR}/`,
    yes: t.votes.yes,
    no: t.votes.no,
    review: t.votes.needsReview,
    none: s.none,
    unavailable: s.unavailable,
  };

  return html`<div class="landing-search" hidden data-search-box>
<form class="search-form" role="search" action="${localePath(locale)}" method="get" data-search>
<input type="search" name="q" placeholder="${s.placeholder}" aria-label="${s.label}" autocomplete="off" enterkeyhint="search">
${
  levels.length > 1 &&
  html`<select name="level" aria-label="${s.level}">
<option value="">${s.allLevels}</option>
${levels.map((level) => html`<option value="${level}">${t.levels[level].name}</option>\n`)}</select>`
}
</form>
<p class="search-examples">${s.examples} ${SEARCH_EXAMPLES.map(
    (q, i) => html`${i > 0 && ', '}<a href="${searchHref(locale, q)}" data-search-example="${q}"><em>${q}</em></a>`,
  )}</p>
<div class="search-results" hidden data-search-results-box>
<p class="muted search-status" aria-live="polite" data-search-status></p>
<div class="scroll search-table">
<table class="stack vote-table">
<thead>
<tr>
<th scope="col">${t.votes.question}</th>
<th scope="col" class="num count">${t.votes.yes}</th>
<th scope="col" class="num count">${t.votes.no}</th>
<th scope="col">${t.votes.date}</th>
<th scope="col">${t.votes.body}</th>
</tr>
</thead>
<tbody data-search-results></tbody>
</table>
</div>
<button type="button" class="peek-toggle" hidden data-search-more>${s.more}</button>
</div>
<script type="application/json" id="search-strings">${raw(scriptJson(strings))}</script>
</div>
`;
}
