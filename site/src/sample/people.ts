/**
 * Hand-written sample profiles for the representative page mock-up, until
 * build step 5 loads `person`, `seat` and `ballot`. Facts are public
 * (party, Eduskunta seat and constituency, the Prime Minister's office);
 * links marked `example` are placeholders, not checked. No votes are
 * included: those come from the vote extraction.
 */
import type { Person, PersonBallot } from '../db/types.ts';

export const SAMPLE_PEOPLE: readonly Person[] = [
  {
    slug: 'petteri-orpo',
    full_name: 'Petteri Orpo',
    party_fi: 'Kansallinen Kokoomus',
    party_sv: 'Samlingspartiet',
    party_abbreviation: 'KOK',
    links: [
      { kind: 'email', url: 'mailto:petteri.orpo@eduskunta.fi', label: 'petteri.orpo@eduskunta.fi', example: true },
      { kind: 'website', url: 'https://www.petteriorpo.fi/', label: 'petteriorpo.fi', example: true },
      { kind: 'website', url: 'https://www.eduskunta.fi/', label: 'eduskunta.fi', example: true },
    ],
    seats: [
      {
        organisation_slug: 'eduskunta',
        organisation_kind: 'parliament',
        body_fi: 'Eduskunta',
        body_sv: 'Riksdagen',
        role: 'member',
        party_fi: 'Kansallinen Kokoomus',
        party_sv: 'Samlingspartiet',
        constituency_fi: 'Varsinais-Suomen vaalipiiri',
        constituency_sv: 'Egentliga Finlands valkrets',
        term_starts: 2023,
        term_ends: 2027,
      },
      {
        organisation_slug: 'valtioneuvosto',
        organisation_kind: 'government',
        body_fi: 'Valtioneuvosto',
        body_sv: 'Statsrådet',
        role: 'prime_minister',
        party_fi: 'Kansallinen Kokoomus',
        party_sv: 'Samlingspartiet',
        constituency_fi: null,
        constituency_sv: null,
        term_starts: 2023,
        term_ends: null,
      },
    ],
    sample: true,
  },
];

/** Ballots per person slug: empty until votes are extracted. */
export const SAMPLE_BALLOTS: ReadonlyMap<string, readonly PersonBallot[]> = new Map();
