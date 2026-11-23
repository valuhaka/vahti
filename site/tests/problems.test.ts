import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { problemText } from '../src/render/problems.ts';

describe('problemText', () => {
  it('translates count checks from both pipeline checks', () => {
    assert.equal(problemText('yes: stated 93, ballots 96', 'fi'), 'Jaa: pöytäkirjassa 93, nimettyjä ääniä 96');
    assert.equal(problemText('count_mismatch: no stated 4, ballots tally 3', 'sv'), 'Nej: 4 enligt protokollet, 3 namngivna röster');
    assert.equal(problemText('total: stated 199, ballots 198', 'en'), 'Total: 199 stated, 198 named ballots');
  });

  it('translates the other checks and keeps unknown codes as stored', () => {
    assert.equal(problemText('duplicate names in ballots', 'fi'), 'sama nimi useammin kuin kerran');
    assert.equal(problemText('duplicate_name: Laiho', 'en'), 'the same name more than once: Laiho');
    assert.equal(problemText('quote_not_found', 'sv'), 'citatet hittades inte i protokollet');
    assert.equal(problemText('no_result: neither yes/no counts nor ballots', 'fi'), 'tulosta ei löytynyt');
    assert.equal(problemText('something_new', 'fi'), 'something_new');
  });
});
