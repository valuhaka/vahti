/**
 * Votes on the meeting page: one block per vote under its agenda item, with
 * the counts, what yes and no meant, the result, the source quote and the
 * named ballots grouped by choice.
 */
import { formatNumber, getDictionary, type Locale } from '../i18n/index.ts';
import type { Choice, VoteBallot, VoteSummary } from '../db/index.ts';
import { html, type SafeHtml } from './html.ts';

export const CHOICES: readonly Choice[] = ['yes', 'no', 'blank', 'absent'];

/** A count, or a dash when the source does not give it. */
export function countText(n: number | null, locale: Locale): string {
  return n === null ? '–' : formatNumber(n, locale);
}

/** "Yes (Board's proposal)", or "Tie". */
export function outcomeText(vote: VoteSummary, locale: Locale): string | null {
  const t = getDictionary(locale).votes;
  if (vote.outcome === null) return null;
  if (vote.outcome === 'tie') return t.tie;
  const means = vote.outcome === 'yes' ? vote.yes_means : vote.no_means;
  return means ? `${t[vote.outcome]} (${means})` : t[vote.outcome];
}

/**
 * The vote's main label. Votes from a structured source (Eduskunta) have a
 * terse question such as "26.01.50, mietintö / 5", so they lead with the
 * agenda item's title instead; extracted votes lead with their question.
 */
export function voteLabel(vote: VoteSummary, separator = ' '): string {
  const section = vote.section_no ? `§ ${vote.section_no}${separator}` : '';
  return `${section}${vote.extracted_by === 'source' && vote.item_title ? vote.item_title : vote.question}`;
}

/** The question under a structured vote's item title; null for extracted votes. */
export function voteSubtitle(vote: VoteSummary): string | null {
  return vote.extracted_by === 'source' && vote.item_title && vote.item_title !== vote.question ? vote.question : null;
}

export function reviewBadge(vote: VoteSummary, locale: Locale): SafeHtml | false {
  return vote.status === 'needs_review' && html` <span class="badge">${getDictionary(locale).votes.needsReview}</span>`;
}

function ballotLists(ballots: readonly VoteBallot[], locale: Locale): SafeHtml {
  const t = getDictionary(locale).votes;
  return html`<dl class="ballots">
${CHOICES.map((c) => {
  const names = ballots.filter((b) => b.choice === c);
  return (
    names.length > 0 &&
    html`<dt>${t[c]} (${formatNumber(names.length, locale)})</dt>
<dd>${names.map((b, i) => html`${i > 0 && ', '}${b.name}${b.party && html` <span class="muted">${b.party}</span>`}`)}</dd>
`
  );
})}</dl>`;
}

export function voteBlock(vote: VoteSummary, ballots: readonly VoteBallot[], locale: Locale): SafeHtml {
  const dict = getDictionary(locale);
  const t = dict.votes;
  const outcome = outcomeText(vote, locale);
  const means = [
    vote.yes_means && html`${t.yes}: ${vote.yes_means}`,
    vote.no_means && html`${t.no}: ${vote.no_means}`,
  ].filter((x): x is SafeHtml => Boolean(x));
  return html`<section class="vote" id="v${vote.id}">
<h4>${dict.meeting.vote} ${vote.seq}: ${vote.question}${reviewBadge(vote, locale)}</h4>
${means.length > 0 && html`<p class="means">${means.map((m, i) => html`${i > 0 && ' · '}${m}`)}</p>`}
<table class="counts">
<thead><tr>${CHOICES.map((c) => html`<th scope="col" class="num">${t[c]}</th>`)}</tr></thead>
<tbody><tr>${CHOICES.map((c) => html`<td class="num">${countText(vote.counts[c], locale)}</td>`)}</tr></tbody>
</table>
${outcome && html`<p class="outcome">${t.outcome}: <strong>${outcome}</strong></p>`}
${
  vote.status === 'needs_review' &&
  html`<p class="review">${t.needsReviewNote}${
    vote.problems.length > 0 && html` ${t.problems}: <code>${vote.problems.join('; ')}</code>`
  }</p>`
}
${vote.source_quote && html`<blockquote><span class="muted">${t.quote}:</span> ${vote.source_quote}</blockquote>`}
${
  ballots.length > 0
    ? html`<details>
<summary>${t.ballots} (${formatNumber(ballots.length, locale)})</summary>
${ballotLists(ballots, locale)}
</details>`
    : html`<p class="muted">${t.ballotsMissing}</p>`
}
<p class="muted provenance">${vote.extracted_by === 'source' ? t.fromSource : t.extracted}.</p>
</section>
`;
}
