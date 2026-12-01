import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HALL_ROWS, HALL_SECTORS, blockSize, byParty, hallLayout, largestParty, loadFigureData, partyColour, placeBlocks, type FigureSeat } from '../src/seat-figures.ts';
import { largestLegend, municipalityFigure } from '../src/render/seat-figures.ts';

const DATA = fileURLToPath(new URL('../data', import.meta.url));

test('the hall has a place for every seat, the Speaker in front', () => {
  const { seats } = hallLayout(600);
  assert.equal(seats.length, 200);
  assert.deepEqual([...new Set(seats.map((s) => s.seat))].sort((a, b) => a - b), [...Array(200).keys()]);
  const speaker = seats.find((s) => s.seat === 0)!;
  assert.ok(Math.abs(speaker.x - 300) < 1e-9);
});

test('the hall is four sectors, mirrored, with an aisle between them', () => {
  // Each row's sectors add up to the row.
  HALL_SECTORS.forEach((sectors, i) => {
    const n = (HALL_ROWS[i + 1] ?? 200) - HALL_ROWS[i]!;
    assert.equal(sectors.reduce((a, b) => a + b, 0), n, `row ${i + 1}`);
  });
  const { seats, r } = hallLayout(600);
  const at = new Map(seats.map((s) => [s.seat, s]));
  // Front row: seats 5 and 6 sit either side of the left aisle, 8 and 9 of the middle one.
  const gap = (a: number, b: number) => Math.hypot(at.get(a)!.x - at.get(b)!.x, at.get(a)!.y - at.get(b)!.y);
  assert.ok(gap(5, 6) > gap(4, 5) * 1.5);
  assert.ok(gap(8, 9) > gap(7, 8) * 1.5);
  assert.ok(at.get(8)!.x < 300 && at.get(9)!.x > 300);
  // No two seats overlap.
  for (const a of seats) for (const b of seats) if (a.seat < b.seat) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 2 * r, `${a.seat} ${b.seat}`);
});

test('the seating file holds every seat', () => {
  const { seating } = loadFigureData(DATA);
  assert.ok(seating);
  assert.equal(seating.seats.length, 200);
});

test('each county council is anchored on its seat city', () => {
  const { map } = loadFigureData(DATA);
  assert.ok(map);
  const anchor = (city: string) => map.regions.find((r) => r.seat === city)!.anchor;
  for (const r of map.regions) assert.equal(r.slug === null, (r.seat ?? null) === null, r.code);
  // Vaasa lies south-west of Kokkola, Kokkola south-west of Oulu, Oulu south of Rovaniemi.
  const [vaasa, kokkola, oulu, rovaniemi] = ['Vaasa', 'Kokkola', 'Oulu', 'Rovaniemi'].map(anchor);
  assert.ok(vaasa![0] < kokkola![0] && vaasa![1] > kokkola![1]);
  assert.ok(kokkola![0] < oulu![0] && kokkola![1] > oulu![1]);
  assert.ok(oulu![1] > rovaniemi![1]);
});

test('council blocks do not overlap after placing', () => {
  const blocks = Array.from({ length: 8 }, (_, i) => ({ slug: `c${i}`, n: 79, anchor: [100 + i * 3, 100] as [number, number] }));
  const placed = placeBlocks(blocks, 600, 1000);
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i]!;
      const b = placed[j]!;
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      assert.ok(apart, `${a.slug} overlaps ${b.slug}`);
    }
  }
  assert.deepEqual(blockSize(79), { w: 10 * 5.4 + 9, h: 8 * 5.4 + 7 });
});

test('seats sort left to right by party, no party last', () => {
  const p = (slug: string) => ({ slug, name_fi: slug, name_sv: null, name_en: null, abbreviation_fi: null, abbreviation_sv: null });
  const seats: FigureSeat[] = [
    { name: 'A', slug: null, party: null, seat: null },
    { name: 'B', slug: null, party: p('ps'), seat: null },
    { name: 'C', slug: null, party: p('vas'), seat: null },
  ];
  assert.deepEqual(byParty(seats).map((s) => s.name), ['C', 'B', 'A']);
  assert.equal(partyColour(null), '#d6dadd');
});

const party = (slug: string) => ({ slug, name_fi: slug, name_sv: null, name_en: null, abbreviation_fi: slug.toUpperCase(), abbreviation_sv: null });
const seat = (slug: string | null): FigureSeat => ({ name: 'X', slug: null, party: slug ? party(slug) : null, seat: null });

test('the largest party is the one with most seats, a local list being none', () => {
  assert.equal(largestParty([]), null);
  const top = largestParty(['kok', 'sdp', 'kok', null].map(seat));
  assert.equal(top?.party?.slug, 'kok');
  assert.equal(top?.seats, 2);
  assert.equal(largestParty([null, null, 'kok'].map(seat))?.party, null);
});

test('the municipal map holds every municipality, Åland without a page', () => {
  const { municipalities } = loadFigureData(DATA);
  assert.ok(municipalities);
  const slugs = municipalities.regions.map((r) => r.slug).filter((s) => s !== null);
  assert.equal(new Set(slugs).size, slugs.length);
  assert.ok(slugs.length >= 290 && slugs.includes('helsinki') && slugs.includes('inari'));
  // Åland's municipalities are drawn, with no slug and no county.
  const outside = municipalities.regions.filter((r) => r.slug === null);
  assert.ok(outside.length > 10 && outside.every((r) => r.county === null));
});

test('municipalities are coloured by their largest party and link to their pages', () => {
  const { municipalities: map } = loadFigureData(DATA);
  assert.ok(map);
  const councils = new Map([
    ['tampere', ['kok', 'kok', 'sdp'].map(seat)],
    ['inari', ['kesk', null].map(seat)],
  ]);
  const out = municipalityFigure(map, councils, 'fi', { pages: new Set(['tampere']) }).__html;
  assert.match(out, /<a href="[^"]*tampere[^"]*" data-region="tampere"><path class="municipality has-page" d="[^"]+" style="fill:#[0-9a-f]{6}"><title>Tampere: [^<]*KOK 2\/3<\/title>/);
  // Inari has councillors but no page: coloured, not linked.
  assert.doesNotMatch(out, /data-region="inari"/);
  assert.match(out, /class="municipality no-data/);
  assert.match(out, /class="municipality outside/);

  const zoomed = municipalityFigure(map, councils, 'fi', { selected: 'tampere' }).__html;
  assert.match(zoomed, /class="seat-figure municipalities zoomed"/);
  assert.match(zoomed, /class="municipality selected has-page"/);
  // Zoomed on Pirkanmaa: Inari, in Lapland, is out of view.
  assert.doesNotMatch(zoomed, /Inari/);
  const legend = largestLegend(councils, 'fi').__html;
  assert.match(legend, /KOK<\/a> <span class="muted">1</);
});
