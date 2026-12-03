/**
 * Imported for its effect by test files that render data pages in every
 * language: it turns on the data pages of every language, built or not
 * (DATA_LOCALES in src/i18n/locales.ts), so the Swedish and English pages
 * keep their tests while they are not built. Node runs each test file in a
 * process of its own, so this stays within the file that imports it.
 */
import { DATA_LOCALES, LOCALES } from '../src/i18n/index.ts';

DATA_LOCALES.splice(0, DATA_LOCALES.length, ...LOCALES);
