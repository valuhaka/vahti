/**
 * Party colours and seating order, shared by the seat figures
 * (src/seat-figures.ts) and the vote pages the Worker renders
 * (src/render/vote-page.ts), so kept free of Node-only imports.
 */
import type { Party } from './db/index.ts';

/**
 * Party colours, as Finnish election coverage commonly draws them. A party
 * not listed gets OTHER_COLOUR, and a seat with no known party NO_PARTY.
 */
export const PARTY_COLOURS: Readonly<Record<string, string>> = {
  vas: '#f00a64',
  sd: '#e11931',
  vihr: '#61bf1a',
  kesk: '#349a2b',
  r: '#ffdd93',
  kd: '#2b67c9',
  kok: '#006288',
  ps: '#ffde55',
  liik: '#b47eb6',
  vkk: '#8b5a2b',
  sin: '#0d1f63',
  tv: '#8a9399',
  erk: '#b8bfc4',
  sit: '#b8bfc4',
};
export const OTHER_COLOUR = '#6f7b82';
export const NO_PARTY = '#d6dadd';

/** Left to right, the order the parties sit in Eduskunta; others follow by name, no party last. */
export const PARTY_ORDER = ['vas', 'sd', 'vihr', 'kesk', 'r', 'kd', 'kok', 'ps', 'liik', 'vkk', 'sin', 'tv', 'erk', 'sit'];

export function partyColour(party: Pick<Party, 'slug'> | null): string {
  return party ? (PARTY_COLOURS[party.slug] ?? OTHER_COLOUR) : NO_PARTY;
}
