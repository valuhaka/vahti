import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Party, Person, VoteBallot, VoteSummary } from '../src/db/index.ts';
import { PartyBook, personBallots } from '../src/parties.ts';

const party = (slug: string): Party =>
  ({ slug, name_fi: slug, name_sv: null, name_en: null, abbreviation_fi: slug.toUpperCase(), abbreviation_sv: null }) as Party;
const KOK = party('kok');
const SD = party('sd');

/** A councillor whose seat in pirha is for `p` since 2025. */
const person = (id: number, p: Party): Person =>
  ({
    id,
    party: p,
    parties: [],
    seats: [{ organisation_slug: 'pirha', party: p, starts_on: '2025-01-01', ends_on: null }],
  }) as unknown as Person;

const vote = { id: 1, meeting_id: 1, held_on: '2025-11-03', organisation_slug: 'pirha' } as VoteSummary;
const ballot = (person_id: number, choice: VoteBallot['choice']): VoteBallot => ({
  vote_id: 1,
  name: `P${person_id}`,
  party: null,
  choice,
  person_id,
  person_slug: `p${person_id}`,
});

describe('person ballots', () => {
  it('take the party majority from the seat when the minutes print no party', () => {
    const book = new PartyBook([KOK, SD], [person(1, KOK), person(2, KOK), person(3, KOK), person(4, SD)]);
    const votes = new Map([[1, vote]]);
    const resolved = book.resolve(
      [ballot(1, 'yes'), ballot(2, 'yes'), ballot(3, 'no'), ballot(4, 'no')],
      votes,
    );
    const byPerson = personBallots(resolved, votes);
    assert.equal(byPerson.get(1)?.[0]?.party_majority, 'yes');
    // Person 3 voted against the other Kokoomus councillors.
    assert.equal(byPerson.get(3)?.[0]?.party_majority, 'yes');
    assert.equal(byPerson.get(3)?.[0]?.choice, 'no');
    assert.equal(byPerson.get(4)?.[0]?.party_majority, 'no');
  });
});
