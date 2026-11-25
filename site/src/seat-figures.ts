/**
 * The seat figures at the top of the Parties page: Eduskunta's plenary hall
 * seat by seat, and each wellbeing services county council as a block of
 * councillors over its county on a map of Finland. render/seat-figures.ts
 * draws them; this file works out who sits where and in what colour.
 *
 * Both are drawn from data/ (refreshed by scripts/figures-data.ts):
 * data/eduskunta-seating.json is Eduskunta's own seating table, and
 * data/hyvinvointialueet.json the county boundaries of Statistics Finland.
 * Who sits in each county council comes from the people tables, i.e. the
 * 2025 county election results (pipeline/elections.py).
 */
import { existsSync, readFileSync } from 'node:fs';
import type { Party, Person } from './db/index.ts';
import type { PartyBook } from './parties.ts';

/** data/eduskunta-seating.json */
export interface SeatingFile {
  source: string;
  fetched_on: string;
  seats: { seat: number; eduskunta_id: string; name: string; party: string | null; minister: boolean }[];
}

/** data/hyvinvointialueet.json: paths and anchors already in figure units. */
export interface CountyMapFile {
  source: string;
  fetched_on: string;
  width: number;
  height: number;
  regions: { code: string; slug: string | null; name_fi: string; name_sv: string | null; anchor: [number, number]; path: string }[];
}

export interface FigureData {
  seating: SeatingFile | null;
  map: CountyMapFile | null;
}

export function loadFigureData(dir: string): FigureData {
  const read = <T>(file: string): T | null => {
    const path = `${dir}/${file}`;
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : null;
  };
  return { seating: read<SeatingFile>('eduskunta-seating.json'), map: read<CountyMapFile>('hyvinvointialueet.json') };
}

/**
 * Party colours, as Finnish election coverage commonly draws them. A party
 * not listed gets OTHER_COLOUR, and a seat with no known party NO_PARTY.
 */
export const PARTY_COLOURS: Readonly<Record<string, string>> = {
  vas: '#f00a64',
  sd: '#e11931',
  vihr: '#61bf1a',
  kesk: '#349a2b',
  r: '#ffdd93',
  kd: '#2b67c9',
  kok: '#006288',
  ps: '#ffde55',
  liik: '#b47eb6',
  vkk: '#8b5a2b',
  sin: '#0d1f63',
  tv: '#8a9399',
  erk: '#b8bfc4',
  sit: '#b8bfc4',
};
export const OTHER_COLOUR = '#6f7b82';
export const NO_PARTY = '#d6dadd';

/** Left to right, the order the parties sit in Eduskunta; others follow by name, no party last. */
const PARTY_ORDER = ['vas', 'sd', 'vihr', 'kesk', 'r', 'kd', 'kok', 'ps', 'liik', 'vkk', 'sin', 'tv', 'erk', 'sit'];

export function partyColour(party: Pick<Party, 'slug'> | null): string {
  return party ? (PARTY_COLOURS[party.slug] ?? OTHER_COLOUR) : NO_PARTY;
}

/** One seat in a figure. */
export interface FigureSeat {
  name: string;
  /** The person's page, when there is one. */
  slug: string | null;
  party: Party | null;
  /** Eduskunta's seat number (0 is the Speaker's chair); null in a council. */
  seat: number | null;
}

/** Seats ordered party by party, left to right; within a party, by name. */
export function byParty(seats: readonly FigureSeat[]): FigureSeat[] {
  const rank = (p: Party | null) => {
    if (!p) return PARTY_ORDER.length + 1;
    const i = PARTY_ORDER.indexOf(p.slug);
    return i < 0 ? PARTY_ORDER.length : i;
  };
  const collator = new Intl.Collator('fi');
  return [...seats].sort(
    (a, b) =>
      rank(a.party) - rank(b.party) ||
      collator.compare(a.party?.name_fi ?? '', b.party?.name_fi ?? '') ||
      collator.compare(a.name, b.name),
  );
}

/** How many seats each party has, most first. */
export function partyTally(seats: readonly FigureSeat[]): { party: Party | null; seats: number }[] {
  const counts = new Map<string, { party: Party | null; seats: number }>();
  for (const s of byParty(seats)) {
    const key = s.party?.slug ?? '';
    const c = counts.get(key);
    if (c) c.seats += 1;
    else counts.set(key, { party: s.party, seats: 1 });
  }
  return [...counts.values()].sort((a, b) => b.seats - a.seats || (a.party ? 0 : 1) - (b.party ? 0 : 1));
}

/**
 * Eduskunta's seats in seat-number order: the party is the one Eduskunta's
 * seating table gives (the MP's parliamentary group now), the name and page
 * those of the person with that Eduskunta id in the people tables.
 */
export function parliamentSeats(seating: SeatingFile, people: readonly Person[], book: PartyBook): FigureSeat[] {
  const byId = new Map<string, Person>();
  for (const p of people) {
    for (const id of p.identifiers) if (id.scheme === 'eduskunta') byId.set(id.value, p);
  }
  return seating.seats.map((s) => {
    const person = byId.get(s.eduskunta_id);
    return {
      name: person?.display_name ?? s.name,
      slug: person?.slug ?? null,
      party: book.find(s.party) ?? person?.party ?? null,
      seat: s.seat,
    };
  });
}

/**
 * Each county council's councillors (current seats, deputies left out), by
 * organisation slug. Where the election results are imported for a council
 * its elected members are used, otherwise the people seen voting in it.
 */
export function councilSeats(people: readonly Person[], book: PartyBook): Map<string, FigureSeat[]> {
  const found = new Map<string, { election: Map<number, FigureSeat>; other: Map<number, FigureSeat> }>();
  for (const person of people) {
    for (const seat of person.seats) {
      if (seat.organisation_kind !== 'county' || !seat.organisation_slug || seat.ends_on !== null || seat.role === 'deputy') continue;
      let council = found.get(seat.organisation_slug);
      if (!council) found.set(seat.organisation_slug, (council = { election: new Map(), other: new Map() }));
      const party = seat.party ?? person.party;
      const entry: FigureSeat = {
        name: person.display_name,
        slug: person.slug,
        party: party ? (book.bySlug.get(party.slug) ?? party) : null,
        seat: null,
      };
      (seat.source === 'election' ? council.election : council.other).set(person.id, entry);
    }
  }
  const out = new Map<string, FigureSeat[]>();
  for (const [slug, council] of found) {
    const seats = council.election.size > 0 ? council.election : council.other;
    out.set(slug, byParty([...seats.values()]));
  }
  return out;
}

// --- Layout ---------------------------------------------------------------------

/**
 * Eduskunta's plenary hall, seat by seat. The hall's seats run in curved
 * rows facing the Speaker, numbered from the front row, each row from
 * the left of the figure to the right. These are the
 * first seat numbers of each row, read off Eduskunta's seating table (each
 * row runs from the Left Alliance to the Finns Party benches). The four front
 * rows are full half circles; the four back rows are shortened at both ends.
 */
export const HALL_ROWS = [1, 17, 39, 65, 97, 127, 156, 182] as const;
const SEATS_IN_HALL = 199;

export interface PlacedSeat {
  seat: number;
  x: number;
  y: number;
}

/** Seat positions in a box of `width`; seat 0 is the Speaker's chair. */
export function hallLayout(width: number): { seats: PlacedSeat[]; height: number; r: number } {
  const rows = HALL_ROWS.map((start, i) => ({ start, n: (HALL_ROWS[i + 1] ?? SEATS_IN_HALL + 1) - start }));
  // Rows are evenly spaced, the front row a third of the way out; a seat's
  // spacing along its row is the front row's.
  const first = rows[0]!.n;
  const radius = (i: number) => 1 + i / 3;
  const outer = radius(rows.length - 1);
  const unit = (width / 2 - 8) / (outer + 0.15);
  const spacing = (Math.PI * unit) / first;
  const r = spacing * 0.42;
  const cx = width / 2;
  const cy = outer * unit + r + 4;
  const seats: PlacedSeat[] = [];
  rows.forEach((row, i) => {
    const rad = radius(i) * unit;
    const step = Math.min(Math.PI / row.n, spacing / rad);
    const span = step * (row.n - 1);
    for (let k = 0; k < row.n; k++) {
      const angle = Math.PI / 2 + span / 2 - k * step;
      seats.push({ seat: row.start + k, x: cx + rad * Math.cos(angle), y: cy - rad * Math.sin(angle) });
    }
  });
  seats.push({ seat: 0, x: cx, y: cy - unit * 0.35 });
  return { seats, height: cy + r + 4, r };
}

/** A council's block: `n` squares in rows of `columns`, in figure units. */
export const BLOCK = { cell: 5.4, gap: 1, columns: 10 } as const;

export function blockSize(n: number): { w: number; h: number } {
  const rows = Math.ceil(n / BLOCK.columns);
  const cols = Math.min(n, BLOCK.columns);
  return { w: cols * BLOCK.cell + (cols - 1) * BLOCK.gap, h: rows * BLOCK.cell + (rows - 1) * BLOCK.gap };
}

export interface PlacedBlock {
  slug: string;
  /** Top left corner. */
  x: number;
  y: number;
  w: number;
  h: number;
  anchor: [number, number];
}

/**
 * Places each council's block over its county: centred on the county's
 * anchor, then pushed apart where blocks overlap (the small counties of the
 * south), staying inside the box. Deterministic, so builds do not differ.
 */
export function placeBlocks(
  blocks: { slug: string; n: number; anchor: [number, number] }[],
  width: number,
  height: number,
): PlacedBlock[] {
  const pad = 3;
  const placed = blocks.map((b) => {
    const { w, h } = blockSize(b.n);
    return { slug: b.slug, w, h, anchor: b.anchor, x: b.anchor[0] - w / 2, y: b.anchor[1] - h / 2 };
  });
  for (let iter = 0; iter < 400; iter++) {
    let moved = false;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i]!;
        const b = placed[j]!;
        const ox = Math.min(a.x + a.w, b.x + b.w) + pad - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) + pad - Math.max(a.y, b.y);
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        // Push apart along the axis of least overlap, half each.
        if (ox < oy) {
          const d = (ox / 2) * (a.x + a.w / 2 <= b.x + b.w / 2 ? 1 : -1);
          a.x -= d;
          b.x += d;
        } else {
          const d = (oy / 2) * (a.y + a.h / 2 <= b.y + b.h / 2 ? 1 : -1);
          a.y -= d;
          b.y += d;
        }
      }
    }
    // A weak pull back towards the anchor keeps blocks near their county;
    // it fades out so that the last rounds only separate.
    const pull = Math.max(0, 0.03 * (1 - iter / 250));
    for (const p of placed) {
      p.x += (p.anchor[0] - p.w / 2 - p.x) * pull;
      p.y += (p.anchor[1] - p.h / 2 - p.y) * pull;
      p.x = Math.max(2, Math.min(width - p.w - 2, p.x));
      p.y = Math.max(2, Math.min(height - p.h - 2, p.y));
    }
    if (!moved && iter > 250) break;
  }
  return placed;
}
