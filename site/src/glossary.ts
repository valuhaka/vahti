/**
 * The words of meeting procedure that a reader without training trips on
 * ("mietintö", "vastalause", "toivomusponsi"), each with a one-sentence
 * explanation in every language. The vote page marks the first time each
 * appears and shows the explanation on hover or tap (src/render/vote-page.ts).
 *
 * The words are matched in Finnish only: the questions and titles come from
 * the minutes as written, in Finnish, whatever the page's language.
 */
import type { Locale } from './i18n/index.ts';
import { html, type SafeHtml } from './render/html.ts';

export interface Term {
  key: string;
  /** Matches the word in any of its forms; tried case-insensitively. */
  pattern: RegExp;
  explain: Record<Locale, string>;
}

export const TERMS: readonly Term[] = [
  {
    key: 'kasittelyn-pohja',
    pattern: /käsittelyn pohja\p{L}*/iu,
    explain: {
      fi: 'Äänestys siitä, kumpaa tekstiä, yleensä valiokunnan mietintöä vai vastalausetta, käsittely seuraa.',
      sv: 'Omröstning om vilken text, oftast utskottets betänkande eller reservationen, behandlingen ska följa.',
      en: 'A vote on which text, usually the committee report or the dissent, the rest of the debate follows.',
    },
  },
  {
    key: 'mietinto',
    pattern: /(?<!\p{L})mietin(?:tö|nö)\p{L}*/iu,
    explain: {
      fi: 'Valiokunnan kirjallinen kanta asiaan. Eduskunta äänestää yleensä mietinnön ja muiden ehdotusten välillä.',
      sv: 'Betänkande: utskottets skriftliga ställningstagande. Riksdagen röstar oftast mellan betänkandet och andra förslag.',
      en: "The committee's report: its written position on the matter. Parliament usually votes between the report and other proposals.",
    },
  },
  {
    key: 'vastalause',
    pattern: /(?<!\p{L})vastalau\p{L}*|(?<!\p{L})vl(?!\p{L})/iu,
    explain: {
      fi: 'Valiokunnan vähemmistön, usein opposition, eriävä mielipide. Siinä voi olla oma ehdotus, josta äänestetään. Lyhenne vl.',
      sv: 'Reservation: utskottsminoritetens, ofta oppositionens, avvikande mening, med ett eget förslag som kan tas till omröstning.',
      en: "Dissenting opinion of the committee's minority, often the opposition, with a proposal of its own that can be put to a vote. Short form vl.",
    },
  },
  {
    key: 'lausuma',
    pattern: /(?:monisto)?lausumaehdotu\p{L}*/iu,
    explain: {
      fi: 'Ehdotus eduskunnan lausumaksi: kannanotto tai toive hallitukselle, joka liitetään päätökseen. Se ei muuta lakia.',
      sv: 'Förslag till uttalande: ett ställningstagande eller en uppmaning till regeringen som fogas till beslutet. Det ändrar inte lagen.',
      en: 'Proposed statement: a position or a request to the government attached to the decision. It does not change the law.',
    },
  },
  {
    key: 'ponsi',
    pattern: /(?:toivomus)?pon(?:si|ne|nen|tta|nes)\p{L}*/iu,
    explain: {
      fi: 'Toivomusponsi: valtuuston toive, joka liitetään päätökseen. Se ei sido, mutta siihen odotetaan vastausta.',
      sv: 'Kläm: ett önskemål som fullmäktige fogar till beslutet. Den är inte bindande, men ett svar väntas.',
      en: 'A non-binding wish the council attaches to its decision. It does not bind anyone, but a response is expected.',
    },
  },
  {
    key: 'palautus',
    pattern: /palautusehdotu\p{L}*|palauttamis\p{L}*|pöydällepan\p{L}*|pöydälle\p{L}*/iu,
    explain: {
      fi: 'Ehdotus, ettei asiasta päätetä nyt: se palautetaan valmisteluun tai pannaan pöydälle seuraavaan kokoukseen.',
      sv: 'Förslag att inte avgöra ärendet nu: det återremitteras till beredning eller bordläggs till nästa möte.',
      en: 'A motion not to decide now: the matter goes back for more preparation, or is tabled until the next meeting.',
    },
  },
  {
    key: 'pohjaesitys',
    pattern: /pohja(?:esity|ehdotu)\p{L}*|päätös(?:esity|ehdotu)\p{L}*|esittelijän ehdotu\p{L}*/iu,
    explain: {
      fi: 'Asian valmistelleen hallituksen tai viranhaltijan ehdotus, josta kokous lähtee liikkeelle. Muut ehdotukset äänestetään sitä vastaan.',
      sv: 'Grundförslaget från den som berett ärendet. Mötet utgår från det, och andra förslag ställs mot det.',
      en: 'The base proposal from the board or official who prepared the matter. The meeting starts from it, and other proposals are voted against it.',
    },
  },
  {
    key: 'luottamus',
    pattern: /(?<!\p{L})(?:epä)?luottamus(?:lau|äänes)\p{L}*/iu,
    explain: {
      fi: 'Äänestys siitä, nauttiiko hallitus eduskunnan luottamusta. Hallituspuolueet äänestävät luottamuksen puolesta.',
      sv: 'Omröstning om huruvida regeringen har riksdagens förtroende. Regeringspartierna röstar för förtroende.',
      en: 'A vote on whether the government has the confidence of Parliament. The governing parties vote for confidence.',
    },
  },
  {
    key: 'valikysymys',
    pattern: /välikysymy\p{L}*/iu,
    explain: {
      fi: 'Opposition kysymys hallitukselle. Keskustelun jälkeen äänestetään hallituksen luottamuksesta.',
      sv: 'Interpellation: oppositionens fråga till regeringen. Efter debatten röstar riksdagen om förtroende.',
      en: "Interpellation: the opposition's question to the government, followed by a vote of confidence.",
    },
  },
  {
    key: 'kansalaisaloite',
    pattern: /kansalaisaloit\p{L}*/iu,
    explain: {
      fi: 'Vähintään 50 000 äänioikeutetun allekirjoittama ehdotus, jonka eduskunta käsittelee kuin edustajien aloitteen.',
      sv: 'Medborgarinitiativ: ett förslag med minst 50 000 röstberättigades underskrifter, som riksdagen behandlar.',
      en: "Citizens' initiative: a proposal signed by at least 50,000 voters, which Parliament must take up.",
    },
  },
  {
    key: 'valtuustoaloite',
    pattern: /valtuustoaloit\p{L}*/iu,
    explain: {
      fi: 'Valtuutettujen tekemä ehdotus. Hallitus valmistelee siihen vastauksen, jonka valtuusto yleensä merkitsee tiedoksi.',
      sv: 'Fullmäktigemotion: ledamöternas förslag. Styrelsen bereder ett svar, som fullmäktige oftast antecknar för kännedom.',
      en: 'A motion by council members. The board prepares a reply, which the council usually just notes.',
    },
  },
  {
    key: 'tiedoksi',
    pattern: /merki(?:tä|tsee|tsi|ttiin)\p{L}* tiedoksi/iu,
    explain: {
      fi: 'Valtuusto on käsitellyt asian, mutta ei tee siitä päätöstä eikä ota siihen kantaa.',
      sv: 'Antecknas för kännedom: ärendet har behandlats, men inget beslut fattas och ingen ståndpunkt tas.',
      en: 'Noted: the matter has been dealt with, but nothing is decided and no position is taken.',
    },
  },
];

/**
 * `text` with the first appearance of each glossary word on the page marked
 * as a <dfn> carrying its explanation. `seen` holds the words already marked
 * higher up, and gets the new ones.
 */
export function withTerms(text: string, locale: Locale, seen: Set<string>): SafeHtml {
  const parts: (SafeHtml | string)[] = [];
  let rest = text;
  for (;;) {
    let best: { term: Term; index: number; length: number } | null = null;
    for (const term of TERMS) {
      if (seen.has(term.key)) continue;
      const m = term.pattern.exec(rest);
      if (m && (best === null || m.index < best.index)) best = { term, index: m.index, length: m[0].length };
    }
    if (!best) break;
    seen.add(best.term.key);
    const word = rest.slice(best.index, best.index + best.length);
    parts.push(
      rest.slice(0, best.index),
      html`<dfn class="term" tabindex="0" data-tip="${best.term.explain[locale]}">${word}</dfn>`,
    );
    rest = rest.slice(best.index + best.length);
  }
  parts.push(rest);
  return html`${parts}`;
}
