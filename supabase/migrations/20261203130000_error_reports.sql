-- Error reports sent from the site's "Report an error" form
-- (site/src/report.ts). The Worker posts each report to Supabase's API as a
-- call to submit_error_report(); nothing else on the site reads or writes
-- them. Triage in the Supabase dashboard (Table editor, schema feedback) or
-- with `just db reports`.
--
-- The table is in its own schema, feedback, which Supabase's API does not
-- expose, and the pipeline does not copy (it works on the public schema
-- only). The API's anon role may only call the function, which checks the
-- lengths again and stops a flood whatever the Worker's rate limit let
-- through. No address, IP or browser detail is stored: only the page, what
-- was reported, the message, and an email if the reporter chose to give one.
CREATE SCHEMA IF NOT EXISTS feedback;

CREATE TABLE IF NOT EXISTS feedback.error_report (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- The page the report was sent from, a path on the site (/puolueet/kok/).
  page text NOT NULL CHECK (page LIKE '/%' AND length(page) <= 300),
  -- What the page is about: vote, person, party or meeting, and its key
  -- (vote id or uuid, person or party slug, meeting id).
  kind text NOT NULL CHECK (kind IN ('vote', 'person', 'party', 'meeting')),
  item text NOT NULL CHECK (length(item) BETWEEN 1 AND 100),
  -- The language the form was in (fi, sv, en).
  locale text NOT NULL CHECK (locale IN ('fi', 'sv', 'en')),
  message text NOT NULL CHECK (length(message) BETWEEN 1 AND 4000),
  -- Optional, only to reply. Clear it once the report is closed.
  email text CHECK (email IS NULL OR length(email) <= 254),
  -- new, fixed, wontfix or spam; set by hand while triaging.
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'fixed', 'wontfix', 'spam')),
  note text
);

CREATE INDEX IF NOT EXISTS error_report_open ON feedback.error_report (created_at) WHERE status = 'new';

ALTER TABLE feedback.error_report ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON SCHEMA feedback FROM PUBLIC;
REVOKE ALL ON feedback.error_report FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.submit_error_report(
  p_page text, p_kind text, p_item text, p_locale text, p_message text, p_email text DEFAULT NULL
) RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  new_id bigint;
BEGIN
  -- A backstop behind the Worker's per-address limit: at most 200 reports a day in all.
  IF (SELECT count(*) FROM feedback.error_report WHERE created_at > now() - interval '1 day') >= 200 THEN
    RAISE EXCEPTION 'too many reports today' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO feedback.error_report (page, kind, item, locale, message, email)
  VALUES (p_page, p_kind, p_item, p_locale, p_message, nullif(btrim(p_email), ''))
  RETURNING id INTO new_id;
  RETURN new_id;
END
$$;

-- Postgres lets everyone run a new function, and Supabase also grants it to
-- its API roles; only the API's anon role may run this one.
REVOKE ALL ON FUNCTION public.submit_error_report(text, text, text, text, text, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.submit_error_report(text, text, text, text, text, text) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    GRANT EXECUTE ON FUNCTION public.submit_error_report(text, text, text, text, text, text) TO anon;
  END IF;
END
$$;
