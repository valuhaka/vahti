import { en } from './en.ts';
import { fi, type Dictionary } from './fi.ts';
import { DEFAULT_LOCALE, LOCALE_TAGS, isLocale, type Locale } from './locales.ts';
import { sv } from './sv.ts';

export * from './locales.ts';
export type { Dictionary } from './fi.ts';

export const dictionaries: Record<Locale, Dictionary> = { fi, sv, en };

/** The dictionary for a locale; unknown values fall back to Finnish. */
export function getDictionary(locale: string | undefined): Dictionary {
  return dictionaries[isLocale(locale) ? locale : DEFAULT_LOCALE];
}

/**
 * Pick the right language from a row with `name_fi` / `name_sv` columns
 * (organisation, body, party). English has no column in the schema, so it
 * uses Finnish. Swedish falls back to Finnish when the Swedish name is
 * missing.
 */
export function localisedName(
  row: { name_fi: string; name_sv?: string | null },
  locale: Locale,
): string {
  if (locale === 'sv' && row.name_sv) return row.name_sv;
  return row.name_fi;
}

export function formatDate(isoDate: string, locale: Locale): string {
  const date = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(date);
}

export function formatNumber(value: number, locale: Locale): string {
  return new Intl.NumberFormat(LOCALE_TAGS[locale]).format(value);
}
