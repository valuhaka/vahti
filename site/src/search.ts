/**
 * Keyword search: a Pagefind index of every published vote, written by the
 * build to dist/pagefind/ and searched in the browser by src/client/search.ts
 * on the search page (src/render/search.ts). Nothing runs on a server: the
 * browser loads only the index chunks for the words typed and one small
 * fragment per result shown.
 *
 * Most meeting pages are rendered on request by the Worker, so there is no
 * HTML to crawl. The build adds one custom record per vote instead
 * (Pagefind's Node API, `addCustomRecord`), with:
 *
 *   content  the item title, the question, what yes and no meant, the body
 *            and the organisation (so "talousarvio pirkanmaa" works)
 *   meta     what a result shows: label, a line of detail, date, place in
 *            each language, counts, outcome
 *   filters  level, region, year, outcome
 *   sort     date, and the interest score of src/interest.ts
 *
 * The text is Finnish (Swedish names where the source has them), so there
 * is one index, stemmed as Finnish; the Swedish and English search pages
 * search the same index and only their UI strings and links differ.
 *
 * Cloudflare's free plan deploys at most 20,000 files, and Pagefind writes
 * one fragment file per record unless told otherwise. `maxFragments` makes
 * it bundle fragments into shared files past SEARCH_MAX_FRAGMENTS, so the
 * index stays a few thousand files however many votes there are.
 */
import type { Region, VoteSummary } from './db/index.ts';
import { LOCALES, localisedName } from './i18n/index.ts';
import type { Interest } from './interest.ts';
import { levelOf } from './levels.ts';
import { voteLabel } from './render/vote.ts';

/** Where the index goes, relative to dist/; also its URL path. */
export const SEARCH_DIR = 'pagefind';

/** Fragment files at most; past this Pagefind bundles several records into one file. */
export const SEARCH_MAX_FRAGMENTS = 2000;

/** The language the index is stemmed as. */
export const SEARCH_LANGUAGE = 'fi';

export interface SearchRecord {
  url: string;
  content: string;
  language: string;
  meta: Record<string, string>;
  filters: Record<string, string[]>;
  sort: Record<string, string>;
}

/**
 * One vote as a search record. `url` is the Finnish address of the vote on
 * its meeting page; the browser adds /sv/ or /en/ for the reader's language.
 */
export function searchRecord(vote: VoteSummary, region: Region | undefined, interest: Interest | undefined): SearchRecord {
  const level = region ? levelOf(region.kind) : null;
  const title = voteLabel(vote);
  const content = [
    vote.item_title,
    vote.question,
    vote.yes_means,
    vote.no_means,
    vote.body_fi,
    vote.body_sv,
    vote.organisation_fi,
    vote.organisation_sv,
  ]
    .filter((s): s is string => Boolean(s?.trim()))
    // The label may repeat the item title; Pagefind counts a word once per record anyway.
    .join('\n');
  const meta: Record<string, string> = {
    title,
    date: vote.held_on.slice(0, 10),
  };
  // Where it was voted, in each language: "Aluevaltuusto, Pirkanmaan hyvinvointialue".
  for (const locale of LOCALES) {
    meta[`place_${locale}`] = [
      localisedName({ name_fi: vote.body_fi, name_sv: vote.body_sv }, locale),
      localisedName({ name_fi: vote.organisation_fi, name_sv: vote.organisation_sv }, locale),
    ].join(', ');
  }
  // The line under the label: Eduskunta's label is the item title, and its
  // question tells the votes on one item apart; a council vote's label is
  // its question, and the item title says what the matter was.
  const detail = title.endsWith(vote.question) ? vote.item_title : vote.question;
  if (detail && !title.endsWith(detail)) meta.detail = detail;
  if (vote.counts.yes !== null) meta.yes = String(vote.counts.yes);
  if (vote.counts.no !== null) meta.no = String(vote.counts.no);
  if (vote.outcome) meta.outcome = vote.outcome;
  if (vote.status === 'needs_review') meta.review = '1';

  const filters: Record<string, string[]> = {
    region: [vote.organisation_slug],
    year: [vote.held_on.slice(0, 4)],
  };
  if (level) filters.level = [level];
  if (vote.outcome) filters.outcome = [vote.outcome];

  return {
    url: `/meetings/${vote.meeting_id}/#v${vote.id}`,
    content,
    language: SEARCH_LANGUAGE,
    meta,
    filters,
    sort: {
      // ISO dates sort as text; the score is zero-padded so it does too.
      date: vote.held_on.slice(0, 10),
      interest: String(interest?.score ?? 0).padStart(3, '0'),
    },
  };
}

export function searchRecords(
  votes: readonly VoteSummary[],
  regions: readonly Region[],
  interest: ReadonlyMap<number, Interest>,
): SearchRecord[] {
  const bySlug = new Map(regions.map((r) => [r.slug, r]));
  return votes.map((v) => searchRecord(v, bySlug.get(v.organisation_slug), interest.get(v.id)));
}

/**
 * Writes the Pagefind index of `records` to `outputPath`. Pagefind runs as
 * a native binary from its npm package; it is loaded here, not at the top,
 * so the rest of the build and the tests do not need it.
 */
export async function writeSearchIndex(outputPath: string, records: readonly SearchRecord[]): Promise<void> {
  const pagefind = await import('pagefind');
  try {
    const { index, errors } = await pagefind.createIndex({
      forceLanguage: SEARCH_LANGUAGE,
      maxFragments: SEARCH_MAX_FRAGMENTS,
    });
    if (!index) throw new Error(`Pagefind: ${errors.join('; ')}`);
    for (const record of records) {
      const added = await index.addCustomRecord(record);
      if (added.errors.length > 0) throw new Error(`Pagefind, ${record.url}: ${added.errors.join('; ')}`);
    }
    const written = await index.writeFiles({ outputPath });
    if (written.errors.length > 0) throw new Error(`Pagefind: ${written.errors.join('; ')}`);
  } finally {
    await pagefind.close();
  }
}
