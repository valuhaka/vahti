import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { clip, fullVoteName, shortVoteName } from '../src/render/vote-name.ts';

const HE = 'Hallituksen esitys eduskunnalle';

describe('vote names', () => {
  it('drops the section number and keeps the first of joined titles', () => {
    assert.equal(fullVoteName('§ 112 Talousarvio 2027'), 'Talousarvio 2027');
    assert.equal(fullVoteName('§ 3.2 Pääluokka 26'), 'Pääluokka 26');
    assert.equal(fullVoteName('Lakialoite A  |  Toinen aloite'), 'Lakialoite A');
  });

  it('leaves short titles as they are', () => {
    assert.equal(shortVoteName('§ 114 Kuntouttavan päivätoiminnan asiakasmaksut'), 'Kuntouttavan päivätoiminnan asiakasmaksut');
    assert.equal(shortVoteName('Välikysymys sairaaloiden alasajosta'), 'Välikysymys sairaaloiden alasajosta');
  });

  it('names a bill by the law and what it does to it', () => {
    const cases: [string, string][] = [
      [`${HE} laiksi alkoholilain muuttamisesta`, 'Alkoholilain muutos'],
      [`${HE} laiksi sairausvakuutuslain 2 ja 3 luvun muuttamisesta`, 'Sairausvakuutuslain 2 ja 3 luvun muutos'],
      [`${HE} laiksi kotoutumisen edistämisestä annetun lain muuttamisesta ja siihen liittyviksi laeiksi`, 'Kotoutumisen edistämisestä annetun lain muutos ym.'],
      [`${HE} laeiksi kirjanpitolain ja tilintarkastuslain muuttamisesta`, 'Kirjanpitolain ja tilintarkastuslain muutos'],
      [`${HE} laeiksi leipomotyölain 5 §:n kumoamisesta ja työntekijöiden lähettämisestä annetun lain muuttamisesta`, 'Leipomotyölain 5 §:n kumoaminen ym.'],
      [`${HE} laeiksi yliopistolain ja ammattikorkeakoululain väliaikaisesta muuttamisesta`, 'Yliopistolain ja ammattikorkeakoululain väliaikainen muutos'],
      [`${HE} laeiksi työehtosopimuslain ja työriitojen sovittelusta annetun lain muuttamisesta`, 'Työehtosopimuslain ym. muutos'],
      [`${HE} laeiksi lastensuojelulain sekä varhaiskasvatuslain 6 ja 60 §:n muuttamisesta`, 'Lastensuojelulain ym. muutos'],
    ];
    for (const [title, name] of cases) assert.equal(shortVoteName(title), name);
  });

  it('names budgets, new laws and legislation packages', () => {
    assert.equal(shortVoteName(`${HE} vuoden 2025 lisätalousarvioksi`), 'Vuoden 2025 lisätalousarvio');
    assert.equal(shortVoteName(`${HE} päästökauppalaiksi sekä laiksi biopolttoaineista`), 'Päästökauppalaki ym.');
    assert.equal(shortVoteName(`${HE} yleistukea koskevaksi lainsäädännöksi`), 'Yleistukea koskeva lainsäädäntö');
    assert.equal(shortVoteName(`${HE} laiksi fossiilisen polttoaineen jakelun päästökaupasta`), 'Laki fossiilisen polttoaineen jakelun päästökaupasta');
    assert.equal(shortVoteName(`${HE} laeiksi vuoden 2025 tuloveroasteikosta ja tuloverolain muuttamisesta`), 'Laki vuoden 2025 tuloveroasteikosta ym.');
  });

  it('cuts long names at a word with an ellipsis', () => {
    const name = clip('sana '.repeat(30).trim());
    assert.ok(name.length <= 80);
    assert.match(name, /sana…$/);
  });
});
