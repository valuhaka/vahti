/**
 * The "Report an error" flag in the top right corner of a vote, meeting,
 * person or party page, and of each vote on a meeting page: a box with an
 * exclamation mark over a small label (src/report.ts). Kept apart from
 * report.ts so layout.ts can use it without importing the form.
 */
import { getDictionary, type Locale } from '../i18n/index.ts';
import { html, type SafeHtml } from './html.ts';

/** `href`: the form's address for the page or vote (reportHref). */
export function reportFlag(locale: Locale, href: string, className = 'report-flag'): SafeHtml {
  return html`<a class="${className}" href="${href}" rel="nofollow" title="${getDictionary(locale).report.link}"><span class="report-mark" aria-hidden="true">!</span><span class="report-label">${getDictionary(locale).report.link}</span></a>`;
}
