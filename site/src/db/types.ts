/** Row shapes the site reads. Columns follow vahti-stack.md, section 4. */

export interface Overview {
  organisations: number;
  bodies: number;
  meetings: number;
  documents: number;
}

export interface VoteSummary {
  id: number;
  held_on: string;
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
