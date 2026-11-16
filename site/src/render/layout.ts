import { LOCALES, LOCALE_NAMES, LOCALE_TAGS, getDictionary, type Locale } from '../i18n/index.ts';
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

interface LayoutProps {
  locale: Locale;
  title: string;
  body: SafeHtml;
  /** Compiled browser modules from src/client, by file name without extension. */
  scripts?: readonly string[];
  /** This page's path in any locale, for the language switcher; defaults to the home page. */
  pathFor?: (locale: Locale) => string;
}

export function layout({ locale, title, body, scripts = [], pathFor = localePath }: LayoutProps): string {
  const t = getDictionary(locale);
  const page = html`<!doctype html>
<html lang="${LOCALE_TAGS[locale]}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="${t.site.tagline}">
<title>${title} · ${t.site.name}</title>
<link rel="stylesheet" href="/assets/style.css">
${LOCALES.map((l) => html`<link rel="alternate" hreflang="${l}" href="${pathFor(l)}">\n`)}${scripts.map(
    (s) => html`<script type="module" src="/assets/${s}.js"></script>\n`,
  )}</head>
<body>
<a class="skip" href="#main">${t.nav.skipToContent}</a>
<header>
<a class="brand" href="${localePath(locale)}">${t.site.name}</a>
<nav aria-label="${t.nav.language}">
<ul class="languages">
${LOCALES.map(
  (l) =>
    html`<li><a href="${pathFor(l)}" lang="${l}" hreflang="${l}"${
      l === locale ? raw(' aria-current="page"') : ''
    }>${LOCALE_NAMES[l]}</a></li>\n`,
)}</ul>
</nav>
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
