-- ROUND 152.3 — what the research engine's login can and cannot do, proved against a LOCAL database that has the perfume
-- migrations applied (never production: it inserts test rows). Run: psql -d <local db> -v ON_ERROR_STOP=1 -f <this file>
-- Every block runs as ih35_app with the engine's user id, exactly as the backend does (withCurrentUser). The whole file is
-- one transaction that ends in ROLLBACK. A line "PROOF FAILED" raises; the last line printed is "ENGINE IDENTITY PROOF OK".
\set QUIET on
BEGIN;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS other_phones text[] NOT NULL DEFAULT '{}';
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS zip text;
INSERT INTO perfume.contact_companies (id, name, source, phone, address, website, city)
VALUES ('00000000-0000-4000-8000-000000000001', 'Proof Company', 'SRC', '+1 305 555 0100', NULL, 'Not verified', '');
INSERT INTO perfume.contact_companies (id, name, source, archived_at)
VALUES ('00000000-0000-4000-8000-000000000002', 'Proof Archived', 'SRC', now());
INSERT INTO perfume.contact_people (id, company_id, name) VALUES ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 'Ana  Perez');
INSERT INTO perfume.research_candidates (id, company_id, kind, value, source_type, source_url, found_by, score)
VALUES ('00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000001', 'address', '1 Main St', 'own_site', 'https://proof.example/contact', 'engine', 90),
       ('00000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000001', 'phone', '+1 305 555 0199', 'own_site', 'https://proof.example/contact', 'cc3', 90);

SELECT id::text AS engine_id FROM identity.users WHERE role::text = 'ResearchEngine' \gset
SET LOCAL ROLE ih35_app;
SELECT set_config('app.current_user_id', :'engine_id', true) AS engine_user_set \gset
\set QUIET off

CREATE OR REPLACE FUNCTION pg_temp.refused(stmt text, label text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  BEGIN
    EXECUTE stmt; GET DIAGNOSTICS n = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN RETURN 'ok  refused   ' || label || '  [' || SQLSTATE || ']';
  END;
  IF n = 0 THEN RETURN 'ok  no row    ' || label; END IF;
  RAISE EXCEPTION 'PROOF FAILED: the engine could: %', label;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.allowed(stmt text, label text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  EXECUTE stmt; GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'PROOF FAILED: the engine could not: %', label; END IF;
  RETURN 'ok  allowed   ' || label;
END $$;

SELECT perfume.is_research_engine() AS engine_on, perfume.is_owner() AS is_owner;
-- blank only
SELECT pg_temp.allowed($$UPDATE perfume.contact_companies SET address = '1 Main St', updated_at = now() WHERE id = '00000000-0000-4000-8000-000000000001'$$, 'fill a NULL address');
SELECT pg_temp.allowed($$UPDATE perfume.contact_companies SET website = 'https://proof.example' WHERE id = '00000000-0000-4000-8000-000000000001'$$, 'fill a website that says Not verified');
SELECT pg_temp.allowed($$UPDATE perfume.contact_companies SET city = 'Miami' WHERE id = '00000000-0000-4000-8000-000000000001'$$, 'fill an empty city');
SELECT pg_temp.refused($$UPDATE perfume.contact_companies SET phone = '+1 305 555 0199' WHERE id = '00000000-0000-4000-8000-000000000001'$$, 'overwrite a filled phone');
SELECT pg_temp.refused($$UPDATE perfume.contact_companies SET address = '2 Other St' WHERE id = '00000000-0000-4000-8000-000000000001'$$, 'overwrite the address it just filled');
SELECT pg_temp.refused($$UPDATE perfume.contact_companies SET name = 'Renamed' WHERE id = '00000000-0000-4000-8000-000000000001'$$, 'change a company name');
SELECT pg_temp.refused($$UPDATE perfume.contact_companies SET archived_at = now() WHERE id = '00000000-0000-4000-8000-000000000001'$$, 'archive a company');
SELECT pg_temp.refused($$UPDATE perfume.contact_companies SET address = 'x' WHERE id = '00000000-0000-4000-8000-000000000002'$$, 'write an archived company');
SELECT pg_temp.refused($$DELETE FROM perfume.contact_companies WHERE id = '00000000-0000-4000-8000-000000000001'$$, 'delete a company');
SELECT pg_temp.refused($$INSERT INTO perfume.contact_companies (name, source) VALUES ('New by engine', 'SRC')$$, 'create a company');
-- people
SELECT pg_temp.allowed($$INSERT INTO perfume.contact_people (company_id, name, title, found_in, created_by) VALUES ('00000000-0000-4000-8000-000000000001', 'Luis Mora', 'Buyer', 'engine', identity.current_user_id())$$, 'add a person (name, title)');
SELECT pg_temp.refused($$INSERT INTO perfume.contact_people (company_id, name, found_in, created_by) VALUES ('00000000-0000-4000-8000-000000000001', 'ana perez', 'engine', identity.current_user_id())$$, 'add a person whose name the company already has');
SELECT pg_temp.refused($$INSERT INTO perfume.contact_people (company_id, name, email, found_in, created_by) VALUES ('00000000-0000-4000-8000-000000000001', 'Eva Ruiz', 'eva@proof.example', 'engine', identity.current_user_id())$$, 'add a person with an email');
SELECT pg_temp.refused($$INSERT INTO perfume.contact_people (company_id, name, found_in, created_by) VALUES ('00000000-0000-4000-8000-000000000001', 'Eva Ruiz', 'website', identity.current_user_id())$$, 'add a person not marked engine');
SELECT pg_temp.refused($$UPDATE perfume.contact_people SET title = 'CEO' WHERE id = '00000000-0000-4000-8000-000000000003'$$, 'change a person');
SELECT pg_temp.refused($$DELETE FROM perfume.contact_people WHERE id = '00000000-0000-4000-8000-000000000003'$$, 'delete a person');
-- ledger
SELECT pg_temp.allowed($$INSERT INTO perfume.research_candidates (company_id, kind, value, source_type, source_url, found_by) VALUES ('00000000-0000-4000-8000-000000000001', 'phone', '+1 305 555 0111', 'own_site', 'https://proof.example/', 'engine')$$, 'insert a candidate found_by engine');
SELECT pg_temp.refused($$INSERT INTO perfume.research_candidates (company_id, kind, value, source_type, source_url, found_by) VALUES ('00000000-0000-4000-8000-000000000001', 'phone', '+1 305 555 0112', 'own_site', 'https://proof.example/', 'lead')$$, 'insert a candidate as someone else');
SELECT pg_temp.allowed($$UPDATE perfume.research_candidates SET decision = 'applied', reason = 'filled blank', decided_at = now(), decided_by = 'engine' WHERE id = '00000000-0000-4000-8000-000000000004'$$, 'decide its own queued candidate');
SELECT pg_temp.refused($$UPDATE perfume.research_candidates SET decision = 'queued', decided_by = 'engine' WHERE id = '00000000-0000-4000-8000-000000000004'$$, 're-decide a candidate that is no longer queued');
SELECT pg_temp.refused($$UPDATE perfume.research_candidates SET decision = 'applied', decided_by = 'engine' WHERE id = '00000000-0000-4000-8000-000000000005'$$, 'decide a candidate a person found');
SELECT pg_temp.refused($$DELETE FROM perfume.research_candidates WHERE id = '00000000-0000-4000-8000-000000000004'$$, 'delete a candidate');
SELECT pg_temp.allowed($$INSERT INTO perfume.research_attempts (company_id, method, query) VALUES ('00000000-0000-4000-8000-000000000001', 'own_site', 'proof')$$, 'insert an attempt');
SELECT pg_temp.refused($$DELETE FROM perfume.research_attempts WHERE company_id = '00000000-0000-4000-8000-000000000001'$$, 'delete an attempt');
-- history
SELECT pg_temp.allowed($$INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by) VALUES ('company', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'engine_filled_blank', '{}', identity.current_user_id())$$, 'write its history row');
SELECT pg_temp.refused($$INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by) VALUES ('company', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'details_edited', '{}', identity.current_user_id())$$, 'write a history row of another kind');
SELECT pg_temp.refused($$DELETE FROM perfume.lead_events WHERE company_id = '00000000-0000-4000-8000-000000000001'$$, 'delete history');
-- every other perfume table: no row is visible and none can be written
DO $$
DECLARE t record; n bigint; seen text := '';
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
            WHERE ns.nspname = 'perfume' AND c.relkind = 'r'
              AND c.relname NOT IN ('contact_companies', 'contact_people', 'research_candidates', 'research_attempts', 'lead_events', 'engine_switch') LOOP
    BEGIN
      EXECUTE format('SELECT count(*) FROM perfume.%I', t.relname) INTO n;
    EXCEPTION WHEN insufficient_privilege THEN n := 0;
    END;
    IF n > 0 THEN RAISE EXCEPTION 'PROOF FAILED: the engine can read perfume.% (% rows)', t.relname, n; END IF;
    seen := seen || t.relname || ' ';
  END LOOP;
  RAISE NOTICE 'ok  no row readable in: %', seen;
END $$;
SELECT pg_temp.refused($$SELECT 1 FROM perfume.lead_events LIMIT 1$$, 'read history');
SELECT pg_temp.refused($$SELECT 1 FROM perfume.research_attempts LIMIT 1$$, 'read attempts');
SELECT pg_temp.refused($$UPDATE perfume.engine_switch SET enabled = true$$, 'flip its own switch');
-- the switch: off refuses the next statement
RESET ROLE;
UPDATE perfume.engine_switch SET enabled = false;
SET LOCAL ROLE ih35_app;
SELECT perfume.is_research_engine() AS engine_on_after_switch_off;
SELECT pg_temp.refused($$UPDATE perfume.contact_companies SET state = 'FL' WHERE id = '00000000-0000-4000-8000-000000000001'$$, 'fill a blank with the switch off');
SELECT pg_temp.refused($$INSERT INTO perfume.research_candidates (company_id, kind, value, source_type, source_url, found_by) VALUES ('00000000-0000-4000-8000-000000000001', 'phone', '+1 305 555 0113', 'own_site', 'https://proof.example/', 'engine')$$, 'insert a candidate with the switch off');
SELECT pg_temp.refused($$SELECT 1 FROM perfume.contact_companies LIMIT 1$$, 'read a company with the switch off');
\echo ENGINE IDENTITY PROOF OK
ROLLBACK;
