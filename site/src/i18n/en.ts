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
  },
  home: {
    title: 'Voting results',
    intro:
      'Vahti collects the votes recorded in municipal and wellbeing-county minutes and shows how each representative voted. Every result links to the original minutes.',
  },
  stats: {
    heading: 'Data',
    organisations: 'Organisations',
    bodies: 'Bodies',
    meetings: 'Meetings',
    documents: 'Documents',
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
