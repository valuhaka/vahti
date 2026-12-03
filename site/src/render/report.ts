/**
 * The "Report an error" form and its answers (src/report.ts). Rendered by
 * the Worker: the form is filled in from ?sivu=<page>, so it works without
 * JavaScript. Every page here is noindex.
 */
import { getDictionary, type Locale } from '../i18n/index.ts';
import { LIMITS, PAGE_PARAM, reportFormPath, reportHref, reportSubjectOf, type ReportProblem } from '../report.ts';
import { html, type SafeHtml } from './html.ts';
import { layout } from './layout.ts';
import { SITE_HOST } from '../origin.ts';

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
  // An address that is no page of the site (or none, from the footer) gets the general form.
  const subject = (state.page && reportSubjectOf(state.page)) || null;
  const notice = state.notice && t.notices[state.notice];
  const failed = state.notice === 'failed' || state.notice === 'limited';
  const where = `${SITE_HOST}${subject?.page ?? '/…'}`;
  const body = html`<section class="report-form-page">
<h1>${t.title}</h1>
${notice && html`<p class="report-notice" role="alert">${notice}${failed && html` ${getDictionary(locale).about.contact}`}</p>`}
<form class="report-form" method="post" action="${reportFormPath(locale)}">
<input type="hidden" name="${PAGE_PARAM}" value="${subject?.page ?? ''}">
<input type="hidden" name="t" value="${String(state.now ?? Date.now())}">
<label for="report-message">${t.message} <span class="required" aria-hidden="true">*</span></label>
<textarea id="report-message" name="viesti" rows="7" required minlength="3" maxlength="${String(LIMITS.message)}" placeholder="${t.example.replace('{page}', where)}">${state.message ?? ''}</textarea>
<label for="report-email">${t.email}</label>
<input type="email" id="report-email" name="sahkoposti" autocomplete="email" maxlength="${String(LIMITS.email)}" value="${state.email ?? ''}">
<div class="report-trap" aria-hidden="true"><label for="report-website">${t.trap}</label><input type="text" id="report-website" name="website" tabindex="-1" autocomplete="off"></div>
<p><button type="submit" class="button">${t.send}</button></p>
</form>
</section>`;
  return page(locale, t.title, body, subject?.page ?? '');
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
