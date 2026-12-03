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

/**
 * The languages whose data pages are built: the levels, regions, meetings,
 * representatives and parties. The votes themselves are only in Finnish, so
 * for now Swedish and English have just the front page, About and the 404
 * page; their links to data pages lead to the Finnish ones, an old /sv/ or
 * /en/ data address is sent there (src/render/layout.ts pausedRedirectOf),
 * and the language menu shows them greyed out on a data page. Every string
 * stays translated: add 'sv' and 'en' back here to build them again.
 */
export const DATA_LOCALES: Locale[] = ['fi'];

export function hasData(locale: Locale): boolean {
  return DATA_LOCALES.includes(locale);
}

/** The language a locale's data pages are in: its own, or Finnish while it has none. */
export function dataLocale(locale: Locale): Locale {
  return hasData(locale) ? locale : DEFAULT_LOCALE;
}

/** Under a language without data pages in the language menu, in that language. */
export const DATA_NOT_TRANSLATED: Record<Locale, string> = {
  fi: 'Aineistoa ei ole vielä käännetty',
  sv: 'Uppgifterna är ännu inte översatta',
  en: 'The data is not translated yet',
};

/** The banner on the front page of a language without data pages. */
export const DATA_IN_FINNISH: Record<Locale, string> = {
  fi: 'Aineistoa ei ole vielä käännetty, joten aineistosivut avautuvat suomeksi.',
  sv: 'Omröstningsuppgifterna är ännu inte översatta till svenska, så sidorna med uppgifter öppnas på finska.',
  en: 'The voting data is not yet translated into English, so the data pages open in Finnish.',
};

/**
 * The banner on a Finnish data page for a visitor who came from that
 * language (src/client/language-note.ts), and its link back to the
 * language's front page.
 */
export const PAGE_IN_FINNISH: Record<Locale, { text: string; back: string }> = {
  fi: { text: 'Tämä sivu on suomeksi.', back: 'Etusivulle' },
  sv: { text: 'Uppgifterna är ännu inte översatta till svenska, så den här sidan visas på finska.', back: 'Till den svenska startsidan' },
  en: { text: 'The data is not yet translated into English, so this page is shown in Finnish.', back: 'Back to the English front page' },
};
