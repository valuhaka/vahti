import { LOCALES, LOCALE_NAMES, LOCALE_TAGS, getDictionary, type Locale } from '../i18n/index.ts';
import { LEVELS, LEVEL_SEGMENT, type Level } from '../levels.ts';
import { html, raw, type SafeHtml } from './html.ts';

/** URL path of a locale's root: Finnish at /, the others under /sv/ and /en/. */
export function localePath(locale: Locale): string {
  return locale === 'fi' ? '/' : `/${locale}/`;
}

/** Where the built file for a locale's page goes, relative to dist/. */
export function localeFile(locale: Locale): string {
  return locale === 'fi' ? 'index.html' : `${locale}/index.html`;
}

/** URL path of a meeting page in a locale, e.g. /sv/meetings/12/. */
export function meetingPath(locale: Locale, id: number): string {
  return `${localePath(locale)}meetings/${id}/`;
}

/** Where a meeting page goes, relative to dist/. */
export function meetingFile(locale: Locale, id: number): string {
  return `${locale === 'fi' ? '' : `${locale}/`}meetings/${id}/index.html`;
}

/** URL path of a region page, e.g. /pirha/ or /sv/pirha/. */
export function regionPath(locale: Locale, slug: string): string {
  return `${localePath(locale)}${slug}/`;
}

/** Where a region page goes, relative to dist/. */
export function regionFile(locale: Locale, slug: string): string {
  return `${locale === 'fi' ? '' : `${locale}/`}${slug}/index.html`;
}

/** URL path of a level page, e.g. /wellbeing-counties/ or /sv/municipalities/. */
export function levelPath(locale: Locale, level: Level): string {
  return `${localePath(locale)}${LEVEL_SEGMENT[level]}/`;
}

/** Where a level page goes, relative to dist/. */
export function levelFile(locale: Locale, level: Level): string {
  return `${locale === 'fi' ? '' : `${locale}/`}${LEVEL_SEGMENT[level]}/index.html`;
}

/** URL path of the representatives index, e.g. /sv/person/. */
export function peoplePath(locale: Locale): string {
  return `${localePath(locale)}person/`;
}

/** URL path of a representative's page, e.g. /person/petteri-orpo/. */
export function personPath(locale: Locale, slug: string): string {
  return `${peoplePath(locale)}${slug}/`;
}

/** Where the representatives index (slug null) or a representative's page goes, relative to dist/. */
export function personFile(locale: Locale, slug: string | null): string {
  return `${locale === 'fi' ? '' : `${locale}/`}person/${slug === null ? '' : `${slug}/`}index.html`;
}

/** URL path of the parties index, e.g. /sv/party/. */
export function partiesPath(locale: Locale): string {
  return `${localePath(locale)}party/`;
}

/** URL path of a party's page, e.g. /party/kok/. */
export function partyPath(locale: Locale, slug: string): string {
  return `${partiesPath(locale)}${slug}/`;
}

/** Where the parties index (slug null) or a party's page goes, relative to dist/. */
export function partyFile(locale: Locale, slug: string | null): string {
  return `${locale === 'fi' ? '' : `${locale}/`}party/${slug === null ? '' : `${slug}/`}index.html`;
}

/** Path segments other pages use; a region slug must not be one of these. */
export const RESERVED_SEGMENTS: readonly string[] = [
  'assets',
  'meetings',
  'person',
  'party',
  ...LOCALES,
  ...Object.values(LEVEL_SEGMENT),
];

/** One step of the breadcrumb trail; the last one is the current page and is not linked. */
export interface Crumb {
  href: string;
  label: string;
}

/** Which main menu entry a page belongs to. */
export type Section = 'home' | Level | 'people' | 'parties';

interface LayoutProps {
  locale: Locale;
  title: string;
  body: SafeHtml;
  /** Compiled browser modules from src/client, by file name without extension. */
  scripts?: readonly string[];
  /** This page's path in any locale, for the language switcher; defaults to the home page. */
  pathFor?: (locale: Locale) => string;
  /**
   * The trail above the page content, without the front page (it is added).
   * The last crumb is the page itself. Leave it out on the front page.
   */
  breadcrumbs?: readonly Crumb[];
  /** The menu entry to mark as current; by default worked out from the page's path. */
  section?: Section;
}

/**
 * Applies the saved or system theme before the first paint, so night mode
 * does not flash white. The toggle button is wired by src/client/theme.ts.
 */
const THEME_BOOT = raw(`<script>
try {
  var t = localStorage.getItem('vahti-theme');
  if (t === 'night' || (t === null && matchMedia('(prefers-color-scheme: dark)').matches))
    document.documentElement.classList.add('night-mode');
} catch (e) {}
</script>`);

/** The source code, linked from the footer. */
const REPOSITORY = 'https://github.com/valuhaka/vahti';

/** The menu entry a page path belongs to, when the caller does not say. */
function sectionOf(locale: Locale, path: string): Section | null {
  if (path === localePath(locale)) return 'home';
  if (path.startsWith(peoplePath(locale))) return 'people';
  if (path.startsWith(partiesPath(locale))) return 'parties';
  return LEVELS.find((l) => path === levelPath(locale, l)) ?? null;
}

function breadcrumbTrail(locale: Locale, crumbs: readonly Crumb[]): SafeHtml {
  const t = getDictionary(locale).nav;
  const all = [{ href: localePath(locale), label: t.home }, ...crumbs];
  return html`<nav class="breadcrumbs" aria-label="${t.breadcrumbs}">
<ol>
${all.map((c, i) =>
  i === all.length - 1
    ? html`<li><span aria-current="page">${c.label}</span></li>\n`
    : html`<li><a href="${c.href}">${c.label}</a></li>\n`,
)}</ol>
</nav>`;
}

export function layout({
  locale,
  title,
  body,
  scripts = [],
  pathFor = localePath,
  breadcrumbs = [],
  section,
}: LayoutProps): string {
  const t = getDictionary(locale);
  const allScripts = ['theme', ...scripts];
  const current = section ?? sectionOf(locale, pathFor(locale));
  const menu: [Section, string, string][] = [
    ...LEVELS.map((l): [Section, string, string] => [l, levelPath(locale, l), t.levels[l].name]),
    ['people', peoplePath(locale), t.nav.people],
    ['parties', partiesPath(locale), t.nav.parties],
  ];
  const page = html`<!doctype html>
<html lang="${LOCALE_TAGS[locale]}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${t.site.tagline}">
<title>${title} · ${t.site.name}</title>
${THEME_BOOT}
<link rel="preload" href="/assets/fonts/source-sans-3-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/style.css">
${LOCALES.map((l) => html`<link rel="alternate" hreflang="${l}" href="${pathFor(l)}">\n`)}${allScripts.map(
    (s) => html`<script type="module" src="/assets/${s}.js"></script>\n`,
  )}</head>
<body>
<a class="skip" href="#main">${t.nav.skipToContent}</a>
<header class="site-header">
<div class="container">
<a class="brand" href="${localePath(locale)}">${t.site.name}</a>
<nav class="main-nav" aria-label="${t.nav.main}">
<ul>
${menu.map(
  ([key, href, label]) =>
    html`<li><a href="${href}"${key === current ? raw(' aria-current="page"') : ''}>${label}</a></li>\n`,
)}</ul>
</nav>
<div class="header-tools">
<ul class="languages" aria-label="${t.nav.language}">
${LOCALES.map(
  (l) =>
    html`<li><a href="${pathFor(l)}" lang="${l}" hreflang="${l}"${
      l === locale ? raw(' aria-current="page"') : ''
    }><span aria-hidden="true">${l.toUpperCase()}</span><span class="sr-only">${LOCALE_NAMES[l]}</span></a></li>\n`,
)}</ul>
<button type="button" id="theme-toggle" class="text-btn" hidden data-to-dark="${t.theme.toDark}" data-to-light="${
    t.theme.toLight
  }">${t.theme.toDark}</button>
</div>
</div>
</header>
<main id="main">
${breadcrumbs.length > 0 && html`<div class="crumb-bar">${breadcrumbTrail(locale, breadcrumbs)}</div>`}
${body}
</main>
<footer class="site-footer">
<div class="container">
<p>${t.footer.sources} <a href="${REPOSITORY}" rel="external">${t.footer.code}</a></p>
</div>
</footer>
</body>
</html>
`;
  return page.__html;
}
