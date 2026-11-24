import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import { PLATFORM_NAMES, SOURCES_FILE, type CountySource, type SourceStatus } from '../sources.ts';
import type { Manifest } from '../dumps.ts';
import { html, raw, type SafeHtml } from './html.ts';
import { REPOSITORY, aboutPath, layout, regionPath } from './layout.ts';

export interface AboutData {
  /** The wellbeing-county rows of sources.yaml; null when the file was not found. */
  counties: readonly CountySource[] | null;
  /** Meetings stored per organisation slug; null when no database was reachable. */
  meetings: ReadonlyMap<string, number> | null;
  /** Organisation slugs that have a region page. */
  regions: ReadonlySet<string>;
  /** The open data files written by this build (src/dumps.ts); null or absent without data. */
  dumps?: Manifest | null;
}

/** File size for people: 3.4 MB, 120 kB. */
function fileSize(bytes: number, locale: Locale): string {
  return bytes >= 1024 * 1024
    ? `${formatNumber(Math.round((bytes / 1024 / 1024) * 10) / 10, locale)} MB`
    : `${formatNumber(Math.max(1, Math.round(bytes / 1024)), locale)} kB`;
}

/** The open data files, linked, with their size. */
function dataSection(manifest: Manifest, locale: Locale): SafeHtml {
  const a = getDictionary(locale).about;
  const [before, after] = a.dataFormats.split('{index}');
  const files = manifest.files.filter((f) => !f.omitted);
  return html`<section id="data" class="prose" aria-labelledby="data-heading">
<h2 id="data-heading">${a.dataHeading}</h2>
<p>${a.data}</p>
<ul class="data-files">
${files.map(
  (f) => html`<li><a href="/data/${f.path}" download><code>${f.path}</code></a> <span class="muted">${
    f.rows === null ? '' : `${formatNumber(f.rows, locale)} ${a.dataRows}, `
  }${fileSize(f.bytes, locale)}</span></li>
`,
)}</ul>
<p class="muted">${before}<a href="/data/index.json"><code>index.json</code></a>${after ?? ''}</p>
</section>
`;
}

/** The host (and port) of a URL, for a short link text. */
function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function statusText(status: SourceStatus, locale: Locale): string {
  const t = getDictionary(locale).about;
  return { collected: t.collected, robots: t.robots, unsupported: t.unsupported, disabled: t.disabled }[status];
}

function sourcesTable(data: AboutData, counties: readonly CountySource[], locale: Locale): SafeHtml {
  const t = getDictionary(locale).about;
  return html`<div class="scroll">
<table class="sortable sources-table">
<thead>
<tr>
<th scope="col" data-type="text">${t.county}</th>
<th scope="col" data-type="text">${t.platform}</th>
<th scope="col" data-type="text">${t.source}</th>
<th scope="col" data-type="text">${t.since}</th>
${data.meetings && html`<th scope="col" class="num" data-type="number">${t.meetings}</th>\n`}<th scope="col" data-type="text">${t.status}</th>
</tr>
</thead>
<tbody>
${counties.map((c) => {
  const name = localisedName({ name_fi: c.name_fi, name_sv: c.name_sv }, locale);
  const count = data.meetings?.get(c.org) ?? 0;
  return html`<tr${c.status === 'collected' ? '' : raw(' class="off"')}>
<td>${data.regions.has(c.org) ? html`<a href="${regionPath(locale, c.org)}">${name}</a>` : name}</td>
<td>${PLATFORM_NAMES[c.platform] ?? c.platform}</td>
<td><a href="${c.url}" rel="external">${host(c.url)}</a></td>
<td data-sort="${c.since ?? ''}">${c.since ? formatDate(c.since, locale) : ''}</td>
${data.meetings && html`<td class="num" data-sort="${count}">${formatNumber(count, locale)}</td>\n`}<td>${statusText(c.status, locale)}</td>
</tr>
`;
})}</tbody>
</table>
</div>`;
}

/** How the data is fetched, and where each wellbeing county's comes from. */
export function renderAbout(locale: Locale, data: AboutData): string {
  const t = getDictionary(locale);
  const a = t.about;
  const fileLink = html`<a href="${REPOSITORY}/blob/master/${SOURCES_FILE}" rel="external"><code>${SOURCES_FILE}</code></a>`;
  const [before, after] = a.tableNote.split('{file}');
  const body = html`<h1>${a.title}</h1>
<section class="prose" aria-labelledby="about-intro">
<p id="about-intro" class="lead">${a.intro}</p>
<h2>${a.sourcesHeading}</h2>
<p>${a.parliament}</p>
<p>${a.councils}</p>
<p>${a.elections}</p>
<h2>${a.extractionHeading}</h2>
<p>${a.extraction}</p>
<p>${a.checks}</p>
<h2>${a.politeHeading}</h2>
<p>${a.polite}</p>
</section>
${
  data.counties &&
  html`<section id="sources" aria-labelledby="sources-heading">
<h2 id="sources-heading">${a.countiesHeading}</h2>
${sourcesTable(data, data.counties, locale)}
<p class="muted table-note">${before}${fileLink}${after ?? ''}</p>
</section>
`
}${data.dumps && dataSection(data.dumps, locale)}<section class="prose" aria-labelledby="code-heading">
<h2 id="code-heading">${a.codeHeading}</h2>
<p>${a.code} <a href="${REPOSITORY}" rel="external">github.com/valuhaka/vahti</a></p>
</section>`;
  return layout({
    locale,
    title: a.title,
    body,
    scripts: data.counties ? ['table-sort'] : [],
    breadcrumbs: [{ href: '', label: t.nav.about }],
    pathFor: aboutPath,
  });
}
