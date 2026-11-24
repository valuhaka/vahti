/**
 * The three levels of government the site covers, in display order:
 * Eduskunta (parliament), hyvinvointialueet (wellbeing services counties) and
 * kunnat (municipalities).
 *
 * A region (one organisation row) belongs to a level through
 * `organisation.kind`, which the pipeline sets from `org_kind` in
 * pipeline/config/sources.yaml. To add a kind, map it here.
 */
export const LEVELS = ['parliament', 'county', 'municipality'] as const;
export type Level = (typeof LEVELS)[number];

/** organisation.kind -> level. Kinds not listed here are not shown under any level. */
const LEVEL_OF_KIND: Record<string, Level> = {
  parliament: 'parliament',
  county: 'county',
  municipality: 'municipality',
};

export function levelOf(kind: string): Level | null {
  return LEVEL_OF_KIND[kind] ?? null;
}

/**
 * URL segment of a level page, the same in every language: /hyvinvointialueet/,
 * /sv/hyvinvointialueet/. Parliament keeps /parliament/ because /eduskunta/ is
 * the Eduskunta organisation's own region page.
 */
export const LEVEL_SEGMENT: Record<Level, string> = {
  parliament: 'parliament',
  county: 'hyvinvointialueet',
  municipality: 'kunnat',
};

/** The English segments the level pages had before; scripts/build.ts redirects them. */
export const OLD_LEVEL_SEGMENT: Record<Level, string> = {
  parliament: 'parliament',
  county: 'wellbeing-counties',
  municipality: 'municipalities',
};
