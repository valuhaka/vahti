-- A read-only role for the site build (and anything else that only reads
-- what is published). It cannot log in: create a login role that is a
-- member of it, with a password you choose, with `make db-site-role`
-- (docs/deploy.md), so no password is ever in the repository.
--
-- It sees the same tables the public API policy covers, and nothing else:
-- SELECT on the published tables, plus a row level security policy, since
-- RLS is on for every table and a role without a policy reads no rows.
DO $$
DECLARE
  t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vahti_reader') THEN
    CREATE ROLE vahti_reader NOLOGIN;
  END IF;
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO vahti_reader', current_schema());
  FOREACH t IN ARRAY ARRAY['organisation', 'body', 'meeting', 'document', 'agenda_item',
    'vote', 'ballot']
  LOOP
    EXECUTE format('GRANT SELECT ON %I TO vahti_reader', t);
    EXECUTE format('DROP POLICY IF EXISTS "site read" ON %I', t);
    EXECUTE format('CREATE POLICY "site read" ON %I FOR SELECT TO vahti_reader USING (true)', t);
  END LOOP;
END
$$;
