/**
 * Kept apart from queries.ts, which needs Node and a database client, so
 * that code the Worker bundles (src/worker.ts, via parties.ts) has no
 * database dependencies.
 */
import type { Choice } from './types.ts';

/** The most common non-absent choice in a list; null when empty or tied. */
export function majorityOf(choices: readonly Choice[]): Choice | null {
  const counts = new Map<Choice, number>();
  for (const c of choices) if (c !== 'absent') counts.set(c, (counts.get(c) ?? 0) + 1);
  let best: Choice | null = null;
  let top = 0;
  let tied = false;
  for (const [c, n] of counts) {
    if (n > top) [best, top, tied] = [c, n, false];
    else if (n === top) tied = true;
  }
  return tied ? null : best;
}
