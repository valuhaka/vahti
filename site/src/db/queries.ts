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
  Party,
  PartySpan,
  Person,
  PersonBallot,
  PersonLink,
  PersonSeat,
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
  // person_id arrived with the people tables; older files lack it.
  const linked = (await db.hasColumn('ballot', 'person_id')) && (await db.hasTable('person'));
  const rows = await db.all<VoteBallot>(
    `SELECT x.vote_id, x.name, x.party, x.choice,
            ${linked ? 'x.person_id, p.slug AS person_slug' : 'NULL AS person_id, NULL AS person_slug'}
       FROM ballot x
       JOIN vote v ON v.id = x.vote_id
       JOIN agenda_item ai ON ai.id = v.agenda_item_id
       ${linked ? 'LEFT JOIN person p ON p.id = x.person_id' : ''}
      WHERE ai.meeting_id = ? AND v.status <> 'rejected'
      ORDER BY x.vote_id, x.id`,
    [meetingId],
  );
  return rows.map((r) => ({ ...r, person_id: r.person_id === null ? null : Number(r.person_id) }));
}

// --- people -----------------------------------------------------------------------

/** Every party, by Finnish name. Empty before pipeline/people.py has run. */
export async function listParties(db: SqlClient): Promise<Party[]> {
  if (!(await db.hasTable('party'))) return [];
  return db.all<Party>(
    'SELECT slug, name_fi, name_sv, name_en, abbreviation_fi, abbreviation_sv FROM party ORDER BY name_fi',
  );
}

type PartyRow = Party & { id: number };

/** Every party by id. */
async function partiesById(db: SqlClient): Promise<Map<number, Party>> {
  const rows = await db.all<PartyRow>(
    'SELECT id, slug, name_fi, name_sv, name_en, abbreviation_fi, abbreviation_sv FROM party',
  );
  return new Map(rows.map(({ id, ...party }) => [Number(id), party]));
}

/** Current seats first, then the newest start first; unknown starts last. */
function bySeatOrder(a: { starts_on: string | null; ends_on: string | null }, b: typeof a): number {
  const current = Number(b.ends_on === null) - Number(a.ends_on === null);
  return current || (b.starts_on ?? '').localeCompare(a.starts_on ?? '');
}

type PersonRow = Omit<Person, 'party' | 'names' | 'identifiers' | 'links' | 'seats' | 'parties' | 'ballot_count'> & {
  party_id: number | null;
};

/**
 * Every person with their names, ids, links, seats and party history, by
 * family name. Empty before the people tables exist (pipeline/people.py).
 */
export async function listPeople(db: SqlClient): Promise<Person[]> {
  for (const table of ['person', 'party', 'person_name', 'person_identifier', 'membership', 'party_membership', 'person_link']) {
    if (!(await db.hasTable(table))) return [];
  }
  const parties = await partiesById(db);
  const party = (id: number | string | null) => (id === null ? null : (parties.get(Number(id)) ?? null));
  const rows = await db.all<PersonRow>(
    `SELECT id, uuid, slug, display_name, given_names, calling_name, family_name, sort_key,
            birth_date, birth_place, home_municipality, profession, party_id, source
       FROM person`,
  );
  const people = new Map<number, Person>();
  for (const { party_id, ...row } of rows) {
    const id = Number(row.id);
    people.set(id, {
      ...row,
      id,
      party: party(party_id),
      names: [],
      identifiers: [],
      links: [],
      seats: [],
      parties: [],
      ballot_count: 0,
    });
  }

  for (const r of await db.all<{ person_id: number; name: string }>(
    'SELECT person_id, name FROM person_name ORDER BY person_id, name',
  )) {
    const p = people.get(Number(r.person_id));
    if (p && !p.names.includes(r.name)) p.names.push(r.name);
  }
  for (const r of await db.all<{ person_id: number; scheme: string; value: string }>(
    `SELECT person_id, scheme, value FROM person_identifier ORDER BY person_id, scheme, value`,
  )) {
    if (r.scheme.startsWith('ballot:')) continue;
    people.get(Number(r.person_id))?.identifiers.push({ scheme: r.scheme, value: r.value });
  }
  for (const r of await db.all<PersonLink & { person_id: number }>(
    'SELECT person_id, kind, url, label, source, checked_on FROM person_link ORDER BY person_id, id',
  )) {
    const { person_id, ...link } = r;
    people.get(Number(person_id))?.links.push(link);
  }
  for (const r of await db.all<Omit<PersonSeat, 'party'> & { person_id: number; party_id: number | null }>(
    `SELECT ms.person_id, o.slug AS organisation_slug, ms.organisation_kind, ms.organisation_fi,
            ms.organisation_sv, ms.body_fi, ms.body_sv, ms.role, ms.title, ms.constituency_fi,
            ms.constituency_sv, ms.party_id, ms.starts_on, ms.ends_on, ms.source
       FROM membership ms
       LEFT JOIN organisation o ON o.id = ms.organisation_id`,
  )) {
    const { person_id, party_id, ...seat } = r;
    people.get(Number(person_id))?.seats.push({ ...seat, party: party(party_id) });
  }
  const translated = await db.hasColumn('party_membership', 'group_name_sv');
  for (const r of await db.all<Omit<PartySpan, 'party'> & { person_id: number; party_id: number }>(
    `SELECT person_id, party_id, group_name,
            ${translated ? 'group_name_sv, group_name_en' : 'NULL AS group_name_sv, NULL AS group_name_en'},
            starts_on, ends_on, source
       FROM party_membership`,
  )) {
    const { person_id, party_id, ...span } = r;
    const p = party(party_id);
    if (p) people.get(Number(person_id))?.parties.push({ ...span, party: p });
  }
  if (await db.hasTable('vote')) {
    for (const r of await db.all<{ person_id: number; n: number | string }>(
      `SELECT x.person_id, COUNT(*) AS n
         FROM ballot x JOIN vote v ON v.id = x.vote_id
        WHERE x.person_id IS NOT NULL AND v.status <> 'rejected'
        GROUP BY x.person_id`,
    )) {
      const p = people.get(Number(r.person_id));
      if (p) p.ballot_count = Number(r.n);
    }
  }

  const collator = new Intl.Collator('fi');
  return [...people.values()]
    .map((p) => ({ ...p, seats: p.seats.sort(bySeatOrder), parties: p.parties.sort(bySeatOrder) }))
    .sort((a, b) => collator.compare(a.sort_key, b.sort_key) || a.id - b.id);
}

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

/**
 * Each person's ballots, newest first, joined with the vote they belong to.
 * `votes` is the output of listVotes, so rejected votes are already out. The
 * party majority is taken over every ballot of the vote with the same party
 * as printed.
 */
export async function listPersonBallots(
  db: SqlClient,
  votes: readonly VoteSummary[],
): Promise<Map<number, PersonBallot[]>> {
  const out = new Map<number, PersonBallot[]>();
  if (!(await db.hasTable('ballot')) || !(await db.hasColumn('ballot', 'person_id'))) return out;
  const byId = new Map(votes.map((v) => [v.id, v]));
  const rows = await db.all<{ vote_id: number; person_id: number | null; party: string | null; choice: Choice }>(
    'SELECT vote_id, person_id, party, choice FROM ballot ORDER BY vote_id, id',
  );
  const partyChoices = new Map<string, Choice[]>();
  for (const r of rows) {
    if (!r.party) continue;
    const key = `${r.vote_id}\u0000${r.party}`;
    const list = partyChoices.get(key);
    if (list) list.push(r.choice);
    else partyChoices.set(key, [r.choice]);
  }
  for (const r of rows) {
    if (r.person_id === null) continue;
    const v = byId.get(Number(r.vote_id));
    if (!v) continue;
    const ballot: PersonBallot = {
      vote_id: v.id,
      meeting_id: v.meeting_id,
      held_on: v.held_on,
      organisation_slug: v.organisation_slug,
      body_fi: v.body_fi,
      body_sv: v.body_sv,
      section_no: v.section_no,
      question: v.question,
      yes_means: v.yes_means,
      no_means: v.no_means,
      choice: r.choice,
      outcome: v.outcome,
      party_majority: r.party ? majorityOf(partyChoices.get(`${r.vote_id}\u0000${r.party}`) ?? []) : null,
      party: r.party,
      status: v.status,
      source_url: v.source_url,
      source_page: v.source_page,
    };
    const id = Number(r.person_id);
    const list = out.get(id);
    if (list) list.push(ballot);
    else out.set(id, [ballot]);
  }
  for (const list of out.values()) list.sort((a, b) => b.held_on.localeCompare(a.held_on) || b.vote_id - a.vote_id);
  return out;
}
