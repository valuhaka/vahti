/**
 * Makes the link preview images, static/og/lander-{fi,sv,en}.png: a 1200×630
 * screenshot of each language's front page on the live site. Commit them.
 *
 *   NODE_PATH=$(npm root -g) node scripts/og-images.cjs [origin]
 *
 * The origin defaults to the live site, [tool.vahtija] site in pyproject.toml.
 *
 * Needs Playwright with Chromium (not a dependency of the site; any global
 * install will do). The page is laid out a little wider than 1200 px and
 * scaled down, so the five cards fit in the 1.91:1 frame. PNG keeps the flat page crisp at about 70 KB, well under the
 * ~300 KB WhatsApp accepts.
 */
const { chromium } = require('playwright');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const ORIGIN =
  process.argv[2] ??
  /^site\s*=\s*"([^"]+)"/m.exec(readFileSync(join(__dirname, '..', '..', 'pyproject.toml'), 'utf8').split('[tool.vahtija]')[1] ?? '')?.[1];
if (!ORIGIN) throw new Error('No origin given and no [tool.vahtija] site in pyproject.toml');
const OUT = join(__dirname, '..', 'static', 'og');
// Layout width per language: English's longer card titles wrap, so it gets more room.
const WIDTH = { fi: 1260, sv: 1260, en: 1340 };

(async () => {
  const browser = await chromium.launch();
  for (const [locale, width] of Object.entries(WIDTH)) {
    const context = await browser.newContext({
      viewport: { width, height: Math.round((width * 630) / 1200) },
      deviceScaleFactor: 1200 / width,
      colorScheme: 'light',
    });
    const page = await context.newPage();
    await page.goto(`${ORIGIN}${locale === 'fi' ? '/' : `/${locale}/`}`, { waitUntil: 'networkidle' });
    await page.screenshot({ path: join(OUT, `lander-${locale}.png`) });
    await context.close();
    console.log(`static/og/lander-${locale}.png`);
  }
  await browser.close();
})();
