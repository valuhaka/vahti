import type { Dictionary } from './fi.ts';

/** Swedish UI strings. Keys follow fi.ts. */
export const sv: Dictionary = {
  site: {
    name: 'Vahti',
    tagline: 'Hur ledamöterna röstar i kommuner och välfärdsområden',
  },
  nav: {
    skipToContent: 'Hoppa till innehållet',
    language: 'Språk',
  },
  home: {
    title: 'Omröstningsresultat',
    intro:
      'Vahti samlar omröstningarna i kommunernas och välfärdsområdenas protokoll och visar hur varje ledamot röstade. Varje resultat länkar till det ursprungliga protokollet.',
  },
  stats: {
    heading: 'Material',
    organisations: 'Organisationer',
    bodies: 'Organ',
    meetings: 'Sammanträden',
    documents: 'Dokument',
  },
  votes: {
    heading: 'Senaste omröstningar',
    empty: 'Inga omröstningsresultat har publicerats ännu.',
    noDatabase: 'Ingen anslutning till databasen, så resultaten kan inte visas.',
    date: 'Datum',
    body: 'Organ',
    question: 'Ärende',
    yes: 'Ja',
    no: 'Nej',
    blank: 'Blankt',
    absent: 'Frånvarande',
    source: 'Protokoll',
  },
  footer: {
    sources: 'Uppgifterna bygger på kommunernas och välfärdsområdenas offentliga protokoll.',
  },
};
