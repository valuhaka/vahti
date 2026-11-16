import type { Dictionary } from './fi.ts';

/** English UI strings. Keys follow fi.ts. */
export const en: Dictionary = {
  site: {
    name: 'Vahti',
    tagline: 'How representatives vote in municipalities and wellbeing counties',
  },
  nav: {
    skipToContent: 'Skip to content',
    language: 'Language',
    main: 'Main menu',
    meetings: 'Meetings',
  },
  theme: {
    toDark: 'Night mode',
    toLight: 'Day mode',
  },
  region: {
    label: 'Region',
    all: 'All regions',
  },
  levels: {
    label: 'Level',
    comingSoon: 'coming soon',
    empty: 'Data for this level has not been collected yet. It will be added later.',
    parliament: { name: 'Parliament', all: 'All of Parliament' },
    county: { name: 'Wellbeing services counties', all: 'All wellbeing services counties' },
    municipality: { name: 'Municipalities', all: 'All municipalities' },
  },
  home: {
    title: 'Voting results',
    intro:
      'Vahti collects the votes recorded in municipal and wellbeing-county minutes and shows how each representative voted. Every result links to the original minutes.',
  },
  stats: {
    heading: 'Figures',
    meetings: 'Meetings',
    agendaItems: 'Agenda items (§)',
    voteCandidates: 'Possible votes',
  },
  meetings: {
    heading: 'Meetings',
    intro:
      'The minutes of each meeting are split into agenda items (§). Items flagged by keyword may contain a vote; they have not been checked yet.',
    empty: 'No meetings have been collected yet.',
    date: 'Date',
    body: 'Body',
    items: 'Items',
    candidates: 'Possible votes',
    statusMinutes: 'Minutes',
    statusUnchecked: 'Unchecked minutes',
    statusAgenda: 'Agenda',
  },
  meeting: {
    title: 'Meeting',
    back: 'All meetings',
    source: 'Meeting on the publisher\'s site',
    itemsHeading: 'Agenda items',
    noItems: 'The minutes have not been split into agenda items yet.',
    candidate: 'Possible vote',
    candidateNote: 'Flagged automatically by keyword, not checked.',
    terms: 'Keywords',
    itemPage: 'Item page',
    minutesPage: 'Minutes, page',
    fromMinutes: 'Taken from the minutes PDF',
    showText: 'Text',
    onlyCandidates: 'Show only possible votes',
  },
  votes: {
    heading: 'Latest votes',
    empty: 'No voting results have been published yet.',
    noDatabase: 'Could not connect to the database, so no results can be shown.',
    date: 'Date',
    body: 'Body',
    question: 'Question',
    yes: 'Yes',
    no: 'No',
    blank: 'Blank',
    absent: 'Absent',
    source: 'Minutes',
  },
  footer: {
    sources: 'Based on the public minutes of municipalities and wellbeing counties.',
  },
};
