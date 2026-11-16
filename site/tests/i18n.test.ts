import { describe, expect, it } from 'vitest';
import { LOCALES, dictionaries, formatDate, getDictionary, localisedName } from '../src/i18n';

/** Every leaf path of a nested string dictionary, e.g. "votes.yes". */
function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'string' ? [prefix + k] : keys(v as object, `${prefix}${k}.`),
  );
}

function leaves(obj: object): string[] {
  return Object.values(obj).flatMap((v) => (typeof v === 'string' ? [v] : leaves(v as object)));
}

describe('dictionaries', () => {
  it('are ordered fi, sv, en', () => {
    expect(LOCALES).toEqual(['fi', 'sv', 'en']);
  });

  it.each(LOCALES)('%s has exactly the Finnish keys', (locale) => {
    expect(keys(dictionaries[locale]).sort()).toEqual(keys(dictionaries.fi).sort());
  });

  it.each(LOCALES)('%s has no empty strings', (locale) => {
    expect(leaves(dictionaries[locale]).every((s) => s.trim().length > 0)).toBe(true);
  });

  it('falls back to Finnish for unknown locales', () => {
    expect(getDictionary('se')).toBe(dictionaries.fi);
  });
});

describe('helpers', () => {
  it('uses the Swedish name only for sv, and falls back to Finnish', () => {
    const row = { name_fi: 'Aluevaltuusto', name_sv: 'Välfärdsområdesfullmäktige' };
    expect(localisedName(row, 'fi')).toBe('Aluevaltuusto');
    expect(localisedName(row, 'sv')).toBe('Välfärdsområdesfullmäktige');
    expect(localisedName(row, 'en')).toBe('Aluevaltuusto');
    expect(localisedName({ name_fi: 'Aluevaltuusto', name_sv: null }, 'sv')).toBe('Aluevaltuusto');
  });

  it('formats dates per locale', () => {
    expect(formatDate('2025-11-03', 'fi')).toMatch(/3\.11\.2025/);
    expect(formatDate('2025-11-03', 'en')).toMatch(/3 Nov 2025/);
  });
});
