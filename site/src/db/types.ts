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
