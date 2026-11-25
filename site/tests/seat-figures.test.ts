import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { blockSize, byParty, hallLayout, loadFigureData, partyColour, placeBlocks, type FigureSeat } from '../src/seat-figures.ts';

const DATA = fileURLToPath(new URL('../data', import.meta.url));

test('the hall has a place for every seat, the Speaker in front', () => {
  const { seats } = hallLayout(600);
  assert.equal(seats.length, 200);
  assert.deepEqual([...new Set(seats.map((s) => s.seat))].sort((a, b) => a - b), [...Array(200).keys()]);
  const speaker = seats.find((s) => s.seat === 0)!;
  assert.ok(Math.abs(speaker.x - 300) < 1e-9);
});

test('the seating file holds every seat', () => {
  const { seating } = loadFigureData(DATA);
  assert.ok(seating);
  assert.equal(seating.seats.length, 200);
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
