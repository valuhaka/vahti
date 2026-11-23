import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LOCALES, dictionaries, formatDate, formatNumber, getDictionary, localisedName } from '../src/i18n/index.ts';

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
    assert.deepEqual([...LOCALES], ['fi', 'sv', 'en']);
  });

  for (const locale of LOCALES) {
    it(`${locale} has exactly the Finnish keys`, () => {
      assert.deepEqual(keys(dictionaries[locale]).sort(), keys(dictionaries.fi).sort());
    });

    it(`${locale} has no empty strings`, () => {
      assert.ok(leaves(dictionaries[locale]).every((s) => s.trim().length > 0));
    });
  }

  it('falls back to Finnish for unknown locales', () => {
    assert.equal(getDictionary('se'), dictionaries.fi);
  });
});

describe('helpers', () => {
  it('uses the Swedish name only for sv, and falls back to Finnish', () => {
    const row = { name_fi: 'Aluevaltuusto', name_sv: 'Välfärdsområdesfullmäktige' };
    assert.equal(localisedName(row, 'fi'), 'Aluevaltuusto');
    assert.equal(localisedName(row, 'sv'), 'Välfärdsområdesfullmäktige');
    // English translates the known body names and keeps proper names in Finnish.
    assert.equal(localisedName(row, 'en'), 'Regional council');
    assert.equal(localisedName({ name_fi: 'Täysistunto', name_sv: 'Plenum' }, 'en'), 'Plenary session');
    assert.equal(localisedName({ name_fi: 'Pirkanmaan hyvinvointialue' }, 'en'), 'Pirkanmaan hyvinvointialue');
    assert.equal(localisedName({ name_fi: 'Aluevaltuusto', name_sv: null }, 'sv'), 'Aluevaltuusto');
  });

  it('formats the same date and number again after many calls', () => {
    for (let i = 0; i < 1000; i++) formatDate('2026-11-02', 'fi');
    assert.equal(formatDate('2026-11-02', 'fi'), '2.11.2026');
    assert.equal(formatNumber(2797, 'fi'), '2\u00a0797');
  });

  it('formats dates per locale', () => {
    assert.match(formatDate('2025-11-03', 'fi'), /3\.11\.2025/);
    assert.match(formatDate('2025-11-03', 'en'), /3 Nov 2025/);
  });
});
