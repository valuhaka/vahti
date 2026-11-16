/**
 * Every query the site runs. Keep SQL to the subset SQLite and Postgres
 * share, with `?` placeholders.
 */
import type { SqlClient } from './client.ts';
import type { AgendaItem, MeetingSummary, Overview, Region, VoteSummary } from './types.ts';

/** What each overview number counts. Missing tables count as 0. */
const OVERVIEW_COUNTS: Record<keyof Overview, { table: string; where?: string }> = {
  organisations: { table: 'organisation' },
  bodies: { table: 'body' },
  meetings: { table: 'meeting' },
  documents: { table: 'document' },
  agendaItems: { table: 'agenda_item' },
  voteCandidates: { table: 'agenda_item', where: 'vote_candidate = 1' },
};

/** Row counts of the tables the pipeline fills (steps 1 and 2). */
export async function getOverview(db: SqlClient): Promise<Overview> {
  const overview: Overview = {
    organisations: 0,
    bodies: 0,
    meetings: 0,
    documents: 0,
    agendaItems: 0,
    voteCandidates: 0,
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

type MeetingRow = Omit<MeetingSummary, 'items' | 'vote_candidates'> & {
  items: number | string | null;
  vote_candidates: number | string | null;
};

function toMeeting(row: MeetingRow): MeetingSummary {
  return { ...row, items: Number(row.items ?? 0), vote_candidates: Number(row.vote_candidates ?? 0) };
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
  const rows = await db.all<MeetingRow>(
    `SELECT ${MEETING_COLUMNS},
            ${counts}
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

/**
 * Latest published votes (status = 'valid'), newest first.
 *
 * The vote table arrives with build step 5; until then this returns [].
 */
export async function listRecentVotes(db: SqlClient, limit = 20): Promise<VoteSummary[]> {
  for (const table of ['vote', 'agenda_item']) {
    if (!(await db.hasTable(table))) return [];
  }
  return db.all<VoteSummary>(
    `SELECT v.id,
            m.held_on,
            o.slug AS organisation_slug,
            o.name_fi AS organisation_fi,
            o.name_sv AS organisation_sv,
            b.name_fi AS body_fi,
            b.name_sv AS body_sv,
            ai.section_no,
            v.question,
            v.stated_yes,
            v.stated_no,
            v.stated_blank,
            v.stated_absent,
            m.source_url
       FROM vote v
       JOIN agenda_item ai ON ai.id = v.agenda_item_id
       JOIN meeting m ON m.id = ai.meeting_id
       JOIN body b ON b.id = m.body_id
       JOIN organisation o ON o.id = b.organisation_id
      WHERE v.status = 'valid'
      ORDER BY m.held_on DESC, ai.section_no, v.seq
      LIMIT ?`,
    [limit],
  );
}
