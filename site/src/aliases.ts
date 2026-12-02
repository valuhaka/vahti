/**
 * Every name a municipality or a wellbeing services county goes by, so that
 * each search box finds a place by any of them: "Helsingfors" finds Helsinki
 * on the Finnish pages and "Helsinki" finds Helsingfors on the Swedish ones,
 * and "Soađegilli" (or "soadegilli", folded by src/client/fold.ts) finds
 * Sodankylä.
 *
 * The Finnish and Swedish names come with the region (organisation.name_fi,
 * name_sv). The Sami names are listed here: the official names of the four
 * municipalities of the Sami homeland in North, Inari and Skolt Sami, as
 * the municipalities themselves use them.
 */
export const SAMI_NAMES: Readonly<Record<string, readonly string[]>> = {
  enontekio: ['Eanodat'],
  inari: ['Anár', 'Aanaar', 'Âʹvvel'],
  sodankyla: ['Soađegilli', 'Suáđigil', 'Suäʹđjel'],
  utsjoki: ['Ohcejohka', 'Uccjuuhâ', 'Uʹccjuuʹǩ'],
};

/** A region's names: Finnish, Swedish, then any Sami ones, each once. */
export function regionNames(region: { slug: string | null; name_fi: string; name_sv?: string | null }): string[] {
  const names = [region.name_fi, region.name_sv ?? '', ...(region.slug ? (SAMI_NAMES[region.slug] ?? []) : [])];
  return [...new Set(names.map((n) => n.trim()).filter(Boolean))];
}

/**
 * The names a region is not shown by on a page, for a search box to match
 * as well: all of them except `shown`.
 */
export function otherNames(region: { slug: string | null; name_fi: string; name_sv?: string | null }, shown: string): string[] {
  return regionNames(region).filter((n) => n !== shown);
}
