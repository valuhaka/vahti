import { getDictionary, type Locale } from '../i18n/index.ts';
import { html } from './html.ts';
import { layout, levelPath, localePath, partiesPath, peoplePath } from './layout.ts';

interface Card {
  href: string;
  title: string;
  desc: string;
}

/**
 * The front page: the question and five cards, no data. The three levels on
 * the first row (Eduskunta, hyvinvointialueet, kunnat), parties and
 * representatives on the second.
 */
export function renderLanding(locale: Locale): string {
  const t = getDictionary(locale);
  const cards: Card[] = [
    { href: levelPath(locale, 'parliament'), title: t.levels.parliament.name, desc: t.levels.parliament.desc },
    { href: levelPath(locale, 'county'), title: t.levels.county.name, desc: t.levels.county.desc },
    { href: levelPath(locale, 'municipality'), title: t.levels.municipality.name, desc: t.levels.municipality.desc },
    { href: partiesPath(locale), title: t.nav.parties, desc: t.landing.partiesDesc },
    { href: peoplePath(locale), title: t.nav.people, desc: t.landing.peopleDesc },
  ];
  const body = html`<section class="page-head home-head" aria-labelledby="hero-heading">
<h1 id="hero-heading">${t.home.title}</h1>
<ul class="landing-cards">
${cards.map(
  (c) => html`<li><a class="landing-card" href="${c.href}">
<span class="landing-card-title">${c.title}</span>
<span class="landing-card-desc">${c.desc}</span>
</a></li>
`,
)}</ul>
</section>`;
  return layout({ locale, title: t.home.title, body, section: 'home', pathFor: localePath });
}
