/**
 * The "Report an error" form and its answers (src/report.ts). Rendered by
 * the Worker: the form is filled in from ?sivu=<page>, so it works without
 * JavaScript. Every page here is noindex.
 */
import { getDictionary, type Locale } from '../i18n/index.ts';
import { LIMITS, PAGE_PARAM, reportFormPath, reportHref, reportSubjectOf, type ReportProblem } from '../report.ts';
import { html, type SafeHtml } from './html.ts';
import { layout } from './layout.ts';

/** What else the form page can say: a problem with what was sent, or that it could not be stored. */
export type ReportNotice = ReportProblem | 'limited' | 'failed';

export interface ReportFormState {
  page: string;
  message?: string;
  email?: string;
  notice?: ReportNotice;
  /** When the form is shown, ms since the epoch; sent back with it. */
  now?: number;
}

/**
 * The small link under a vote, a meeting, a person or a party. `page` is the
 * path of the page, with #v<id> for a vote on a meeting page.
 */
export function reportLink(locale: Locale, page: string, className = 'report-link'): SafeHtml {
  return html`<a class="${className}" href="${reportHref(locale, page)}" rel="nofollow">${getDictionary(locale).report.link}</a>`;
}

function page(locale: Locale, title: string, body: SafeHtml, pageParam: string): string {
  return layout({
    locale,
    title,
    body,
    noindex: true,
    pathFor: (l) => (pageParam ? reportHref(l, pageParam) : reportFormPath(l)),
  });
}

export function renderReportForm(locale: Locale, state: ReportFormState): string {
  const t = getDictionary(locale).report;
  const subject = reportSubjectOf(state.page);
  if (!subject) {
    const body = html`<h1>${t.title}</h1>
<p>${t.notices.page}</p>
<p>${getDictionary(locale).about.contact}</p>`;
    return page(locale, t.title, body, '');
  }
  const notice = state.notice && t.notices[state.notice];
  const failed = state.notice === 'failed' || state.notice === 'limited';
  const body = html`<section class="report-form-page">
<h1>${t.title}</h1>
<p>${t.intro}</p>
<p class="report-subject">${t.kinds[subject.kind]}: <a href="${subject.page}">${subject.page}</a></p>
${notice && html`<p class="report-notice" role="alert">${notice}${failed && html` ${getDictionary(locale).about.contact}`}</p>`}
<form class="report-form" method="post" action="${reportFormPath(locale)}">
<input type="hidden" name="${PAGE_PARAM}" value="${subject.page}">
<input type="hidden" name="t" value="${String(state.now ?? Date.now())}">
<label for="report-message">${t.message}</label>
<p class="muted" id="report-message-hint">${t.messageHint}</p>
<textarea id="report-message" name="viesti" rows="6" required minlength="3" maxlength="${String(LIMITS.message)}" aria-describedby="report-message-hint">${state.message ?? ''}</textarea>
<label for="report-email">${t.email}</label>
<p class="muted" id="report-email-hint">${t.emailHint}</p>
<input type="email" id="report-email" name="sahkoposti" autocomplete="email" maxlength="${String(LIMITS.email)}" aria-describedby="report-email-hint" value="${state.email ?? ''}">
<div class="report-trap" aria-hidden="true"><label for="report-website">${t.trap}</label><input type="text" id="report-website" name="website" tabindex="-1" autocomplete="off"></div>
<p class="muted">${t.privacy}</p>
<p><button type="submit" class="button">${t.send}</button></p>
</form>
</section>`;
  return page(locale, t.title, body, subject.page);
}

export function renderReportThanks(locale: Locale, pagePath: string): string {
  const t = getDictionary(locale).report;
  const body = html`<section class="report-form-page">
<h1>${t.thanksTitle}</h1>
<p>${t.thanks}</p>
<p><a href="${pagePath}">${t.back}</a></p>
</section>`;
  return page(locale, t.thanksTitle, body, '');
}
