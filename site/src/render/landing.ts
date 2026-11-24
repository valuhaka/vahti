import { getDictionary, type Locale } from '../i18n/index.ts';
import type { Party } from '../db/index.ts';
import { html, raw, type SafeHtml } from './html.ts';
import { layout, levelPath, localePath, partiesPath, peoplePath } from './layout.ts';
import { partyAbbreviation, partyName } from './person.ts';

/**
 * Images from Wikimedia Commons. The build uses a local copy in
 * static/lander/ when there is one (`make site images` downloads them), so
 * visitors' browsers need not ask Wikimedia; until then the page links to
 * Commons directly.
 */
export const COMMONS_IMAGES = {
  /** Eduskunta's emblem. Public domain (Finnish state emblem). */
  parliament: {
    file: 'eduskunta-logo.svg',
    url: 'https://upload.wikimedia.org/wikipedia/commons/3/3c/Logo_of_the_Parliament_of_Finland.svg',
  },
  /** Eduskunta's seating plan after the 2023 election. */
  seating: {
    file: 'eduskunta-istumajarjestys-2023.svg',
    url: 'https://upload.wikimedia.org/wikipedia/commons/2/22/Eduskunta_istumaj%C3%A4rjestys_2023.svg',
  },
} as const;

/**
 * Parties in Eduskunta, in their seating order from left to right as seen
 * from the speaker's chair (the 2023 seating plan). Slugs are
 * pipeline/config/parties.yaml's.
 */
export const SEATING_ORDER = ['vas', 'sd', 'vihr', 'kesk', 'r', 'kd', 'kok', 'ps', 'liik'] as const;

/** Each party's own colour, for the tile shown when the site has no logo file for it. */
const PARTY_COLOURS: Record<string, string> = {
  vas: '#f00a64',
  sd: '#e11931',
  vihr: '#61bf1a',
  kesk: '#01954b',
  r: '#ffdd93',
  kd: '#2b67c9',
  kok: '#006288',
  ps: '#ffde55',
  liik: '#b71f7f',
};
const LIGHT_COLOURS = new Set(['r', 'ps', 'vihr']);

/**
 * What the front page needs beyond the dictionary: image URLs and party rows.
 * All optional, so the page renders on its own (tests, no database).
 */
export interface LandingData {
  /** URL of each Commons image: the local copy, or Commons itself. */
  images?: Partial<Record<keyof typeof COMMONS_IMAGES, string>>;
  /** Party rows by slug, for names and abbreviations in the collage. */
  parties?: ReadonlyMap<string, Party>;
  /** URL of a party's logo when static/party-logos/ has one. */
  logo?: (slug: string) => string | null;
}

/**
 * Hyvinvointialueet: a heart with a pulse line, the common health and care
 * motif. Lucide's heart-pulse (ISC licence, lucide.dev). Drawn in the text
 * colour, so it follows night mode.
 */
const COUNTY_ICON = raw(`<svg class="landing-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>
<path d="M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27" stroke="var(--link)"/>
</svg>`);

/**
 * Kunnat: a house beside a taller town building. Tabler Icons'
 * building-community (MIT licence, tabler.io/icons).
 */
const MUNICIPALITY_ICON = raw(`<svg class="landing-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
<path d="M8 9l5 5v7h-5v-4m0 4h-5v-7l5 -5m1 1v-6a1 1 0 0 1 1 -1h10a1 1 0 0 1 1 1v17h-8"/>
<path d="M13 7v.01M17 7v.01M17 11v.01M17 15v.01" stroke="var(--link)" stroke-width="2"/>
</svg>`);

/** The parties in Eduskunta side by side in seating order: logos where the site has them, else coloured tiles. */
function partyCollage(locale: Locale, data: LandingData): SafeHtml {
  return html`<span class="party-collage" aria-hidden="true">${SEATING_ORDER.map((slug) => {
    const party = data.parties?.get(slug);
    const logo = data.logo?.(slug) ?? null;
    const abbr = party ? partyAbbreviation(party, locale) : slug.toUpperCase();
    if (logo) return html`<img src="${logo}" alt="" title="${party ? partyName(party, locale) : abbr}">`;
    const colour = PARTY_COLOURS[slug] ?? 'var(--muted)';
    return html`<span class="party-tile${LIGHT_COLOURS.has(slug) ? ' light' : ''}" style="background:${colour}">${abbr}</span>`;
  })}</span>`;
}

interface Card {
  href: string;
  title: string;
  image: SafeHtml;
}

/**
 * The front page: the question and five cards, each its title over an
 * image, no data. The three levels on the first row (Eduskunta,
 * hyvinvointialueet, kunnat), parties and representatives on the second.
 * The cards sit in the middle of the window's height.
 */
export function renderLanding(locale: Locale, data: LandingData = {}): string {
  const t = getDictionary(locale);
  const l = t.landing;
  const image = (key: keyof typeof COMMONS_IMAGES) => data.images?.[key] ?? COMMONS_IMAGES[key].url;
  const cards: Card[] = [
    {
      href: levelPath(locale, 'parliament'),
      title: t.levels.parliament.name,
      image: html`<img class="landing-img emblem" src="${image('parliament')}" alt="${l.parliamentImage}" loading="eager">`,
    },
    { href: levelPath(locale, 'county'), title: t.levels.county.name, image: COUNTY_ICON },
    { href: levelPath(locale, 'municipality'), title: t.levels.municipality.name, image: MUNICIPALITY_ICON },
    { href: partiesPath(locale), title: t.nav.parties, image: partyCollage(locale, data) },
    {
      href: peoplePath(locale),
      title: t.nav.people,
      image: html`<img class="landing-img seating" src="${image('seating')}" alt="${l.peopleImage}">`,
    },
  ];
  const body = html`<section class="page-head home-head" aria-labelledby="hero-heading">
<h1 id="hero-heading">${t.home.title}</h1>
<ul class="landing-cards">
${cards.map(
  (c) => html`<li><a class="landing-card" href="${c.href}">
<span class="landing-card-title">${c.title}</span>
<span class="landing-card-image">${c.image}</span>
</a></li>
`,
)}</ul>
</section>`;
  return layout({ locale, title: t.home.title, body, section: 'home', pathFor: localePath });
}
