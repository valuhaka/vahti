/**
 * Finnish UI strings: the source of truth.
 *
 * Add or change a key here first. `Dictionary` is derived from this object,
 * so `sv.ts` and `en.ts` stop type-checking until they have the same keys.
 */
export const fi = {
  site: {
    name: 'Vahti',
    tagline: 'Miten valtuutetut äänestävät kunnissa ja hyvinvointialueilla',
  },
  nav: {
    skipToContent: 'Siirry sisältöön',
    language: 'Kieli',
    main: 'Päävalikko',
    meetings: 'Kokoukset',
    people: 'Edustajat',
  },
  theme: {
    toDark: 'Yötila',
    toLight: 'Päivätila',
  },
  region: {
    label: 'Alue',
    all: 'Kaikki alueet',
  },
  levels: {
    label: 'Taso',
    comingSoon: 'tulossa',
    empty: 'Tämän tason tietoja ei ole vielä kerätty. Ne lisätään myöhemmin.',
    parliament: { name: 'Eduskunta', all: 'Koko eduskunta' },
    county: { name: 'Sote-alueet', all: 'Kaikki sote-alueet' },
    municipality: { name: 'Kunnat', all: 'Kaikki kunnat' },
  },
  home: {
    title: 'Äänestystulokset',
    intro:
      'Vahti kokoaa kuntien ja hyvinvointialueiden pöytäkirjoista äänestykset ja sen, miten kukin valtuutettu äänesti. Jokainen tulos linkittyy alkuperäiseen pöytäkirjaan.',
  },
  parliament: {
    intro:
      'Eduskunnan täysistuntojen äänestykset ja jokaisen kansanedustajan ääni eduskunnan avoimesta datasta. Jokainen tulos linkittyy eduskunnan sivuille.',
    votesIntro:
      'Äänestykset tuodaan eduskunnan avoimesta datasta sellaisinaan: luvut ja nimetyt äänet ovat eduskunnan julkaisemat.',
    meetingsIntro: 'Täysistunnot, joissa äänestettiin, ja kunkin istunnon äänestetyt asiakohdat.',
  },
  notFound: {
    title: 'Sivua ei löytynyt',
    text: 'Osoitteessa ei ole sivua. Se on voinut siirtyä, tai osoitteessa on kirjoitusvirhe.',
    home: 'Etusivulle',
  },
  stats: {
    heading: 'Luvut',
    meetings: 'Kokoukset',
    agendaItems: 'Asiakohdat (§)',
    voteCandidates: 'Mahdolliset äänestykset',
    votes: 'Äänestykset',
  },
  meetings: {
    heading: 'Kokoukset',
    intro:
      'Kunkin kokouksen pöytäkirja on jaettu asiakohtiin (§). Hakusanojen perusteella merkityt kohdat voivat sisältää äänestyksen; niitä ei ole vielä tarkistettu.',
    empty: 'Kokouksia ei ole vielä kerätty.',
    date: 'Päivämäärä',
    body: 'Toimielin',
    items: 'Asiakohdat',
    candidates: 'Mahdolliset äänestykset',
    votes: 'Äänestykset',
    statusMinutes: 'Pöytäkirja',
    statusUnchecked: 'Tarkastamaton pöytäkirja',
    statusAgenda: 'Esityslista',
  },
  meeting: {
    title: 'Kokous',
    back: 'Kaikki kokoukset',
    source: 'Kokous julkaisijan sivulla',
    itemsHeading: 'Asiakohdat',
    noItems: 'Pöytäkirjaa ei ole vielä jaettu asiakohtiin.',
    candidate: 'Mahdollinen äänestys',
    candidateNote: 'Merkitty automaattisesti hakusanojen perusteella, ei tarkistettu.',
    terms: 'Hakusanat',
    itemPage: 'Asian sivu',
    minutesPage: 'Pöytäkirja, sivu',
    fromMinutes: 'Erotettu pöytäkirjan PDF-tiedostosta',
    showText: 'Teksti',
    onlyCandidates: 'Näytä vain mahdolliset äänestykset',
    vote: 'Äänestys',
  },
  person: {
    indexTitle: 'Edustajat',
    indexIntro:
      'Kansanedustajat ja valtuutetut, joiden äänestykset Vahti kokoaa. Lista täydentyy, kun jäsenluettelot tuodaan.',
    mockNote:
      'Malli: tämä sivu on luonnos tulevasta edustajasivusta. Esimerkiksi merkittyjä tietoja ei ole tarkistettu, eikä äänestyksiä ole vielä kerätty.',
    example: 'esimerkki',
    party: 'Puolue',
    contact: 'Yhteystiedot',
    email: 'Sähköposti',
    website: 'Kotisivu',
    seatsHeading: 'Tehtävät',
    body: 'Toimielin',
    role: 'Tehtävä',
    term: 'Kausi',
    constituency: 'Vaalipiiri',
    roles: {
      member: 'Jäsen',
      chair: 'Puheenjohtaja',
      vice_chair: 'Varapuheenjohtaja',
      deputy: 'Varajäsen',
      prime_minister: 'Pääministeri',
      minister: 'Ministeri',
    },
    figures: 'Luvut',
    voteCount: 'Äänestykset',
    attendance: 'Läsnäolo',
    partyLine: 'Puolueen linjassa',
    votesHeading: 'Äänestykset',
    votesIntro:
      'Jokainen äänestys, jossa edustaja oli jäsenenä, ja miten hän äänesti. Kukin rivi linkittyy pöytäkirjaan.',
    votesEmpty: 'Äänestyksiä ei ole vielä kerätty.',
    filter: 'Rajaa äänestyksiä',
    search: 'Hae asiaa',
    allBodies: 'Kaikki toimielimet',
    allChoices: 'Kaikki äänet',
    againstParty: 'Vain puolueen enemmistöstä poikkeavat',
    shown: 'Näytetään',
    date: 'Päivämäärä',
    question: 'Asia',
    choice: 'Ääni',
    outcome: 'Tulos',
    partyMajority: 'Puolueen enemmistö',
    tie: 'Tasan',
  },
  votes: {
    heading: 'Viimeisimmät äänestykset',
    intro: 'Äänestykset poimitaan pöytäkirjoista automaattisesti ja tarkistetaan: nimettyjen äänten on täsmättävä ilmoitettuihin lukuihin, ja lainauksen on löydyttävä pöytäkirjasta. Tarkistuksesta läpi menemättömät on merkitty.',
    meeting: 'Kokous',
    ballots: 'Nimetyt äänet',
    ballotsMissing: 'Pöytäkirjassa ei ole nimettyjä ääniä.',
    needsReview: 'Tarkistettava',
    needsReviewNote: 'Automaattinen tarkistus ei mennyt läpi; tarkista luvut pöytäkirjasta.',
    outcome: 'Tulos',
    tie: 'Tasan',
    quote: 'Pöytäkirjassa',
    extracted: 'Poimittu pöytäkirjasta automaattisesti',
    fromSource: 'Avoimesta datasta',
    problems: 'Tarkistus',
    empty: 'Äänestystuloksia ei ole vielä julkaistu.',
    noDatabase: 'Tietokantaan ei saatu yhteyttä, joten tuloksia ei voida näyttää.',
    date: 'Päivämäärä',
    body: 'Toimielin',
    question: 'Asia',
    yes: 'Jaa',
    no: 'Ei',
    blank: 'Tyhjä',
    absent: 'Poissa',
    source: 'Pöytäkirja',
  },
  footer: {
    sources: 'Tiedot perustuvat kuntien ja hyvinvointialueiden julkisiin pöytäkirjoihin sekä eduskunnan avoimeen dataan.',
  },
} as const;

type Widen<T> = { readonly [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };

/** Shape every translation must match: same keys as `fi`, any string values. */
export type Dictionary = Widen<typeof fi>;
