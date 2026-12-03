/**
 * The banner on a Finnish data page for a visitor who came from a language
 * that has no data pages yet (DATA_LOCALES in src/i18n/locales.ts). The
 * layout writes one hidden banner per such language; this shows the one for
 * the language the visitor was reading: from ?lang= (an old /sv/ or /en/
 * address redirected here) or remembered from a Swedish or English page in
 * this tab. A Finnish page that is not a data page means they chose Finnish.
 */

const KEY = 'vahti-lang';
const notes = document.querySelectorAll<HTMLElement>('[data-lang-note]');
const pageLang = document.documentElement.lang.slice(0, 2);

function remembered(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function remember(lang: string | null): void {
  try {
    if (lang) sessionStorage.setItem(KEY, lang);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage blocked: the banner shows only with ?lang= */
  }
}

const url = new URL(location.href);
const asked = url.searchParams.get('lang');
if (asked !== null) {
  url.searchParams.delete('lang');
  history.replaceState(history.state, '', url);
}

if (pageLang !== 'fi') remember(pageLang);
else if (notes.length === 0) remember(null);
else {
  const lang = asked ?? remembered();
  if (asked) remember(asked);
  for (const note of notes) if (note.dataset.langNote === lang) note.hidden = false;
}
export {};
