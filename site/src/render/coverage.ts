/**
 * The coverage timeline on the About page (src/coverage.ts), as inline SVG:
 * years along the bottom, one row per level, elections as vertical lines.
 * A row is solid where every region of its level has data and dashed where
 * only some do. Drawn twice, wide and narrow, and CSS shows the one that fits.
 */
import type { Coverage, CoverageRow } from '../coverage.ts';
import { formatDate, getDictionary, type Locale } from '../i18n/index.ts';
import { html, type SafeHtml } from './html.ts';

const fix = (n: number): string => (Math.round(n * 10) / 10).toString();
const dayMs = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

/** Rough width of a 12 px label in Source Sans 3, for placing election labels. */
const labelWidth = (text: string): number => text.length * 6 + 4;

const LANE = 16;
const ROW = 42;
const AXIS = 24;

function rowLabel(row: CoverageRow, rows: readonly CoverageRow[], locale: Locale): string {
  const t = getDictionary(locale);
  const boards = rows.some((r) => r.level === row.level && r.body === 'board');
  // With boards, name both rows by body: Aluevaltuustot and Aluehallitukset, Kunnanvaltuustot and Kunnanhallitukset.
  if (!boards) return t.levels[row.level].name;
  return (t.about.inventory.groups as Record<string, string>)[`${row.level}:${row.body}`] ?? t.levels[row.level].name;
}

function countText(row: CoverageRow, locale: Locale): string | null {
  const counts = getDictionary(locale).about.coverageCount as Record<string, string>;
  const template = counts[row.level];
  if (!template || row.expected === null || row.segments.length === 0) return null;
  if (row.covered >= row.expected && row.segments.every((s) => s.full)) return null;
  return template.replace('{n}', String(row.covered)).replace('{total}', String(row.expected));
}

function timeline(coverage: Coverage, locale: Locale, width: number, id: string): SafeHtml {
  const t = getDictionary(locale);
  const x0 = dayMs(coverage.start);
  const x1 = dayMs(coverage.end);
  const x = (iso: string): number => ((dayMs(iso) - x0) / (x1 - x0)) * width;

  // Election labels: in lanes from the top, the next lane down when one would overlap.
  const laneEnds: number[] = [];
  const labels = coverage.elections.map((e) => {
    const text = t.about.electionNames[e.kind];
    const at = x(e.date);
    const w = labelWidth(text);
    const right = at + 4 + w <= width;
    const [left, end] = right ? [at, at + 4 + w] : [at - 4 - w, at];
    let lane = laneEnds.findIndex((laneEnd) => laneEnd + 8 <= left);
    if (lane === -1) lane = laneEnds.push(end) - 1;
    else laneEnds[lane] = end;
    return { e, text, at, right, lane };
  });
  const top = laneEnds.length * LANE + 6;
  const rowsBottom = top + coverage.rows.length * ROW;
  const height = rowsBottom + AXIS;

  const years: number[] = [];
  for (let y = Number(coverage.start.slice(0, 4)); y < Number(coverage.end.slice(0, 4)); y++) years.push(y);
  const yearStep = width / years.length < 34 ? 2 : 1;

  const grid = years.map((y) => {
    const gx = fix(x(`${y}-01-01`));
    return html`<line class="cov-year" x1="${gx}" x2="${gx}" y1="${top}" y2="${rowsBottom}"></line>`;
  });
  const yearLabels = years
    .filter((y, i) => i % yearStep === 0)
    .map((y) => html`<text class="cov-axis" x="${fix((x(`${y}-01-01`) + x(`${y + 1}-01-01`)) / 2)}" y="${rowsBottom + 17}" text-anchor="middle">${y}</text>`);

  const elections = labels.map(({ e, text, at, right, lane }) => {
    const y = lane * LANE + 12;
    return html`<g class="cov-election"><title>${text} ${formatDate(e.date, locale)}</title>
<line x1="${fix(at)}" x2="${fix(at)}" y1="${y - 10}" y2="${rowsBottom}"></line>
<text x="${fix(right ? at + 4 : at - 4)}" y="${y}"${right ? '' : html` text-anchor="end"`}>${text}</text></g>`;
  });

  const rows = coverage.rows.map((row, i) => {
    const y = top + i * ROW;
    const count = countText(row, locale);
    const label = html`<text class="cov-label" x="0" y="${y + 16}">${rowLabel(row, coverage.rows, locale)}${
      count ? html`<tspan class="cov-count" dx="8">${count}</tspan>` : ''
    }${row.segments.length === 0 ? html`<tspan class="cov-count" dx="8">${t.about.coverageNotYet}</tspan>` : ''}</text>`;
    const ly = fix(y + 29);
    const segments = row.segments.map((s) => {
      const tip = `${row.expected !== null && row.expected > 1 ? `${s.regions}/${row.expected}: ` : ''}${formatDate(s.from, locale)} – ${formatDate(s.to, locale)}`;
      return html`<line class="cov-bar${s.full ? '' : ' partial'}" x1="${fix(x(s.from))}" x2="${fix(Math.max(x(s.to), x(s.from) + 2))}" y1="${ly}" y2="${ly}"><title>${tip}</title></line>`;
    });
    return html`<g>${label}${segments}</g>`;
  });

  return html`<svg class="coverage-chart ${id}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="${id}-title">
<title id="${id}-title">${t.about.coverageHeading}</title>
${grid}
<line class="cov-axis-line" x1="0" x2="${width}" y1="${rowsBottom}" y2="${rowsBottom}"></line>
${yearLabels}
${elections}
${rows}
</svg>`;
}

/** The timeline in a figure: a wide drawing and a narrow one for phones. */
export function coverageFigure(coverage: Coverage, locale: Locale): SafeHtml {
  return html`<figure class="coverage">
${timeline(coverage, locale, 720, 'cov-wide')}
${timeline(coverage, locale, 340, 'cov-narrow')}
</figure>`;
}
