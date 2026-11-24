/**
 * Downloads the front page's Wikimedia Commons images (src/render/landing.ts
 * COMMONS_IMAGES) into static/lander/, so the site serves its own copies and
 * visitors' browsers need not contact Wikimedia. Run once and commit:
 *
 *   make site images
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMMONS_IMAGES } from '../src/render/landing.ts';

const DIR = fileURLToPath(new URL('../static/lander/', import.meta.url));

await mkdir(DIR, { recursive: true });
for (const { file, url } of Object.values(COMMONS_IMAGES)) {
  // Wikimedia asks automated clients for a descriptive User-Agent.
  const res = await fetch(url, { headers: { 'User-Agent': 'vahti-site-build (https://github.com/valuhaka/vahti)' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const body = Buffer.from(await res.arrayBuffer());
  await writeFile(join(DIR, file), body);
  console.log(`${file}: ${Math.round(body.length / 1024)} kB from ${url}`);
}
