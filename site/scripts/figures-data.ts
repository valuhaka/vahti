/**
 * Refreshes the two data files the seat figures on the Parties page are
 * drawn from (src/seat-figures.ts). Run with `make site figures-data`; the
 * output is committed, so the build itself needs no network.
 *
 *   data/eduskunta-seating.json   who sits in which seat of the plenary hall:
 *       Eduskunta open data, table SeatingOfParliament
 *       (https://avoindata.eduskunta.fi), CC BY 4.0, Eduskunta.
 *
 *   data/hyvinvointialueet.json   the wellbeing services counties as SVG paths:
 *       Statistics Finland, "Hyvinvointialueet 1:4 500 000"
 *       (layer tilastointialueet:hyvinvointialue4500k), CC BY 4.0,
 *       Tilastokeskus. Read from the Statistics Finland WFS at geo.stat.fi,
 *       or, where that host is out of reach, from the same layer as saved in
 *       Statistics Finland's own GitHub repository (Jsonstatgraphs).
 *
 * The boundaries come in ETRS-TM35FIN (EPSG:3067) metres, a flat projection
 * made for Finland, so they are only scaled into the figure's box, then
 * simplified (Douglas-Peucker) and stripped of small islands to stay small
 * enough to inline in the page. Each county also gets an anchor: the point
 * inside it farthest from its border, where its block of councillors goes.
 */
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(SITE, 'data');
const CONTACT = process.env.VAHTI_CONTACT ?? '';
const HEADERS = { 'user-agent': `vahti-site/0.1${CONTACT ? ` (${CONTACT})` : ''}` };

const SEATING_URL = 'https://avoindata.eduskunta.fi/api/v1/tables/SeatingOfParliament/rows';
const WFS_URL =
  'https://geo.stat.fi/geoserver/tilastointialueet/wfs?service=WFS&version=2.0.0&request=GetFeature' +
  '&typeName=tilastointialueet:hyvinvointialue4500k&outputFormat=application/json&srsName=EPSG:3067';
const GITHUB_URL =
  'https://raw.githubusercontent.com/StatisticsFinland/Jsonstatgraphs/main/stories/fixtures/geo-hyvinvointialue4500k.geojson';

/**
 * County numbers in Statistics Finland's and the Ministry of Justice's files
 * -> Vahti organisation slug (pipeline/elections.py COUNTY_ORGS). 90 is
 * Helsinki and 91 Åland: on the map, but neither has a county council.
 */
const COUNTY_ORGS: Record<string, string> = {
  '01': 'itauusimaa',
  '02': 'keusote',
  '03': 'luvn',
  '04': 'vakehyva',
  '05': 'varha',
  '06': 'satasote',
  '07': 'omahame',
  '08': 'pirha',
  '09': 'paijatha',
  '10': 'kymenhva',
  '11': 'eksote',
  '12': 'eloisa',
  '13': 'pshva',
  '14': 'siunsote',
  '15': 'hyvaks',
  '16': 'hyvaep',
  '17': 'pohjanmaa',
  '18': 'soite',
  '19': 'pohde',
  '20': 'kainuu',
  '21': 'lapha',
};

/** Width of the figure's box; the height follows from Finland's shape. */
const WIDTH = 600;
const MARGIN = 12;
/** Douglas-Peucker tolerance and smallest island kept, in figure units. */
const TOLERANCE = 0.6;
const MIN_ISLAND = 6;

type Point = [number, number];
type Ring = Point[];

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

// --- Eduskunta seating ----------------------------------------------------------

interface SeatingPage {
  columnNames: string[];
  rowData: string[][];
  hasMore: boolean;
}

async function seating(): Promise<void> {
  const rows: string[][] = [];
  let columns: string[] = [];
  for (let page = 0; page < 10; page++) {
    const data = (await getJson(`${SEATING_URL}?perPage=100&page=${page}`)) as SeatingPage;
    columns = data.columnNames;
    rows.push(...data.rowData);
    if (!data.hasMore) break;
  }
  const col = (name: string) => {
    const i = columns.indexOf(name);
    if (i < 0) throw new Error(`SeatingOfParliament has no column ${name}`);
    return i;
  };
  const [id, seat, last, first, party, minister] = ['hetekaId', 'seatNumber', 'lastname', 'firstname', 'party', 'minister'].map(col);
  const seats = rows
    .map((r) => ({
      seat: Number(r[seat!]),
      eduskunta_id: r[id!] ?? '',
      name: `${r[first!] ?? ''} ${r[last!] ?? ''}`.trim(),
      party: r[party!] || null,
      minister: r[minister!] === 't',
    }))
    .sort((a, b) => a.seat - b.seat);
  const body = {
    source: 'Eduskunta, avoin data: SeatingOfParliament (CC BY 4.0)',
    url: 'https://avoindata.eduskunta.fi',
    fetched_on: new Date().toISOString().slice(0, 10),
    seats,
  };
  await writeFile(join(OUT, 'eduskunta-seating.json'), `${JSON.stringify(body, null, 1)}\n`);
  console.log(`[figures] ${seats.length} seats -> data/eduskunta-seating.json`);
}

// --- County boundaries -------------------------------------------------------------

interface Feature {
  properties: Record<string, unknown>;
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] };
}

function area(ring: Ring): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j]![0] - ring[i]![0]) * (ring[j]![1] + ring[i]![1]);
  return a / 2;
}

function simplify(points: Ring, tolerance: number): Ring {
  if (points.length < 4) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = points[a]!;
    const [bx, by] = points[b]!;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i]!;
      const d = len === 0 ? Math.hypot(px - ax, py - ay) : Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tolerance) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Distance from a point to the nearest edge of the rings, negative outside. */
function signedDistance(p: Point, rings: Ring[]): number {
  let inside = false;
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i]!;
      const [bx, by] = ring[j]!;
      if (ay > p[1] !== by > p[1] && p[0] < ((bx - ax) * (p[1] - ay)) / (by - ay) + ax) inside = !inside;
      const dx = bx - ax;
      const dy = by - ay;
      const t = dx === 0 && dy === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / (dx * dx + dy * dy)));
      best = Math.min(best, Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy));
    }
  }
  return inside ? best : -best;
}

/** The point inside the polygon farthest from its border (a coarse-to-fine grid search). */
function anchor(rings: Ring[]): Point {
  const xs = rings[0]!.map((p) => p[0]);
  const ys = rings[0]!.map((p) => p[1]);
  let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let best: Point = [(x0 + x1) / 2, (y0 + y1) / 2];
  let bestD = signedDistance(best, rings);
  for (let round = 0; round < 6; round++) {
    const n = 24;
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n; j++) {
        const p: Point = [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * j) / n];
        const d = signedDistance(p, rings);
        if (d > bestD) [best, bestD] = [p, d];
      }
    }
    const w = (x1 - x0) / 4;
    const h = (y1 - y0) / 4;
    [x0, x1, y0, y1] = [best[0] - w, best[0] + w, best[1] - h, best[1] + h];
  }
  return best;
}

const round = (n: number) => Math.round(n * 10) / 10;

async function counties(): Promise<void> {
  let data: { features: Feature[] };
  let source = WFS_URL;
  try {
    data = (await getJson(WFS_URL)) as { features: Feature[] };
  } catch (err) {
    console.warn(`[figures] ${(err as Error).message}; reading the GitHub copy instead`);
    source = GITHUB_URL;
    data = (await getJson(GITHUB_URL)) as { features: Feature[] };
  }
  const polygons = (f: Feature): number[][][][] =>
    f.geometry.type === 'Polygon' ? [f.geometry.coordinates as number[][][]] : (f.geometry.coordinates as number[][][][]);

  // Scale: metres east/north -> figure units right/down.
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of data.features) {
    for (const poly of polygons(f)) {
      for (const [x, y] of poly[0]! as unknown as Point[]) {
        [minX, maxX, minY, maxY] = [Math.min(minX, x), Math.max(maxX, x), Math.min(minY, y), Math.max(maxY, y)];
      }
    }
  }
  const scale = (WIDTH - 2 * MARGIN) / (maxX - minX);
  const height = Math.ceil((maxY - minY) * scale + 2 * MARGIN);
  const project = ([x, y]: number[]): Point => [MARGIN + (x! - minX) * scale, MARGIN + (maxY - y!) * scale];

  const regions = data.features
    .map((f) => {
      const code = String(f.properties.hyvinvointialue ?? f.properties.hyvinvointialue_koodi ?? '').padStart(2, '0');
      const rings: Ring[] = [];
      let largest: Ring[] = [];
      let largestArea = 0;
      for (const poly of polygons(f)) {
        const projected = poly.map((ring) => ring.map(project));
        const outer = Math.abs(area(projected[0]!));
        if (outer > largestArea) [largest, largestArea] = [projected, outer];
        if (outer < MIN_ISLAND) continue;
        for (const ring of projected) {
          const s = simplify(ring, TOLERANCE);
          if (s.length >= 4 && Math.abs(area(s)) >= MIN_ISLAND) rings.push(s);
        }
      }
      const path = rings
        .map((ring) => `M${ring.slice(0, -1).map(([x, y]) => `${round(x)} ${round(y)}`).join('L')}Z`)
        .join('');
      const [ax, ay] = anchor(largest);
      return {
        code,
        slug: COUNTY_ORGS[code] ?? null,
        name_fi: String(f.properties.nimi ?? ''),
        name_sv: f.properties.namn ? String(f.properties.namn) : null,
        anchor: [round(ax), round(ay)],
        path,
      };
    })
    .sort((a, b) => a.code.localeCompare(b.code));

  const body = {
    source: 'Tilastokeskus, Hyvinvointialueet 1:4 500 000 (CC BY 4.0)',
    url: source,
    fetched_on: new Date().toISOString().slice(0, 10),
    width: WIDTH,
    height,
    regions,
  };
  await writeFile(join(OUT, 'hyvinvointialueet.json'), `${JSON.stringify(body)}\n`);
  console.log(`[figures] ${regions.length} counties -> data/hyvinvointialueet.json (${height} high)`);
}

const only = process.argv[2];
if (!only || only === 'seating') await seating();
if (!only || only === 'counties') await counties();
