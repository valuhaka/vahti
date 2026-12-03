/**
 * The search box on the front page (src/render/search.ts): runs the query,
 * narrowed by level, against the Pagefind index the build writes
 * (src/search.ts), and draws the results as rows of a vote table in place of the
 * front page's cards. Clearing the box brings the cards back.
 *
 * The box starts from the URL (?q=, ?level=) and keeps it in step, so a
 * search can be linked; the example links under it search in place.
 * Pagefind's own script is loaded from /pagefind/ when the page opens; it
 * then fetches only the index chunks it needs for the words typed, and one
 * fragment per result shown.
 */

interface Strings {
  locale: string;
  tag: string;
  prefix: string;
  bundle: string;
  yes: string;
  no: string;
  review: string;
  none: string;
  unavailable: string;
}

/** The part of Pagefind's browser API this page uses (https://pagefind.app/docs/api/). */
interface PagefindResultData {
  url: string;
  meta: Record<string, string | undefined>;
}
interface PagefindResult {
  id: string;
  data(): Promise<PagefindResultData>;
}
interface PagefindSearch {
  results: PagefindResult[];
}
interface Pagefind {
  init(): Promise<void>;
  search(query: string, options?: { filters?: Record<string, string> }): Promise<PagefindSearch | null>;
}

/** Results drawn at a time; "Show more" draws the next ones. */
const PAGE = 20;
/** Wait after the last keystroke before searching. */
const DEBOUNCE_MS = 200;

const box = document.querySelector<HTMLElement>('[data-search-box]');
const form = box?.querySelector<HTMLFormElement>('form[data-search]');
const resultsBox = box?.querySelector<HTMLElement>('[data-search-results-box]');
const status = box?.querySelector<HTMLElement>('[data-search-status]');
const list = box?.querySelector<HTMLTableSectionElement>('[data-search-results]');
const more = box?.querySelector<HTMLButtonElement>('[data-search-more]');
const cards = document.querySelector<HTMLElement>('[data-landing-cards]');
const stringsEl = document.getElementById('search-strings');

if (box && form && resultsBox && status && list && more && stringsEl) {
  const s = JSON.parse(stringsEl.textContent ?? '{}') as Strings;
  const dates = new Intl.DateTimeFormat(s.tag, { dateStyle: 'medium', timeZone: 'UTC' });
  const numbers = new Intl.NumberFormat(s.tag);
  const input = form.elements.namedItem('q') as HTMLInputElement;
  const level = form.elements.namedItem('level') as HTMLSelectElement | null;
  box.hidden = false;

  // Start from the URL.
  const params = new URLSearchParams(location.search);
  input.value = params.get('q') ?? '';
  if (level) level.value = params.get('level') ?? '';

  let pagefind: Pagefind | null = null;
  let loading: Promise<Pagefind | null> | null = null;
  const load = () =>
    (loading ??= import(`${s.bundle}pagefind.js`)
      .then(async (module: Pagefind) => {
        await module.init();
        pagefind = module;
        return module;
      })
      .catch(() => null));

  let results: PagefindResult[] = [];
  let shown = 0;
  /** Bumped on every search, so a slow answer to an older query is dropped. */
  let generation = 0;

  /** "/kokoukset/12/#v34" in the reader's language: "/sv/kokoukset/12/#v34". */
  const localUrl = (url: string) => `${s.prefix}${url.replace(/^\//, '')}`;

  /** One result as a row of the vote table: the item, yes and no (the winning side in bold), date, place. */
  const row = (data: PagefindResultData): HTMLTableRowElement => {
    const m = data.meta;
    const tr = document.createElement('tr');
    const cell = (className: string, label?: string) => {
      const td = document.createElement('td');
      td.className = className;
      if (label) td.dataset.label = label;
      tr.append(td);
      return td;
    };

    const name = cell('vote-name');
    const a = document.createElement('a');
    a.href = localUrl(data.url);
    a.textContent = m.title ?? data.url;
    name.append(a);
    if (m.review) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = s.review;
      name.append(' ', badge);
    }
    if (m.detail) {
      const detail = document.createElement('span');
      detail.className = 'vote-org';
      detail.textContent = m.detail;
      name.append(detail);
    }

    for (const choice of ['yes', 'no'] as const) {
      const td = cell('num count', s[choice]);
      const text = m[choice] === undefined ? '' : numbers.format(Number(m[choice]));
      if (m.outcome === choice) {
        const strong = document.createElement('strong');
        strong.textContent = text;
        td.append(strong);
      } else td.textContent = text;
    }

    const when = cell('nowrap meta');
    if (m.date) {
      const time = document.createElement('time');
      time.dateTime = m.date;
      time.textContent = dates.format(new Date(`${m.date}T00:00:00Z`));
      when.append(time);
    }
    cell('meta').textContent = m[`place_${s.locale}`] ?? m.place_fi ?? '';
    return tr;
  };

  /** Draws the next page of results; `fresh` replaces what is shown, once the new rows are ready. */
  const showMore = async (mine: number, fresh = false) => {
    const next = results.slice(shown, shown + PAGE);
    shown += next.length;
    more.hidden = true;
    const found = await Promise.all(next.map((r) => r.data()));
    if (mine !== generation) return;
    if (fresh) list.replaceChildren();
    list.append(...found.map(row));
    more.hidden = shown >= results.length;
  };

  /** Search open: the results in the cards' place. Closed: the cards. */
  const open = (yes: boolean) => {
    resultsBox.hidden = !yes;
    if (cards) cards.hidden = yes;
  };

  const run = async () => {
    const mine = ++generation;
    const query = input.value.trim();
    const filters: Record<string, string> = level?.value ? { level: level.value } : {};

    // Keep the URL in step.
    const next = new URLSearchParams();
    if (query) next.set('q', query);
    if (level?.value) next.set('level', level.value);
    const qs = next.toString();
    history.replaceState(null, '', qs ? `?${qs}` : location.pathname);

    results = [];
    shown = 0;
    more.hidden = true;
    if (!query) {
      list.replaceChildren();
      status.textContent = '';
      open(false);
      return;
    }
    const engine = pagefind ?? (await load());
    if (mine !== generation) return;
    if (!engine) {
      list.replaceChildren();
      status.textContent = s.unavailable;
      open(true);
      return;
    }
    const found = await engine.search(query, { filters });
    if (mine !== generation || !found) return;
    results = found.results;
    status.textContent = results.length === 0 ? s.none : '';
    open(true);
    // The old results stay until the new ones are drawn, so the list does not flicker while typing.
    await showMore(mine, true);
  };

  let timer: number | undefined;
  input.addEventListener('input', () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void run(), DEBOUNCE_MS);
  });
  // Load the index when the reader shows interest, not on every visit to the front page.
  input.addEventListener('focus', () => void load(), { once: true });
  level?.addEventListener('change', () => void run());
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    window.clearTimeout(timer);
    void run();
  });
  box.querySelectorAll<HTMLAnchorElement>('[data-search-example]').forEach((a) => {
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      input.value = a.dataset.searchExample ?? '';
      void run();
    });
  });
  more.addEventListener('click', () => void showMore(generation));
  if (input.value.trim()) void run();
}

export {};
