-- ROUND 136.2 item 6 — can the research engine's SERVICE identity write the ledger and a company profile?
-- LOCAL DATABASE ONLY. It stops on any server that is not this machine, changes nothing (one transaction, rolled back),
-- and the three writes it tries are the ones the policies refuse.
--   psql -h localhost -d <local database with db/migrations applied> -f scripts/perfume-research/tests/service-identity-rls.local.sql
-- A service-token request has no signed-in user: app.current_user_id is not set and app.bypass_rls is not set.
\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned
DO $$ BEGIN
  IF inet_server_addr() IS NOT NULL AND NOT (inet_server_addr() << '127.0.0.0/8'::inet OR inet_server_addr() = '::1'::inet) THEN
    RAISE EXCEPTION 'service-identity-rls.local.sql runs on a local database only';
  END IF;
END $$;
SELECT 'policy ' || tablename || '.' || policyname || ' [' || cmd || '] USING ' || qual
  FROM pg_policies WHERE schemaname = 'perfume' AND tablename IN ('research_candidates', 'research_attempts', 'contact_companies') ORDER BY 1;
BEGIN;
SET LOCAL ROLE ih35_app;
SELECT 'service identity: role=' || current_user || ' app.current_user_id=' || coalesce(nullif(current_setting('app.current_user_id', true), ''), '(not set)')
    || ' is_lucia_bypass=' || identity.is_lucia_bypass() || ' perfume.is_owner()=' || perfume.is_owner();
SAVEPOINT s;
\echo 'INSERT perfume.research_candidates as the service identity:'
INSERT INTO perfume.research_candidates (company_id, kind, value, source_type, source_url, evidence_file, found_by, decision)
  VALUES ('11111111-1111-4111-8111-111111111111', 'phone', '000-000-0000', 'own_site', 'https://example.invalid/x', 'x/01.txt', 'engine', 'queued');
ROLLBACK TO s;
\echo 'INSERT perfume.research_attempts as the service identity:'
INSERT INTO perfume.research_attempts (company_id, method, query, result_count)
  VALUES ('11111111-1111-4111-8111-111111111111', 'own_site', 'https://example.invalid', 0);
ROLLBACK TO s;
\echo 'UPDATE perfume.contact_companies (what PATCH companies/:id/details does) as the service identity:'
SELECT 'companies the service identity can see or update: ' || count(*) FROM perfume.contact_companies;
ROLLBACK;
