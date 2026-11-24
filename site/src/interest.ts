/**
 * Interestingness ("kiinnostavuus"): one 0–100 score per vote, the default
 * order of the votes table on the level and region pages. The About page
 * explains it (src/render/about.ts, section "ranking"); keep the two in step.
 *
 *   score = 100 × (0.45 × close + 0.25 × split + 0.30 × new)
 *
 * close  How even the vote was: 1 − |yes − no| / (yes + no). A 100–99 vote
 *        is 0.99, a unanimous one 0. Blank and absent are left out.
 * split  How many members broke from their own party's majority: the share
 *        of present ballots that did, times 5 and capped at 1, so a vote
 *        where a fifth of the chamber crossed its party line scores in full.
 *        Votes without named ballots (or without parties) score 0 here.
 * new    How recent the vote is and whether the matter is new: halves every
 *        90 days, counted back from the newest vote on the site, and is
 *        divided by √k when the same agenda item went to k votes (Eduskunta
 *        often votes on one bill a dozen times, mostly on amendments).
 */
import type { VoteSummary } from './db/index.ts';
import { dissents, type PartyBallot } from './parties.ts';

export const INTEREST_WEIGHTS = { close: 0.45, split: 0.25, novelty: 0.3 } as const;
/** Days for the recency part to halve. */
export const INTEREST_HALF_LIFE = 90;
/** Share of present ballots against the party majority that counts as a full split. */
export const INTEREST_SPLIT_FULL = 0.2;

export interface Interest {
  score: number;
  close: number;
  split: number;
  novelty: number;
}

const DAY = 24 * 60 * 60 * 1000;

function days(from: string, to: string): number {
  return Math.max(0, (Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / DAY);
}

/** 1 − |yes − no| / (yes + no); 0 when either side is unknown or nobody voted. */
export function closeness(vote: Pick<VoteSummary, 'counts'>): number {
  const { yes, no } = vote.counts;
  if (yes === null || no === null || yes + no === 0) return 0;
  return 1 - Math.abs(yes - no) / (yes + no);
}

/**
 * Every vote's interestingness, by vote id. `ballots` are the resolved named
 * ballots of all votes (any order); `now` defaults to the newest vote's date.
 */
export function interestScores(
  votes: readonly VoteSummary[],
  ballots: readonly PartyBallot[],
  now: string | null = null,
): Map<number, Interest> {
  const present = new Map<number, number>();
  const against = new Map<number, number>();
  for (const b of ballots) {
    if (b.choice === 'absent' || b.majority === null) continue;
    present.set(b.vote_id, (present.get(b.vote_id) ?? 0) + 1);
    if (dissents(b)) against.set(b.vote_id, (against.get(b.vote_id) ?? 0) + 1);
  }
  const perItem = new Map<number, number>();
  for (const v of votes) perItem.set(v.agenda_item_id, (perItem.get(v.agenda_item_id) ?? 0) + 1);
  const latest = now ?? votes.reduce<string | null>((m, v) => (m === null || v.held_on > m ? v.held_on : m), null);

  const scores = new Map<number, Interest>();
  for (const v of votes) {
    const close = closeness(v);
    const p = present.get(v.id) ?? 0;
    const split = p === 0 ? 0 : Math.min(1, (against.get(v.id) ?? 0) / p / INTEREST_SPLIT_FULL);
    const age = latest === null ? 0 : days(v.held_on, latest);
    const novelty = 0.5 ** (age / INTEREST_HALF_LIFE) / Math.sqrt(perItem.get(v.agenda_item_id) ?? 1);
    const w = INTEREST_WEIGHTS;
    const score = Math.round(100 * (w.close * close + w.split * split + w.novelty * novelty));
    scores.set(v.id, { score, close, split, novelty });
  }
  return scores;
}
