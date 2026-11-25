/**
 * The seat figures at the top of the Parties page (data and layout in
 * src/seat-figures.ts): Eduskunta's plenary hall coloured by party, and a
 * map of the wellbeing services counties with each council as a block of
 * squares, one per councillor, over its county. Both are inline SVG, so
 * they need no script; every seat and square has a tooltip and links to
 * the person's page, every block to the county's page.
 */
import type { Party } from '../db/index.ts';
import { formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import {
  BLOCK,
  hallLayout,
  partyColour,
  partyTally,
  placeBlocks,
  type CountyMapFile,
  type FigureSeat,
} from '../seat-figures.ts';
import { html, type SafeHtml } from './html.ts';
import { partyPath, personPath, regionPath } from './layout.ts';
import { partyAbbreviation, partyName } from './person.ts';

const fix = (n: number) => Math.round(n * 10) / 10;

function partyLabel(party: Party | null, locale: Locale): string {
  return party ? partyAbbreviation(party, locale) : getDictionary(locale).seats.noParty;
}

/** Colour key: each party's swatch, name and number of seats. */
export function seatLegend(seats: readonly FigureSeat[], locale: Locale): SafeHtml {
  return html`<ul class="seat-legend">
${partyTally(seats).map(
  ({ party, seats: n }) => html`<li><span class="swatch" style="background:${partyColour(party)}"></span>${
    party ? html`<a href="${partyPath(locale, party.slug)}" title="${partyName(party, locale)}">${partyLabel(party, locale)}</a>` : partyLabel(party, locale)
  } <span class="muted">${formatNumber(n, locale)}</span></li>\n`,
)}</ul>`;
}

/** A seat's tooltip: 'Petteri Orpo (KOK), paikka 112'. */
function seatTitle(s: FigureSeat, locale: Locale): string {
  const t = getDictionary(locale);
  const who = s.seat === 0 ? `${t.person.roles.speaker}: ${s.name}` : s.name;
  return `${who} (${partyLabel(s.party, locale)})${s.seat ? `, ${t.seats.seat} ${s.seat}` : ''}`;
}

const linked = (s: FigureSeat, locale: Locale, inner: SafeHtml): SafeHtml =>
  s.slug ? html`<a href="${personPath(locale, s.slug)}">${inner}</a>` : inner;

/** Eduskunta's plenary hall, one circle per seat in seat-number order. */
export function parliamentFigure(seats: readonly FigureSeat[], locale: Locale): SafeHtml {
  const t = getDictionary(locale).seats;
  const width = 600;
  const { seats: places, height, r } = hallLayout(width);
  const bySeat = new Map(seats.map((s) => [s.seat, s]));
  const circles = places.map((p) => {
    const s = bySeat.get(p.seat);
    if (!s) return html`<circle class="seat empty" cx="${fix(p.x)}" cy="${fix(p.y)}" r="${fix(r)}"></circle>`;
    const circle = html`<circle class="seat" cx="${fix(p.x)}" cy="${fix(p.y)}" r="${fix(p.seat === 0 ? r * 1.15 : r)}" fill="${partyColour(s.party)}"><title>${seatTitle(s, locale)}</title></circle>`;
    return linked(s, locale, circle);
  });
  return html`<figure class="seat-figure hall">
<svg viewBox="0 0 ${width} ${Math.ceil(height)}" role="img" aria-labelledby="hall-title">
<title id="hall-title">${t.parliamentTitle}</title>
${circles}
</svg>
</figure>`;
}

/**
 * Finland's wellbeing services counties, each council's councillors as a
 * block of squares over its county. `councils` is keyed by organisation
 * slug; counties with no councillors yet are drawn grey and get no block.
 */
export function countyFigure(map: CountyMapFile, councils: ReadonlyMap<string, readonly FigureSeat[]>, locale: Locale): SafeHtml {
  const t = getDictionary(locale).seats;
  const withSeats = map.regions.filter((r) => r.slug && (councils.get(r.slug)?.length ?? 0) > 0);
  const placed = placeBlocks(
    withSeats.map((r) => ({ slug: r.slug!, n: councils.get(r.slug!)!.length, anchor: r.anchor })),
    map.width,
    map.height,
  );
  const shapes = map.regions.map((r) => {
    const has = r.slug !== null && withSeats.includes(r);
    const name = localisedName({ name_fi: r.name_fi, name_sv: r.name_sv }, locale);
    return html`<path class="${has ? 'county' : r.slug ? 'county no-data' : 'county outside'}" d="${r.path}"><title>${name}</title></path>`;
  });
  const blocks = placed.map((b) => {
    const region = withSeats.find((r) => r.slug === b.slug)!;
    const seats = councils.get(b.slug)!;
    const name = localisedName({ name_fi: region.name_fi, name_sv: region.name_sv }, locale);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const moved = Math.hypot(cx - b.anchor[0], cy - b.anchor[1]) > Math.min(b.w, b.h) / 2;
    // A leader from the county to its block, when the block had to move off it.
    const leader =
      moved &&
      html`<line class="leader" x1="${b.anchor[0]}" y1="${b.anchor[1]}" x2="${fix(Math.max(b.x, Math.min(b.x + b.w, b.anchor[0])))}" y2="${fix(Math.max(b.y, Math.min(b.y + b.h, b.anchor[1])))}"></line><circle class="leader-dot" cx="${b.anchor[0]}" cy="${b.anchor[1]}" r="1.6"></circle>`;
    const squares = seats.map((s, i) => {
      const x = b.x + (i % BLOCK.columns) * (BLOCK.cell + BLOCK.gap);
      const y = b.y + Math.floor(i / BLOCK.columns) * (BLOCK.cell + BLOCK.gap);
      return linked(
        s,
        locale,
        html`<rect x="${fix(x)}" y="${fix(y)}" width="${BLOCK.cell}" height="${BLOCK.cell}" fill="${partyColour(s.party)}"><title>${seatTitle(s, locale)}</title></rect>`,
      );
    });
    const summary = partyTally(seats)
      .map(({ party, seats: n }) => `${partyLabel(party, locale)} ${n}`)
      .join(', ');
    return html`<g class="council">
${leader}
<a href="${regionPath(locale, b.slug)}" class="council-frame"><rect class="block-bg" x="${fix(b.x - 1.5)}" y="${fix(b.y - 1.5)}" width="${fix(b.w + 3)}" height="${fix(b.h + 3)}"><title>${name}: ${formatNumber(seats.length, locale)} ${t.councillors}. ${summary}</title></rect></a>
${squares}
</g>`;
  });
  return html`<figure class="seat-figure counties">
<svg viewBox="0 0 ${map.width} ${map.height}" role="img" aria-labelledby="county-title">
<title id="county-title">${t.countyTitle}</title>
<g class="map">${shapes}</g>
${blocks}
</svg>
</figure>`;
}
