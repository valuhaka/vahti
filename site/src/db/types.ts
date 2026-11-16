/** Row shapes the site reads. Columns follow vahti-stack.md, section 4. */

export interface Overview {
  organisations: number;
  bodies: number;
  meetings: number;
  documents: number;
  /** Agenda items (§) split from the minutes in build step 2. */
  agendaItems: number;
  /** Items the step 2 keyword filter flagged as possibly containing a vote. */
  voteCandidates: number;
}

export interface VoteSummary {
  id: number;
  held_on: string;
  /** organisation.slug: which region the row belongs to. */
  organisation_slug: string;
  organisation_fi: string;
  organisation_sv: string | null;
  body_fi: string;
  body_sv: string | null;
  section_no: string | null;
  question: string;
  stated_yes: number;
  stated_no: number;
  stated_blank: number;
  stated_absent: number;
  source_url: string;
}

/** A meeting with its step 2 counts, for the meeting list. */
export interface MeetingSummary {
  id: number;
  held_on: string;
  /** organisation.slug: which region the row belongs to. */
  organisation_slug: string;
  organisation_fi: string;
  organisation_sv: string | null;
  body_fi: string;
  body_sv: string | null;
  source_url: string;
  /** 'minutes' | 'minutes_unchecked' | 'agenda' as listed on the publisher's site. */
  listed_status: string | null;
  items: number;
  vote_candidates: number;
}

/** One agenda item (§) of a meeting, as split in build step 2. */
export interface AgendaItem {
  id: number;
  section_no: string;
  title: string | null;
  text: string;
  /** 'item_page' | 'minutes_pdf' */
  source: string;
  /** The item's own page, or the minutes PDF when the item was split from it. */
  source_url: string;
  minutes_url: string | null;
  minutes_page: number | null;
  /** 1 = the keyword filter matched, 0 = no sign of a vote, null = filter not run. */
  vote_candidate: number | null;
  /** Matched terms, decoded from the JSON column. */
  vote_terms: string[];
}

/** A region in the drop-down: one organisation (municipality or wellbeing county). */
export interface Region {
  /** organisation.slug, also the region page's URL segment, e.g. "pirha". */
  slug: string;
  name_fi: string;
  name_sv: string | null;
  /** 'parliament' | 'county' | 'municipality'; src/levels.ts maps it to a level. */
  kind: string;
}

/*
 * Representatives. These are the shapes the site will read once build step 5
 * adds `party`, `person`, `term`, `seat` and `ballot` (see docs/plan.md,
 * "Representative page"). Until then src/sample/people.ts fills them by hand
 * for the mock-up.
 */

/** A seat role; the site translates the code. */
export type SeatRole = 'member' | 'chair' | 'vice_chair' | 'deputy' | 'prime_minister' | 'minister';

export type Choice = 'yes' | 'no' | 'blank' | 'absent';

/** A link on a profile. `example` marks a placeholder that is not verified. */
export interface PersonLink {
  kind: 'email' | 'website';
  url: string;
  label: string;
  example: boolean;
}

/** seat joined with body, organisation, term and party: one row of "roles". */
export interface PersonSeat {
  organisation_slug: string;
  /** organisation.kind, so a seat belongs to a level. */
  organisation_kind: string;
  body_fi: string;
  body_sv: string | null;
  role: SeatRole;
  party_fi: string | null;
  party_sv: string | null;
  /** Electoral district for Eduskunta seats, else null. */
  constituency_fi: string | null;
  constituency_sv: string | null;
  /** term.starts_on / term.ends_on years; ends null while open. */
  term_starts: number;
  term_ends: number | null;
}

export interface Person {
  /** URL segment of /person/{slug}/. */
  slug: string;
  full_name: string;
  /** Current party: party.name_fi, name_sv, abbreviation. */
  party_fi: string | null;
  party_sv: string | null;
  party_abbreviation: string | null;
  links: PersonLink[];
  seats: PersonSeat[];
  /** True while the profile is hand-written sample data. */
  sample: boolean;
}

/** One ballot of the person, joined with its vote, item and meeting. */
export interface PersonBallot {
  vote_id: number;
  held_on: string;
  organisation_slug: string;
  body_fi: string;
  body_sv: string | null;
  section_no: string | null;
  question: string;
  yes_means: string | null;
  no_means: string | null;
  choice: Choice;
  /** Which side won: from stated counts, or the ballots when counts are missing. */
  outcome: 'yes' | 'no' | 'tie' | null;
  /** Most common choice among the person's party in this vote, ignoring absent; null if no party. */
  party_majority: Choice | null;
  source_url: string;
  source_page: number | null;
}
