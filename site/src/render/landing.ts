import { LOCALE_TAGS, getDictionary, type Locale } from '../i18n/index.ts';
import type { Party } from '../db/index.ts';
import { html, raw, type SafeHtml } from './html.ts';
import { aboutPath, absolute, layout, levelPath, localePath, partiesPath, peoplePath } from './layout.ts';
import { partyAbbreviation, partyName } from './person.ts';
import { searchBox } from './search.ts';
import type { Level } from '../levels.ts';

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
  /** The Edustajat card's picture: Eduskunta's seats as our own figure draws them (scripts/build.ts). */
  images?: { seating?: string };
  /** Party rows by slug, for names and abbreviations in the collage. */
  parties?: ReadonlyMap<string, Party>;
  /** URL of a party's logo when static/party-logos/ has one. */
  logo?: (slug: string) => string | null;
  /** Levels that have votes, for the search box's level menu. */
  levels?: readonly Level[];
}

/**
 * Eduskunta: a building with columns under a pediment. Lucide's landmark
 * (ISC licence, lucide.dev), like the other card icons drawn in the text
 * colour with the accent in link blue, so they follow night mode.
 */
const PARLIAMENT_ICON = raw(`<svg class="landing-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
<path d="M3 22h18M12 2l8 5H4Z"/>
<path d="M6 18v-7M10 18v-7M14 18v-7M18 18v-7" stroke="var(--link)"/>
</svg>`);

/** Hyvinvointialueet: a hospital with a cross. Lucide's hospital (ISC licence). */
const COUNTY_ICON = raw(`<svg class="landing-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
<path d="M18 12h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h2"/>
<path d="M18 22V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v18"/>
<path d="M14 14h-4M14 18h-4"/>
<path d="M12 6v4M14 8h-4" stroke="var(--link)"/>
</svg>`);

/**
 * Kunnat: a house beside a taller town building. Tabler Icons'
 * building-community (MIT licence, tabler.io/icons).
 */
const MUNICIPALITY_ICON = raw(`<svg class="landing-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
<path d="M8 9l5 5v7h-5v-4m0 4h-5v-7l5 -5m1 1v-6a1 1 0 0 1 1 -1h10a1 1 0 0 1 1 1v17h-8"/>
<path d="M13 7v.01M17 7v.01M17 11v.01M17 15v.01" stroke="var(--link)" stroke-width="2"/>
</svg>`);

/** Edustajat without the seating figure (no seating file): Lucide's users (ISC licence). */
const PEOPLE_ICON = raw(`<svg class="landing-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/>
<circle cx="9" cy="7" r="4"/>
<path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" stroke="var(--link)"/>
</svg>`);

/** The open data link: Lucide's download (ISC licence), small, beside its title. */
const DOWNLOAD_ICON = raw(`<svg class="landing-data-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
<path d="M7 10l5 5 5-5M12 15V3" stroke="var(--link)"/>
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
 * The front page: the search box (src/render/search.ts) on top, then five
 * cards, each its title over an image, no data. The three levels on the
 * first row (Eduskunta, hyvinvointialueet, kunnat), parties and
 * representatives on the second, and under them a full-width link to the
 * open data files on the About page. While a search is open its results take
 * the cards' place. The question stays as the page's heading for screen
 * readers and search engines, not shown. The whole sits in the middle of
 * the window's height.
 */
export function renderLanding(locale: Locale, data: LandingData = {}): string {
  const t = getDictionary(locale);
  const l = t.landing;
  const cards: Card[] = [
    { href: levelPath(locale, 'parliament'), title: t.levels.parliament.name, image: PARLIAMENT_ICON },
    { href: levelPath(locale, 'county'), title: t.levels.county.name, image: COUNTY_ICON },
    { href: levelPath(locale, 'municipality'), title: t.levels.municipality.name, image: MUNICIPALITY_ICON },
    { href: partiesPath(locale), title: t.nav.parties, image: partyCollage(locale, data) },
    {
      href: peoplePath(locale),
      title: t.nav.people,
      image: data.images?.seating
        ? html`<img class="landing-img seating" src="${data.images.seating}" alt="${l.peopleImage}">`
        : PEOPLE_ICON,
    },
  ];
  const body = html`<section class="page-head home-head" aria-labelledby="hero-heading">
<h1 id="hero-heading" class="sr-only">${t.home.title}</h1>
${searchBox(locale, data.levels ?? [])}<ul class="landing-cards" data-landing-cards>
${cards.map(
  (c) => html`<li><a class="landing-card" href="${c.href}">
<span class="landing-card-title">${c.title}</span>
<span class="landing-card-image">${c.image}</span>
</a></li>
`,
)}<li class="landing-wide"><a class="landing-card landing-data" href="${aboutPath(locale)}#open-data">
${DOWNLOAD_ICON}<span class="landing-card-title">${l.getData}</span>
</a></li>
</ul>
</section>`;
  return layout({
    locale,
    title: t.home.title,
    body,
    section: 'home',
    pathFor: localePath,
    scripts: ['search'],
    description: t.seo.website,
    structuredData: [
      {
        '@type': 'WebSite',
        name: t.site.name,
        url: absolute(localePath(locale)),
        inLanguage: LOCALE_TAGS[locale],
        description: t.seo.website,
        // The front page's search box starts from ?q= (src/client/search.ts).
        potentialAction: {
          '@type': 'SearchAction',
          target: { '@type': 'EntryPoint', urlTemplate: `${absolute(localePath(locale))}?q={search_term_string}` },
          'query-input': 'required name=search_term_string',
        },
      },
    ],
  });
}
