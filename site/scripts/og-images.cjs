/**
 * Makes the link preview images, static/og/lander-{fi,sv,en}.png: a 1200×630
 * screenshot of each language's front page on the live site. Commit them.
 *
 *   NODE_PATH=$(npm root -g) node scripts/og-images.cjs [origin]
 *
 * Needs Playwright with Chromium (not a dependency of the site; any global
 * install will do). The page is laid out a little wider than 1200 px and
 * scaled down, so the five cards fit in the 1.91:1 frame. When Wikimedia
 * Commons cannot be reached, the seating plan image is replaced by the
 * site's own Eduskunta hall figure from the Parties page, which shows the
 * same seats. PNG keeps the flat page crisp at about 70 KB, well under the
 * ~300 KB WhatsApp accepts.
 */
const { chromium } = require('playwright');
const { join } = require('node:path');

const ORIGIN = process.argv[2] ?? 'https://havain.org';
const OUT = join(__dirname, '..', 'static', 'og');
// Layout width per language: English's longer card titles wrap, so it gets more room.
const WIDTH = { fi: 1260, sv: 1260, en: 1340 };

(async () => {
  const browser = await chromium.launch();
  const hallPage = await browser.newPage();
  await hallPage.goto(`${ORIGIN}/party/`, { waitUntil: 'networkidle' });
  const hall = (await hallPage.$eval('svg[aria-labelledby="hall-title"]', (s) => s.outerHTML)).replace(
    '<svg',
    '<svg xmlns="http://www.w3.org/2000/svg"',
  );
  for (const [locale, width] of Object.entries(WIDTH)) {
    const context = await browser.newContext({
      viewport: { width, height: Math.round((width * 630) / 1200) },
      deviceScaleFactor: 1200 / width,
      colorScheme: 'light',
    });
    const page = await context.newPage();
    await page.route('https://upload.wikimedia.org/**', async (route) => {
      try {
        await route.fulfill({ response: await route.fetch() });
      } catch {
        await route.fulfill({ contentType: 'image/svg+xml', body: hall });
      }
    });
    await page.goto(`${ORIGIN}${locale === 'fi' ? '/' : `/${locale}/`}`, { waitUntil: 'networkidle' });
    await page.screenshot({ path: join(OUT, `lander-${locale}.png`) });
    await context.close();
    console.log(`static/og/lander-${locale}.png`);
  }
  await browser.close();
})();
