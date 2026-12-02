import { getDictionary, type Locale } from '../i18n/index.ts';
import { html } from './html.ts';
import { layout, localePath } from './layout.ts';

/** Where a locale's 404 page goes, relative to dist/. Cloudflare serves the nearest 404.html. */
export function notFoundFile(locale: Locale): string {
  return locale === 'fi' ? '404.html' : `${locale}/404.html`;
}

/** The page served for any address that has no page. */
export function renderNotFound(locale: Locale): string {
  const t = getDictionary(locale);
  const body = html`<h1>${t.notFound.title}</h1>
<p>${t.notFound.text}</p>
<p><a href="${localePath(locale)}">${t.notFound.home}</a></p>`;
  return layout({ locale, title: t.notFound.title, body, noindex: true });
}
