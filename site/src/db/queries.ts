/**
 * Every query the site runs. Keep SQL to the subset SQLite and Postgres
 * share, with `?` placeholders.
 */
import type { SqlClient } from './client.ts';
import type { Overview, VoteSummary } from './types.ts';

const OVERVIEW_TABLES: Record<keyof Overview, string> = {
  organisations: 'organisation',
  bodies: 'body',
  meetings: 'meeting',
  documents: 'document',
};

/** Row counts of the tables the scraper fills. Missing tables count as 0. */
export async function getOverview(db: SqlClient): Promise<Overview> {
  const overview: Overview = { organisations: 0, bodies: 0, meetings: 0, documents: 0 };
  for (const key of Object.keys(OVERVIEW_TABLES) as (keyof Overview)[]) {
    const table = OVERVIEW_TABLES[key];
    if (!(await db.hasTable(table))) continue;
    // Table names come from the constant above, never from input.
    const [row] = await db.all<{ n: number | string }>(`SELECT COUNT(*) AS n FROM ${table}`);
    overview[key] = Number(row?.n ?? 0);
  }
  return overview;
}

/**
 * Latest published votes (status = 'valid'), newest first.
 *
 * The vote and agenda_item tables arrive with build step 5; until then this
 * returns [].
 */
export async function listRecentVotes(db: SqlClient, limit = 20): Promise<VoteSummary[]> {
  for (const table of ['vote', 'agenda_item']) {
    if (!(await db.hasTable(table))) return [];
  }
  return db.all<VoteSummary>(
    `SELECT v.id,
            m.held_on,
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
