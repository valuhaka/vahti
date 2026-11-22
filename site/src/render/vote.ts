/**
 * Votes on the meeting page: one block per vote under its agenda item, with
 * the counts, what yes and no meant, the result, the source quote and the
 * named ballots grouped by choice.
 */
import { formatDate, formatNumber, getDictionary, localisedName, type Locale } from '../i18n/index.ts';
import type { Choice, VoteBallot, VoteSummary } from '../db/index.ts';
import { html, type SafeHtml } from './html.ts';
import { meetingPath } from './layout.ts';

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

/**
 * The counts as a bar: one segment per choice, as wide as its share. It
 * repeats the counts printed next to it, so it is hidden from screen readers.
 */
export function resultBar(vote: VoteSummary): SafeHtml | false {
  const parts = CHOICES.map((c) => [c, vote.counts[c] ?? 0] as const).filter(([, n]) => n > 0);
  return (
    parts.length > 0 &&
    html`<div class="result-bar" aria-hidden="true">${parts.map(
      ([c, n]) => html`<span class="bar-${c}" style="flex-grow: ${n}"></span>`,
    )}</div>`
  );
}

/** "Yes 45 · No 30 · Blank 2 · Absent –", each count after its choice. */
export function countsList(vote: VoteSummary, locale: Locale): SafeHtml {
  const t = getDictionary(locale).votes;
  return html`<ul class="counts-line">${CHOICES.map(
    (c) => html`<li class="count-${c}">${t[c]} <strong>${countText(vote.counts[c], locale)}</strong></li>`,
  )}</ul>`;
}

/**
 * One vote in a list: where and when, the item, the result in words, the
 * bar and the counts. The heading links to the vote on its meeting page.
 * `place` adds the date and body (left out on the meeting page itself), and
 * `organisation` the organisation's name (left out on a region's own page).
 */
export function voteCard(
  vote: VoteSummary,
  locale: Locale,
  { place = true, organisation = true }: { place?: boolean; organisation?: boolean } = {},
): SafeHtml {
  const t = getDictionary(locale).votes;
  const outcome = outcomeText(vote, locale);
  const where = [
    localisedName({ name_fi: vote.body_fi, name_sv: vote.body_sv }, locale),
    organisation && localisedName({ name_fi: vote.organisation_fi, name_sv: vote.organisation_sv }, locale),
  ].filter(Boolean);
  return html`<li class="vote-card">
${place && html`<p class="card-meta"><time datetime="${vote.held_on.slice(0, 10)}">${formatDate(vote.held_on, locale)}</time> · ${where.join(', ')}</p>
`}<h3><a href="${meetingPath(locale, vote.meeting_id)}#v${vote.id}">${voteLabel(vote)}</a>${reviewBadge(vote, locale)}</h3>
${voteSubtitle(vote) && html`<p class="card-sub">${voteSubtitle(vote)}</p>
`}${outcome && html`<p class="card-outcome">${t.outcome}: <strong>${outcome}</strong></p>
`}${resultBar(vote)}
${countsList(vote, locale)}
</li>
`;
}

/** Votes as a list of cards. */
export function voteList(
  votes: readonly VoteSummary[],
  locale: Locale,
  options?: { place?: boolean; organisation?: boolean },
): SafeHtml {
  return html`<ul class="vote-list">
${votes.map((v) => voteCard(v, locale, options))}</ul>`;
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
${outcome && html`<p class="outcome">${t.outcome}: <strong>${outcome}</strong></p>`}
${resultBar(vote)}
<table class="counts">
<thead><tr>${CHOICES.map((c) => html`<th scope="col" class="num">${t[c]}</th>`)}</tr></thead>
<tbody><tr>${CHOICES.map((c) => html`<td class="num count-${c}">${countText(vote.counts[c], locale)}</td>`)}</tr></tbody>
</table>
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
