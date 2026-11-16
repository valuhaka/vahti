/**
 * Every query the site runs. Keep SQL to the subset SQLite and Postgres
 * share, with `?` placeholders.
 */
import type { SqlClient } from './client.ts';
import type {
  AgendaItem,
  Choice,
  MeetingSummary,
  Overview,
  Region,
  VoteBallot,
  VoteStatus,
  VoteSummary,
} from './types.ts';

/** What each overview number counts. Missing tables count as 0. */
const OVERVIEW_COUNTS: Record<keyof Overview, { table: string; where?: string }> = {
  organisations: { table: 'organisation' },
  bodies: { table: 'body' },
  meetings: { table: 'meeting' },
  documents: { table: 'document' },
  agendaItems: { table: 'agenda_item' },
  voteCandidates: { table: 'agenda_item', where: 'vote_candidate = 1' },
  votes: { table: 'vote', where: "status <> 'rejected'" },
};

/** Row counts of the tables the pipeline fills (steps 1 to 3). */
export async function getOverview(db: SqlClient): Promise<Overview> {
  const overview: Overview = {
    organisations: 0,
    bodies: 0,
    meetings: 0,
    documents: 0,
    agendaItems: 0,
    voteCandidates: 0,
    votes: 0,
  };
  for (const key of Object.keys(OVERVIEW_COUNTS) as (keyof Overview)[]) {
    const { table, where } = OVERVIEW_COUNTS[key];
    if (!(await db.hasTable(table))) continue;
    // Table names and conditions come from the constant above, never from input.
    const [row] = await db.all<{ n: number | string }>(
      `SELECT COUNT(*) AS n FROM ${table}${where ? ` WHERE ${where}` : ''}`,
    );
    overview[key] = Number(row?.n ?? 0);
  }
  return overview;
}

/**
 * Every organisation (municipality or wellbeing county), by Finnish name.
 * These are the site's regions: one page and one drop-down entry each.
 */
export async function listRegions(db: SqlClient): Promise<Region[]> {
  if (!(await db.hasTable('organisation'))) return [];
  return db.all<Region>(
    `SELECT o.slug, o.name_fi, o.name_sv, o.kind
       FROM organisation o
      ORDER BY o.name_fi`,
  );
}

const MEETING_COLUMNS = `m.id,
            m.held_on,
            o.slug AS organisation_slug,
            o.name_fi AS organisation_fi,
            o.name_sv AS organisation_sv,
            b.name_fi AS body_fi,
            b.name_sv AS body_sv,
            m.source_url,
            m.listed_status`;

type MeetingRow = Omit<MeetingSummary, 'items' | 'vote_candidates' | 'votes'> & {
  items: number | string | null;
  vote_candidates: number | string | null;
  votes: number | string | null;
};

function toMeeting(row: MeetingRow): MeetingSummary {
  return {
    ...row,
    items: Number(row.items ?? 0),
    vote_candidates: Number(row.vote_candidates ?? 0),
    votes: Number(row.votes ?? 0),
  };
}

/**
 * Every meeting, newest first, with how many agenda items step 2 found and
 * how many of them the vote filter flagged. Before step 2 has run the
 * counts are 0.
 */
export async function listMeetings(db: SqlClient): Promise<MeetingSummary[]> {
  if (!(await db.hasTable('meeting'))) return [];
  const hasItems = await db.hasTable('agenda_item');
  const counts = hasItems
    ? `(SELECT COUNT(*) FROM agenda_item ai WHERE ai.meeting_id = m.id) AS items,
            (SELECT COUNT(*) FROM agenda_item ai WHERE ai.meeting_id = m.id AND ai.vote_candidate = 1) AS vote_candidates`
    : '0 AS items, 0 AS vote_candidates';
  const votes =
    hasItems && (await db.hasTable('vote'))
      ? `(SELECT COUNT(*) FROM vote v JOIN agenda_item ai ON ai.id = v.agenda_item_id
              WHERE ai.meeting_id = m.id AND v.status <> 'rejected') AS votes`
      : '0 AS votes';
  const rows = await db.all<MeetingRow>(
    `SELECT ${MEETING_COLUMNS},
            ${counts},
            ${votes}
       FROM meeting m
       JOIN body b ON b.id = m.body_id
       JOIN organisation o ON o.id = b.organisation_id
      ORDER BY m.held_on DESC, m.id DESC`,
  );
  return rows.map(toMeeting);
}

/** One meeting by id, or null. */
export async function getMeeting(db: SqlClient, id: number): Promise<MeetingSummary | null> {
  const all = await listMeetings(db);
  return all.find((m) => m.id === id) ?? null;
}

type AgendaItemRow = Omit<AgendaItem, 'vote_terms'> & { vote_terms: string | null };

function parseTerms(json: string | null): string[] {
  if (!json) return [];
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The agenda items (§) of a meeting in § order, with links to where each
 * one came from. Empty before step 2 has run.
 */
export async function listAgendaItems(db: SqlClient, meetingId: number): Promise<AgendaItem[]> {
  if (!(await db.hasTable('agenda_item'))) return [];
  const rows = await db.all<AgendaItemRow>(
    `SELECT ai.id,
            ai.section_no,
            ai.title,
            ai.text,
            ai.source,
            d.source_url,
            md.source_url AS minutes_url,
            ai.minutes_page,
            ai.vote_candidate,
            ai.vote_terms
       FROM agenda_item ai
       JOIN document d ON d.id = ai.document_id
       LEFT JOIN document md ON md.id = ai.minutes_document_id
      WHERE ai.meeting_id = ?`,
    [meetingId],
  );
  // § numbers can carry a letter (`12a`), so sort numerically here rather than in SQL.
  const collator = new Intl.Collator('fi', { numeric: true });
  return rows
    .map((r) => ({ ...r, vote_terms: parseTerms(r.vote_terms) }))
    .sort((a, b) => collator.compare(a.section_no, b.section_no));
}

const CHOICES: readonly Choice[] = ['yes', 'no', 'blank', 'absent'];

type VoteRow = Omit<VoteSummary, 'tally' | 'counts' | 'outcome' | 'problems' | 'ballots'> & {
  problems: string | null;
  ballots: number;
  tally_yes: number;
  tally_no: number;
  tally_blank: number;
  tally_absent: number;
};

/** Which side got more votes; null when either count is unknown. */
export function outcomeOf(counts: Record<Choice, number | null>): VoteSummary['outcome'] {
  const { yes, no } = counts;
  if (yes === null || no === null) return null;
  return yes > no ? 'yes' : no > yes ? 'no' : 'tie';
}

function toVote(row: VoteRow): VoteSummary {
  const { tally_yes, tally_no, tally_blank, tally_absent, problems, ...rest } = row;
  const tally: Record<Choice, number> = {
    yes: Number(tally_yes),
    no: Number(tally_no),
    blank: Number(tally_blank),
    absent: Number(tally_absent),
  };
  const ballots = Number(row.ballots);
  const counts = Object.fromEntries(
    CHOICES.map((c) => {
      const stated = row[`stated_${c}`];
      return [c, stated ?? (ballots > 0 ? tally[c] : null)];
    }),
  ) as Record<Choice, number | null>;
  return {
    ...rest,
    ballots,
    tally,
    counts,
    outcome: outcomeOf(counts),
    status: row.status as VoteStatus,
    problems: parseTerms(problems),
  };
}

/**
 * Every vote except rejected ones, newest meeting first, then in § and vote
 * order. Includes votes that failed a check (status 'needs_review'), which
 * pages show marked. Empty until step 3 or a structured import has run.
 */
export async function listVotes(db: SqlClient): Promise<VoteSummary[]> {
  for (const table of ['vote', 'ballot', 'agenda_item']) {
    if (!(await db.hasTable(table))) return [];
  }
  // `problems` arrived after the first vote tables; older files lack it.
  const problems = (await db.hasColumn('vote', 'problems')) ? 'v.problems' : 'NULL';
  const rows = await db.all<VoteRow>(
    `SELECT v.id,
            m.id AS meeting_id,
            ai.id AS agenda_item_id,
            m.held_on,
            o.slug AS organisation_slug,
            o.name_fi AS organisation_fi,
            o.name_sv AS organisation_sv,
            b.name_fi AS body_fi,
            b.name_sv AS body_sv,
            ai.section_no,
            ai.title AS item_title,
            v.seq,
            v.question,
            v.yes_means,
            v.no_means,
            v.stated_yes,
            v.stated_no,
            v.stated_blank,
            v.stated_absent,
            (SELECT COUNT(*) FROM ballot x WHERE x.vote_id = v.id) AS ballots,
            (SELECT COUNT(*) FROM ballot x WHERE x.vote_id = v.id AND x.choice = 'yes') AS tally_yes,
            (SELECT COUNT(*) FROM ballot x WHERE x.vote_id = v.id AND x.choice = 'no') AS tally_no,
            (SELECT COUNT(*) FROM ballot x WHERE x.vote_id = v.id AND x.choice = 'blank') AS tally_blank,
            (SELECT COUNT(*) FROM ballot x WHERE x.vote_id = v.id AND x.choice = 'absent') AS tally_absent,
            v.status,
            ${problems} AS problems,
            v.extracted_by,
            v.source_quote,
            COALESCE(v.source_url, d.source_url, m.source_url) AS source_url,
            v.source_page
       FROM vote v
       JOIN agenda_item ai ON ai.id = v.agenda_item_id
       JOIN meeting m ON m.id = ai.meeting_id
       JOIN body b ON b.id = m.body_id
       JOIN organisation o ON o.id = b.organisation_id
       LEFT JOIN document d ON d.id = ai.document_id
      WHERE v.status <> 'rejected'
      ORDER BY m.held_on DESC, m.id DESC, ai.id, v.seq`,
  );
  const collator = new Intl.Collator('fi', { numeric: true });
  return rows.map(toVote).sort(
    (a, b) =>
      b.held_on.localeCompare(a.held_on) ||
      b.meeting_id - a.meeting_id ||
      collator.compare(a.section_no ?? '', b.section_no ?? '') ||
      a.seq - b.seq,
  );
}

/** The named ballots of a meeting's votes, in source order. */
export async function listBallots(db: SqlClient, meetingId: number): Promise<VoteBallot[]> {
  for (const table of ['vote', 'ballot', 'agenda_item']) {
    if (!(await db.hasTable(table))) return [];
  }
  return db.all<VoteBallot>(
    `SELECT x.vote_id, x.name, x.party, x.choice
       FROM ballot x
       JOIN vote v ON v.id = x.vote_id
       JOIN agenda_item ai ON ai.id = v.agenda_item_id
      WHERE ai.meeting_id = ? AND v.status <> 'rejected'
      ORDER BY x.vote_id, x.id`,
    [meetingId],
  );
}
