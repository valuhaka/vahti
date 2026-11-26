/**
 * The search page (src/render/search.ts): runs the query and the filters
 * against the Pagefind index the build writes (src/search.ts) and draws the
 * results as vote cards, like the vote lists elsewhere on the site.
 *
 * The form starts from the URL and keeps it in step, so a search can be
 * linked. Pagefind's own script is loaded from /pagefind/ when the page
 * opens; it then fetches only the index chunks it needs for the words
 * typed, and one fragment per result shown.
 */

interface Strings {
  locale: string;
  tag: string;
  prefix: string;
  bundle: string;
  yes: string;
  no: string;
  review: string;
  prompt: string;
  searching: string;
  count: string;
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
  search(
    query: string | null,
    options?: { filters?: Record<string, string>; sort?: Record<string, 'asc' | 'desc'> },
  ): Promise<PagefindSearch | null>;
}

/** Results drawn at a time; "Show more" draws the next ones. */
const PAGE = 20;
/** Wait after the last keystroke before searching. */
const DEBOUNCE_MS = 200;
const FILTERS = ['level', 'region', 'year', 'outcome'] as const;
const SORTS: Record<string, Record<string, 'asc' | 'desc'> | undefined> = {
  relevance: undefined,
  newest: { date: 'desc' },
  oldest: { date: 'asc' },
  interest: { interest: 'desc' },
};

const form = document.querySelector<HTMLFormElement>('form[data-search]');
const status = document.querySelector<HTMLElement>('[data-search-status]');
const list = document.querySelector<HTMLUListElement>('[data-search-results]');
const more = document.querySelector<HTMLButtonElement>('[data-search-more]');
const stringsEl = document.getElementById('search-strings');

if (form && status && list && more && stringsEl) {
  const s = JSON.parse(stringsEl.textContent ?? '{}') as Strings;
  const dates = new Intl.DateTimeFormat(s.tag, { dateStyle: 'medium', timeZone: 'UTC' });
  const numbers = new Intl.NumberFormat(s.tag);
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;

  // Start from the URL.
  const params = new URLSearchParams(location.search);
  for (const name of ['q', 'sort', ...FILTERS]) {
    const f = field(name);
    const value = params.get(name);
    if (f && value !== null) f.value = value;
  }

  let pagefind: Pagefind | null = null;
  const loading: Promise<Pagefind | null> = import(`${s.bundle}pagefind.js`)
    .then(async (module: Pagefind) => {
      await module.init();
      pagefind = module;
      return module;
    })
    .catch(() => null);

  let results: PagefindResult[] = [];
  let shown = 0;
  /** Bumped on every search, so a slow answer to an older query is dropped. */
  let generation = 0;

  const say = (text: string) => {
    status.textContent = text;
  };

  /** "/meetings/12/#v34" in the reader's language: "/sv/meetings/12/#v34". */
  const localUrl = (url: string) => `${s.prefix}${url.replace(/^\//, '')}`;

  const card = (data: PagefindResultData): HTMLLIElement => {
    const m = data.meta;
    const li = document.createElement('li');
    li.className = 'vote-card';

    const h3 = document.createElement('h3');
    const a = document.createElement('a');
    a.href = localUrl(data.url);
    a.textContent = m.title ?? data.url;
    h3.append(a);
    if (m.review) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = s.review;
      h3.append(' ', badge);
    }
    li.append(h3);

    const line = document.createElement('p');
    line.className = 'card-meta';
    if (m.date) {
      const time = document.createElement('time');
      time.dateTime = m.date;
      time.textContent = dates.format(new Date(`${m.date}T00:00:00Z`));
      line.append(time, ' · ');
    }
    const place = m[`place_${s.locale}`] ?? m.place_fi;
    if (place) line.append(place, ' · ');
    const tally = document.createElement('span');
    tally.className = 'tally';
    const side = (choice: 'yes' | 'no') => {
      const n = m[choice];
      const text = `${s[choice]} ${n === undefined ? '–' : numbers.format(Number(n))}`;
      if (m.outcome !== choice) return document.createTextNode(text);
      const strong = document.createElement('strong');
      strong.textContent = text;
      return strong;
    };
    tally.append(side('yes'), ' – ', side('no'));
    line.append(tally);
    li.append(line);

    if (m.detail) {
      const detail = document.createElement('p');
      detail.className = 'card-meta';
      detail.textContent = m.detail;
      li.append(detail);
    }
    return li;
  };

  const showMore = async (mine: number) => {
    const next = results.slice(shown, shown + PAGE);
    shown += next.length;
    more.hidden = true;
    const cards = await Promise.all(next.map((r) => r.data()));
    if (mine !== generation) return;
    list.append(...cards.map(card));
    more.hidden = shown >= results.length;
  };

  const run = async () => {
    const mine = ++generation;
    const data = new FormData(form);
    const query = String(data.get('q') ?? '').trim();
    const filters: Record<string, string> = {};
    for (const name of FILTERS) {
      const value = String(data.get(name) ?? '');
      if (value) filters[name] = value;
    }
    let sort = String(data.get('sort') ?? 'relevance');
    if (!(sort in SORTS)) sort = 'relevance';

    // Keep the URL in step, without the defaults.
    const next = new URLSearchParams();
    if (query) next.set('q', query);
    for (const [name, value] of Object.entries(filters)) next.set(name, value);
    if (sort !== 'relevance') next.set('sort', sort);
    const qs = next.toString();
    history.replaceState(null, '', qs ? `?${qs}` : location.pathname);

    results = [];
    shown = 0;
    list.replaceChildren();
    more.hidden = true;
    if (!query && Object.keys(filters).length === 0) {
      say(s.prompt);
      return;
    }
    say(s.searching);
    const engine = pagefind ?? (await loading);
    if (mine !== generation) return;
    if (!engine) {
      say(s.unavailable);
      return;
    }
    // With no words there is no relevance: list the filtered votes newest first.
    const order = SORTS[sort] ?? (query ? undefined : SORTS.newest);
    const found = await engine.search(query || null, { filters, sort: order });
    if (mine !== generation || !found) return;
    results = found.results;
    say(results.length === 0 ? s.none : s.count.replace('{n}', numbers.format(results.length)));
    await showMore(mine);
  };

  // A region belongs to one level: picking a region sets the level menu to
  // it, and picking another level clears a region outside it.
  const level = field('level') as HTMLSelectElement | null;
  const region = field('region') as HTMLSelectElement | null;
  const sync = (target: EventTarget | null) => {
    const regionLevel = region?.selectedOptions[0]?.dataset.level;
    if (!level || !region) return;
    if (target === region && regionLevel) level.value = regionLevel;
    if (target === level && level.value && regionLevel && regionLevel !== level.value) region.value = '';
  };

  let timer: number | undefined;
  form.addEventListener('input', (e) => {
    window.clearTimeout(timer);
    // Menus answer at once; typing waits for a pause.
    if ((e.target as HTMLElement).tagName === 'SELECT') {
      sync(e.target);
      void run();
    }
    else timer = window.setTimeout(() => void run(), DEBOUNCE_MS);
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    window.clearTimeout(timer);
    void run();
  });
  more.addEventListener('click', () => void showMore(generation));
  void run();
}

export {};
