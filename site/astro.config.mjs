// @ts-check
import { defineConfig } from 'astro/config';

// Finnish is the source language and is served without a prefix (/),
// Swedish at /sv/ and English at /en/. Keep this list in sync with
// src/i18n/locales.ts.
export default defineConfig({
  output: 'static',
  i18n: {
    locales: ['fi', 'sv', 'en'],
    defaultLocale: 'fi',
    routing: { prefixDefaultLocale: false },
  },
});
