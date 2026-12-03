/**
 * The sitemap and robots.txt, so search engines find every page in each
 * language and nothing else. A sitemap lists each page once per language,
 * each entry naming its other languages (hreflang), split into files of
 * SITEMAP_CHUNK entries under one index at /sitemap.xml (a sitemap file
 * holds at most 50,000). robots.txt lets every crawler in, keeps them out
 * of the build's machinery (the page shards, the search index) and points
 * to the sitemap.
 */
import { DEFAULT_LOCALE, LOCALES, type Locale } from './i18n/index.ts';
import { absolute } from './render/layout.ts';
import { SHARD_DIR } from './pages.ts';
import { SEARCH_DIR } from './search.ts';

export const SITEMAP_CHUNK = 10_000;

/** A page, by its address in each language. */
export type PagePath = (locale: Locale) => string;

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The languages a page is in: a data page has no address of its own in a language without data pages. */
function localesOf(page: PagePath): Locale[] {
  return LOCALES.filter((l) => l === DEFAULT_LOCALE || page(l) !== page(DEFAULT_LOCALE));
}

function entry(page: PagePath, locale: Locale): string {
  const links = [
    ...localesOf(page).map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${escape(absolute(page(l)))}"/>`),
    `<xhtml:link rel="alternate" hreflang="x-default" href="${escape(absolute(page(DEFAULT_LOCALE)))}"/>`,
  ];
  return `<url><loc>${escape(absolute(page(locale)))}</loc>${links.join('')}</url>`;
}

/** The sitemap files by path under dist/: sitemap.xml (the index) and sitemap-N.xml. */
export function sitemapFiles(pages: readonly PagePath[], lastmod: string): Map<string, string> {
  const entries = pages.flatMap((page) => localesOf(page).map((l) => entry(page, l)));
  const files = new Map<string, string>();
  for (let i = 0; i * SITEMAP_CHUNK < Math.max(entries.length, 1); i++) {
    const chunk = entries.slice(i * SITEMAP_CHUNK, (i + 1) * SITEMAP_CHUNK);
    files.set(
      `sitemap-${i + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${chunk.join('\n')}\n</urlset>\n`,
    );
  }
  const index = [...files.keys()].map((f) => `<sitemap><loc>${absolute(`/${f}`)}</loc><lastmod>${lastmod}</lastmod></sitemap>`);
  files.set(
    'sitemap.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${index.join('\n')}\n</sitemapindex>\n`,
  );
  return files;
}

export function robotsTxt(): string {
  return ['User-agent: *', 'Allow: /', `Disallow: /${SHARD_DIR}/`, `Disallow: /${SEARCH_DIR}/`, '', `Sitemap: ${absolute('/sitemap.xml')}`, ''].join('\n');
}
