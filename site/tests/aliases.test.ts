import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fold, matches } from '../src/client/fold.ts';
import { otherNames, regionNames, SAMI_NAMES } from '../src/aliases.ts';

test('folding drops accents and spells out the letters that do not decompose', () => {
  assert.equal(fold('Häkkinen Åbo Öberg'), 'hakkinen abo oberg');
  assert.equal(fold('Soađegilli'), 'soadegilli');
  assert.equal(fold('Uʹccjuuʹǩ'), 'uccjuuk');
  assert.equal(fold('Suäʹđjel'), 'suadjel');
  assert.equal(fold('ŋ ŧ ž č š ø æ ß'), 'n t z c s o ae ss');
});

test('a query matches by any name, folded, word by word', () => {
  const sodankyla = regionNames({ slug: 'sodankyla', name_fi: 'Sodankylä', name_sv: 'Sodankylä' }).join(' ');
  assert.ok(matches(sodankyla, 'soadegilli'));
  assert.ok(matches(sodankyla, 'Soađegilli'));
  assert.ok(matches(sodankyla, 'sodankyla'));
  assert.ok(!matches(sodankyla, 'inari'));
  const helsinki = { slug: 'helsinki', name_fi: 'Helsinki', name_sv: 'Helsingfors' };
  assert.deepEqual(otherNames(helsinki, 'Helsingfors'), ['Helsinki']);
  assert.deepEqual(otherNames(helsinki, 'Helsinki'), ['Helsingfors']);
  assert.ok(matches(`Välfärdsområdet Birkaland Pirkanmaan hyvinvointialue`, 'pirkanmaa'));
});

test('the Sami homeland municipalities have their Sami names', () => {
  assert.deepEqual(Object.keys(SAMI_NAMES).sort(), ['enontekio', 'inari', 'sodankyla', 'utsjoki']);
  assert.deepEqual(regionNames({ slug: 'inari', name_fi: 'Inari', name_sv: 'Enare' }), ['Inari', 'Enare', 'Anár', 'Aanaar', 'Âʹvvel']);
});
