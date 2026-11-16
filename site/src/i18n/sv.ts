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
    main: 'Huvudmeny',
    meetings: 'Sammanträden',
  },
  theme: {
    toDark: 'Mörkt läge',
    toLight: 'Ljust läge',
  },
  region: {
    label: 'Område',
    all: 'Alla områden',
  },
  levels: {
    label: 'Nivå',
    comingSoon: 'kommer',
    empty: 'Uppgifter för den här nivån har inte samlats in ännu. De läggs till senare.',
    parliament: { name: 'Riksdagen', all: 'Hela riksdagen' },
    county: { name: 'Välfärdsområden', all: 'Alla välfärdsområden' },
    municipality: { name: 'Kommuner', all: 'Alla kommuner' },
  },
  home: {
    title: 'Omröstningsresultat',
    intro:
      'Vahti samlar omröstningarna i kommunernas och välfärdsområdenas protokoll och visar hur varje ledamot röstade. Varje resultat länkar till det ursprungliga protokollet.',
  },
  stats: {
    heading: 'Siffror',
    meetings: 'Sammanträden',
    agendaItems: 'Ärenden (§)',
    voteCandidates: 'Möjliga omröstningar',
  },
  meetings: {
    heading: 'Sammanträden',
    intro:
      'Protokollet från varje sammanträde är uppdelat i ärenden (§). Ärenden som markerats utifrån sökord kan innehålla en omröstning; de har ännu inte granskats.',
    empty: 'Inga sammanträden har samlats in ännu.',
    date: 'Datum',
    body: 'Organ',
    items: 'Ärenden',
    candidates: 'Möjliga omröstningar',
    statusMinutes: 'Protokoll',
    statusUnchecked: 'Ojusterat protokoll',
    statusAgenda: 'Föredragningslista',
  },
  meeting: {
    title: 'Sammanträde',
    back: 'Alla sammanträden',
    source: 'Sammanträdet på utgivarens webbplats',
    itemsHeading: 'Ärenden',
    noItems: 'Protokollet har ännu inte delats upp i ärenden.',
    candidate: 'Möjlig omröstning',
    candidateNote: 'Markerat automatiskt utifrån sökord, inte granskat.',
    terms: 'Sökord',
    itemPage: 'Ärendets sida',
    minutesPage: 'Protokoll, sida',
    fromMinutes: 'Utdraget ur protokollets PDF-fil',
    showText: 'Text',
    onlyCandidates: 'Visa bara möjliga omröstningar',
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
