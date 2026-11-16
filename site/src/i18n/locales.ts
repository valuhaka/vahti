/**
 * Supported languages, in display order. Finnish is the source language:
 * every UI string is written in `fi.ts` first and the other dictionaries
 * must provide the same keys.
 *
 * Swedish uses the ISO 639-1 code `sv` (not `se`, which is Northern Sami).
 */
export const LOCALES = ['fi', 'sv', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = 'fi';

/** Each language named in itself, for the language switcher. */
export const LOCALE_NAMES: Record<Locale, string> = {
  fi: 'Suomi',
  sv: 'Svenska',
  en: 'English',
};

/** BCP 47 tags for Intl formatting and the `lang` attribute. */
export const LOCALE_TAGS: Record<Locale, string> = {
  fi: 'fi-FI',
  sv: 'sv-FI',
  en: 'en-GB',
};

export function isLocale(value: string | undefined): value is Locale {
  return (LOCALES as readonly string[]).includes(value ?? '');
}
