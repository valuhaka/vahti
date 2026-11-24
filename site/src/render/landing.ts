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
 * Hyvinvointialueet: a heart with a cross (health and social care) over a
 * shield (rescue services). Drawn in the text colour, so it follows night mode.
 */
const COUNTY_ICON = raw(`<svg class="landing-icon" viewBox="0 0 120 96" aria-hidden="true" focusable="false">
<g fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round">
<path d="M60 84 C30 64 18 50 18 34 C18 22 27 13 38 13 C48 13 55 19 60 27 C65 19 72 13 82 13 C93 13 102 22 102 34 C102 50 90 64 60 84 Z"/>
<path d="M54 32 h12 v10 h10 v12 h-10 v10 h-12 v-10 h-10 v-12 h10 Z" stroke="var(--link)"/>
</g>
</svg>`);

/** Kunnat: a small town: houses, a church with a spire, a tree, on one ground line. */
const MUNICIPALITY_ICON = raw(`<svg class="landing-icon" viewBox="0 0 120 96" aria-hidden="true" focusable="false">
<g fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round">
<path d="M8 82 H112"/>
<path d="M14 82 V56 L28 44 L42 56 V82"/>
<path d="M24 82 V70 H32 V82"/>
<path d="M48 82 V44 L60 34 L72 44 V82" stroke="var(--link)"/>
<path d="M60 34 V14 M54 20 H66" stroke="var(--link)"/>
<path d="M56 82 V68 a4 4 0 0 1 8 0 V82" stroke="var(--link)"/>
<path d="M78 82 V60 L90 50 L102 60 V82"/>
<path d="M86 66 H94 V74 H86 Z"/>
<path d="M108 82 V70"/>
<circle cx="108" cy="62" r="8"/>
</g>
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
