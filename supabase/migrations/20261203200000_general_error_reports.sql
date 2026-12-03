-- Error reports from the footer's link, about no page in particular
-- (site/src/report.ts, GENERAL_SUBJECT): kind 'general', item '-', page '/'.
ALTER TABLE feedback.error_report DROP CONSTRAINT IF EXISTS error_report_kind_check;
ALTER TABLE feedback.error_report ADD CONSTRAINT error_report_kind_check
  CHECK (kind IN ('vote', 'person', 'party', 'meeting', 'general'));
