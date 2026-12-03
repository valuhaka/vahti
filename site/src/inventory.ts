/**
 * The About page's inventory: what kinds of records the database holds, how
 * many of each for each body, by year, and how many bytes the source files
 * and the database take. Worked out at build time from the grouped counts of
 * src/db/inventory.ts, so the charts follow the data on every build.
 */
import type { DocumentCount, InventoryRows, TableSize } from './db/inventory.ts';
import { LEVELS, levelOf, type Level } from './levels.ts';

/** A column of the charts: a level's main body (Eduskunta's plenary, the councils) or its boards. */
export interface BodyGroup {
  level: Level;
  body: 'main' | 'board';
}

export const groupKey = (g: BodyGroup): string => `${g.level}:${g.body}`;

/** document.kind, in the order the charts list them. */
export const DOC_KINDS = ['minutes', 'agenda', 'item', 'attachment', 'meeting_page', 'vote_data', 'other'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

/** agenda_item.source, in display order. */
export const ITEM_SOURCES = ['item_page', 'minutes_pdf', 'api', 'other'] as const;
export type ItemSource = (typeof ITEM_SOURCES)[number];

/** File formats, from the content type the server sent. */
export const FILE_TYPES = ['pdf', 'html', 'json', 'other'] as const;
export type FileType = (typeof FILE_TYPES)[number];

/** The per-year charts' measures. */
export const YEAR_MEASURES = ['meetings', 'files', 'items', 'votes'] as const;
export type YearMeasure = (typeof YEAR_MEASURES)[number];

/** One record type's count per body column (by groupKey), and its total. */
export interface CountRow {
  by: Record<string, number>;
  total: number;
}

export interface SizeRow {
  files: number;
  bytes: number;
}

export interface Inventory {
  /** The columns with any meeting, in level order. */
  groups: BodyGroup[];
  /** First and last year with meetings, per column. */
  years: Record<string, { first: number; last: number }>;
  meetings: CountRow;
  /** Document rows (files as linked from meetings) per kind, and all of them. */
  documents: Record<DocKind, CountRow>;
  files: CountRow;
  /** Files the publisher no longer serves. */
  missing: CountRow;
  items: CountRow;
  itemsBySource: Record<ItemSource, CountRow>;
  candidates: CountRow;
  votes: CountRow;
  namedVotes: CountRow;
  ballots: CountRow;
  organisations: number;
  bodies: number;
  people: number;
  parties: number;
  /** Per year from the first year with a meeting to the last: count per column. */
  byYear: { years: number[]; measures: Record<YearMeasure, Record<number, Record<string, number>>> };
  sizes: {
    /** Distinct source files and their known bytes, by format and by column. */
    types: Record<FileType, SizeRow>;
    groups: Record<string, SizeRow>;
    total: SizeRow;
    /** Distinct files whose size is not recorded yet. */
    unsized: number;
    database: { bytes: number; tables: TableSize[] } | null;
  };
}

export function docKind(kind: string): DocKind {
  return (DOC_KINDS as readonly string[]).includes(kind) ? (kind as DocKind) : 'other';
}

export function itemSource(source: string): ItemSource {
  return (ITEM_SOURCES as readonly string[]).includes(source) ? (source as ItemSource) : 'other';
}

/** 'application/pdf' -> pdf, 'text/html; charset=utf-8' -> html, Word, Excel, images -> other. */
export function fileType(contentType: string | null): FileType {
  const t = (contentType ?? '').toLowerCase();
  if (t.includes('pdf')) return 'pdf';
  if (t.includes('html')) return 'html';
  if (t.includes('json')) return 'json';
  return 'other';
}

function groupOf(kind: string, bodyKind: string): BodyGroup | null {
  const level = levelOf(kind);
  return level === null ? null : { level, body: bodyKind === 'board' ? 'board' : 'main' };
}

const emptyRow = (): CountRow => ({ by: {}, total: 0 });
const add = (row: CountRow, key: string, n: number): void => {
  row.by[key] = (row.by[key] ?? 0) + n;
  row.total += n;
};
const rows = <K extends string>(keys: readonly K[]): Record<K, CountRow> =>
  Object.fromEntries(keys.map((k) => [k, emptyRow()])) as Record<K, CountRow>;

export function computeInventory(data: InventoryRows): Inventory {
  const seen = new Map<string, BodyGroup>();
  const years: Inventory['years'] = {};
  const perYear = Object.fromEntries(YEAR_MEASURES.map((m) => [m, {}])) as Inventory['byYear']['measures'];
  const tally = (measure: YearMeasure, year: string, key: string, n: number): void => {
    const y = Number(year);
    if (!Number.isFinite(y)) return;
    const at = (perYear[measure][y] ??= {});
    at[key] = (at[key] ?? 0) + n;
  };
  const keyOf = (kind: string, bodyKind: string): string | null => {
    const g = groupOf(kind, bodyKind);
    if (!g) return null;
    const key = groupKey(g);
    if (!seen.has(key)) seen.set(key, g);
    return key;
  };

  const meetings = emptyRow();
  for (const r of data.meetings) {
    const key = keyOf(r.kind, r.body_kind);
    if (!key) continue;
    add(meetings, key, r.n);
    tally('meetings', r.year, key, r.n);
    const y = Number(r.year);
    const span = (years[key] ??= { first: y, last: y });
    span.first = Math.min(span.first, y);
    span.last = Math.max(span.last, y);
  }

  const documents = rows(DOC_KINDS);
  const files = emptyRow();
  const types = Object.fromEntries(FILE_TYPES.map((t) => [t, { files: 0, bytes: 0 }])) as Record<FileType, SizeRow>;
  const groupSizes: Record<string, SizeRow> = {};
  const total: SizeRow = { files: 0, bytes: 0 };
  let unsized = 0;
  for (const r of data.documents as DocumentCount[]) {
    const key = keyOf(r.kind, r.body_kind);
    if (!key) continue;
    add(documents[docKind(r.doc_kind)], key, r.n);
    add(files, key, r.n);
    tally('files', r.year, key, r.n);
    const bytes = r.bytes ?? 0;
    const type = types[fileType(r.content_type)];
    type.files += r.files;
    type.bytes += bytes;
    const g = (groupSizes[key] ??= { files: 0, bytes: 0 });
    g.files += r.files;
    g.bytes += bytes;
    total.files += r.files;
    total.bytes += bytes;
    unsized += r.unsized;
  }

  const missing = emptyRow();
  for (const r of data.missing) {
    const key = keyOf(r.kind, r.body_kind);
    if (key) add(missing, key, r.n);
  }

  const items = emptyRow();
  const itemsBySource = rows(ITEM_SOURCES);
  const candidates = emptyRow();
  for (const r of data.items) {
    const key = keyOf(r.kind, r.body_kind);
    if (!key) continue;
    add(items, key, r.n);
    add(itemsBySource[itemSource(r.source)], key, r.n);
    add(candidates, key, r.candidates);
    tally('items', r.year, key, r.n);
  }

  const votes = emptyRow();
  const namedVotes = emptyRow();
  const ballots = emptyRow();
  for (const r of data.votes) {
    const key = keyOf(r.kind, r.body_kind);
    if (!key) continue;
    add(votes, key, r.n);
    add(namedVotes, key, r.named);
    add(ballots, key, r.ballots);
    tally('votes', r.year, key, r.n);
  }

  const groups: BodyGroup[] = [];
  for (const level of LEVELS) {
    for (const body of ['main', 'board'] as const) {
      const g = seen.get(`${level}:${body}`);
      if (g) groups.push(g);
    }
  }
  const allYears = Object.values(years);
  const yearList: number[] = [];
  if (allYears.length > 0) {
    const first = Math.min(...allYears.map((s) => s.first));
    const last = Math.max(...allYears.map((s) => s.last));
    for (let y = first; y <= last; y++) yearList.push(y);
  }

  return {
    groups,
    years,
    meetings,
    documents,
    files,
    missing,
    items,
    itemsBySource,
    candidates,
    votes,
    namedVotes,
    ballots,
    organisations: data.organisations,
    bodies: data.bodies,
    people: data.people,
    parties: data.parties,
    byYear: { years: yearList, measures: perYear },
    sizes: { types, groups: groupSizes, total, unsized, database: data.database },
  };
}
