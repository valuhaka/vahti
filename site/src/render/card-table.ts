/**
 * A long table shown by its top, fading out, with a button under it that
 * opens the whole table in a card over the page (src/client/peek.ts). The
 * card pages through the rows (|< < > >| and 50 / 100 / 500 / 1000 per
 * page) and closes on a click outside it, Escape or its close button.
 * Without JavaScript the whole table shows in the page.
 *
 * `title` heads the card (the section's heading). `rest` is the URL of an
 * HTML file holding the rows the page leaves out, fetched when the card
 * first opens; `total` is the number of rows with them.
 */
import { getDictionary, type Locale } from '../i18n/index.ts';
import { html, type SafeHtml } from './html.ts';

export function peek(
  content: SafeHtml,
  locale: Locale,
  { title, rest, total }: { title: string; rest?: string; total?: number },
): SafeHtml {
  const t = getDictionary(locale).votes;
  return html`<div class="peek" data-peek data-title="${title}" data-more="${t.showAll}" data-close="${t.close}" data-first="${
    t.pagerFirst
  }" data-prev="${t.pagerPrev}" data-next="${t.pagerNext}" data-last="${t.pagerLast}" data-range="${t.pagerRange}" data-size="${
    t.pagerSize
  }" data-loading="${t.loading}" data-failed="${t.loadFailed}"${rest ? html` data-rest="${rest}" data-total="${total ?? ''}"` : ''}>
${content}
</div>`;
}
