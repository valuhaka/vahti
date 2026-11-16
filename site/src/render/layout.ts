import { LOCALES, LOCALE_NAMES, LOCALE_TAGS, getDictionary, type Locale } from '../i18n/index.ts';
import { LEVEL_SEGMENT, type Level } from '../levels.ts';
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

/** Path segments other pages use; a region slug must not be one of these. */
export const RESERVED_SEGMENTS: readonly string[] = [
  'assets',
  'meetings',
  'person',
  ...LOCALES,
  ...Object.values(LEVEL_SEGMENT),
];

interface LayoutProps {
  locale: Locale;
  title: string;
  body: SafeHtml;
  /** Compiled browser modules from src/client, by file name without extension. */
  scripts?: readonly string[];
  /** This page's path in any locale, for the language switcher; defaults to the home page. */
  pathFor?: (locale: Locale) => string;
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

export function layout({ locale, title, body, scripts = [], pathFor = localePath }: LayoutProps): string {
  const t = getDictionary(locale);
  const allScripts = ['theme', ...scripts];
  const page = html`<!doctype html>
<html lang="${LOCALE_TAGS[locale]}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${t.site.tagline}">
<title>${title} · ${t.site.name}</title>
${THEME_BOOT}
<link rel="stylesheet" href="/assets/style.css">
${LOCALES.map((l) => html`<link rel="alternate" hreflang="${l}" href="${pathFor(l)}">\n`)}${allScripts.map(
    (s) => html`<script type="module" src="/assets/${s}.js"></script>\n`,
  )}</head>
<body>
<a class="skip" href="#main">${t.nav.skipToContent}</a>
<header id="main-header">
<div class="header-inner">
<ul class="languages abs-left" aria-label="${t.nav.language}">
${LOCALES.map(
  (l) =>
    html`<li><a href="${pathFor(l)}" lang="${l}" hreflang="${l}"${
      l === locale ? raw(' aria-current="page"') : ''
    }>${LOCALE_NAMES[l]}</a></li>\n`,
)}</ul>
<nav aria-label="${t.nav.main}">
<a href="${localePath(locale)}">${t.site.name}</a>
<a href="${localePath(locale)}#meetings">${t.nav.meetings}</a>
<a href="${peoplePath(locale)}">${t.nav.people}</a>
</nav>
<button type="button" id="theme-toggle" class="icon-btn abs-right" hidden data-to-dark="${
    t.theme.toDark
  }" data-to-light="${t.theme.toLight}">${t.theme.toDark}</button>
</div>
</header>
<main id="main">
${body}
</main>
<footer>
<p>${t.footer.sources}</p>
</footer>
</body>
</html>
`;
  return page.__html;
}
