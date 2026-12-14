-- PERFUME — the research engine's own login: what it may read and write (ROUND 152.3).
-- Owner decision 12-14-2026: Option 1 of docs/perfume/12-14-2026-ENGINE-NIGHT-IDENTITY-OPTIONS.md, section 2. Nothing wider.
--
--   * one real row in identity.users with role ResearchEngine (no password in this file: see README-engine.md, "The engine's login")
--   * perfume.engine_switch — one row for that user; enabled = false refuses the engine's next statement
--   * perfume.is_research_engine() — role ResearchEngine AND the switch on. It has NO internal-bypass arm.
--   * research_candidates: read; insert with found_by = 'engine'; change the decision of its OWN queued rows, decided_by = 'engine'
--   * research_attempts:   insert
--   * contact_companies:   read live rows; UPDATE live rows, and a BEFORE UPDATE trigger that lets the engine change ONLY
--                          phone, other_phones, address, city, state, zip, country, website, facebook, instagram and ONLY when the
--                          old value is NULL, empty or 'Not verified'
--   * contact_people:      read live rows; INSERT of (company_id, name, title, found_in = 'engine') for a name not on that company
--   * lead_events:         INSERT of its own two history actions
-- NOT given: DELETE anywhere; any other perfume table (mailings, campaigns, prices, quotes, orders…); UPDATE of a person.
-- The existing owner-only policies are untouched; policies are permissive, so these are added beside them. No row-level-security
-- bypass is used by the engine: every statement it sends runs as ih35_app under these policies.
-- CREATE-only and idempotent. CC-3 band: HH=09 (202617840900).

-- ---------------------------------------------------------------------------------------------------- the engine's user row
-- A migration seed, not an engine statement: identity.users has FORCE ROW LEVEL SECURITY, so the seed runs as the migration.
DO $seed$
BEGIN
  PERFORM set_config('app.bypass_rls', 'lucia', true);
  IF NOT EXISTS (SELECT 1 FROM identity.users WHERE role::text = 'ResearchEngine') THEN
    INSERT INTO identity.users (email, role, first_name, last_name)
    VALUES ('research-engine@perfume-desk.invalid', 'ResearchEngine', 'Research', 'Engine');
  END IF;
  PERFORM set_config('app.bypass_rls', '', true);
END $seed$;

-- ------------------------------------------------------------------------------------------------------------- the switch
CREATE TABLE IF NOT EXISTS perfume.engine_switch (
  user_id    uuid PRIMARY KEY REFERENCES identity.users(id),
  enabled    boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES identity.users(id)
);
ALTER TABLE perfume.engine_switch ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.engine_switch FORCE ROW LEVEL SECURITY;

-- The owner reads and flips it; the engine can read its own row (that is how it learns it is off) and change nothing.
DROP POLICY IF EXISTS engine_switch_owner ON perfume.engine_switch;
CREATE POLICY engine_switch_owner ON perfume.engine_switch FOR ALL
  USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));
DROP POLICY IF EXISTS engine_switch_self_read ON perfume.engine_switch;
CREATE POLICY engine_switch_self_read ON perfume.engine_switch FOR SELECT
  USING (user_id = identity.current_user_id());

DO $seed$
BEGIN
  PERFORM set_config('app.bypass_rls', 'lucia', true);
  -- enabled = true: owner 12-14-2026, "LET IT LOGIN".
  INSERT INTO perfume.engine_switch (user_id, enabled)
  SELECT u.id, true FROM identity.users u WHERE u.role::text = 'ResearchEngine'
  ON CONFLICT (user_id) DO NOTHING;
  PERFORM set_config('app.bypass_rls', '', true);
END $seed$;

-- The role alone (switch on or off). The triggers below use it: an engine session is held to blank-only even if a policy changes.
CREATE OR REPLACE FUNCTION perfume.is_engine_session() RETURNS boolean
  LANGUAGE sql STABLE AS $$
    SELECT COALESCE(identity.current_user_role()::text = 'ResearchEngine', false)
  $$;

-- The role AND the switch. Every engine policy uses it. No bypass arm.
CREATE OR REPLACE FUNCTION perfume.is_research_engine() RETURNS boolean
  LANGUAGE sql STABLE AS $$
    SELECT perfume.is_engine_session()
       AND EXISTS (SELECT 1 FROM perfume.engine_switch s WHERE s.user_id = identity.current_user_id() AND s.enabled)
  $$;

-- ------------------------------------------------------------------------------------------------------------ the ledger
DROP POLICY IF EXISTS research_candidates_engine_read ON perfume.research_candidates;
CREATE POLICY research_candidates_engine_read ON perfume.research_candidates FOR SELECT
  USING ((SELECT perfume.is_research_engine()));

DROP POLICY IF EXISTS research_candidates_engine_insert ON perfume.research_candidates;
CREATE POLICY research_candidates_engine_insert ON perfume.research_candidates FOR INSERT
  WITH CHECK ((SELECT perfume.is_research_engine()) AND found_by = 'engine' AND (decided_by IS NULL OR decided_by = 'engine'));

-- Its own queued rows only; the row it leaves must say who decided. The column grant already limits UPDATE to the four
-- decision columns, and the append-only trigger refuses any other change.
DROP POLICY IF EXISTS research_candidates_engine_decide ON perfume.research_candidates;
CREATE POLICY research_candidates_engine_decide ON perfume.research_candidates FOR UPDATE
  USING ((SELECT perfume.is_research_engine()) AND found_by = 'engine' AND decision = 'queued')
  WITH CHECK ((SELECT perfume.is_research_engine()) AND found_by = 'engine' AND decided_by = 'engine');

DROP POLICY IF EXISTS research_attempts_engine_insert ON perfume.research_attempts;
CREATE POLICY research_attempts_engine_insert ON perfume.research_attempts FOR INSERT
  WITH CHECK ((SELECT perfume.is_research_engine()));

-- ------------------------------------------------------------------------------------------------------------- companies
DROP POLICY IF EXISTS contact_companies_engine_read ON perfume.contact_companies;
CREATE POLICY contact_companies_engine_read ON perfume.contact_companies FOR SELECT
  USING ((SELECT perfume.is_research_engine()) AND archived_at IS NULL);

DROP POLICY IF EXISTS contact_companies_engine_fill ON perfume.contact_companies;
CREATE POLICY contact_companies_engine_fill ON perfume.contact_companies FOR UPDATE
  USING ((SELECT perfume.is_research_engine()) AND archived_at IS NULL)
  WITH CHECK ((SELECT perfume.is_research_engine()) AND archived_at IS NULL);

-- BLANK ONLY, in the database. For an engine session every changed column must be one of the ten fields below and its old
-- value must be NULL, empty or 'Not verified' (an empty list for other_phones). updated_at may move with it. Code cannot skip it.
CREATE OR REPLACE FUNCTION perfume.engine_company_blank_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
  DECLARE
    o jsonb := to_jsonb(OLD);
    n jsonb := to_jsonb(NEW);
    k text;
    ov jsonb;
  BEGIN
    IF NOT perfume.is_engine_session() THEN RETURN NEW; END IF;
    -- A generated column (name_key…) has no value yet in a BEFORE trigger and cannot be set by anyone: it is not a change.
    FOR k IN SELECT e.key FROM jsonb_each(n) e
              WHERE e.value IS DISTINCT FROM o -> e.key
                AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = TG_RELID AND a.attname = e.key AND a.attgenerated <> '') LOOP
      IF k = 'updated_at' THEN CONTINUE; END IF;
      IF k NOT IN ('phone', 'other_phones', 'address', 'city', 'state', 'zip', 'country', 'website', 'facebook', 'instagram') THEN
        RAISE EXCEPTION 'research engine: column % of perfume.contact_companies is not one it may write', k USING ERRCODE = '42501';
      END IF;
      ov := o -> k;
      IF NOT (ov IS NULL OR jsonb_typeof(ov) = 'null'
              OR (jsonb_typeof(ov) = 'string' AND (btrim(ov #>> '{}') = '' OR lower(btrim(ov #>> '{}')) = 'not verified'))
              OR (jsonb_typeof(ov) = 'array' AND jsonb_array_length(ov) = 0)) THEN
        RAISE EXCEPTION 'research engine: % already has a value; the engine fills blank fields only', k USING ERRCODE = '42501';
      END IF;
    END LOOP;
    RETURN NEW;
  END $$;

-- Named to run after the table's other BEFORE UPDATE triggers (they fire in name order), so it judges the row as it will be stored.
DROP TRIGGER IF EXISTS zz_engine_company_blank_only ON perfume.contact_companies;
CREATE TRIGGER zz_engine_company_blank_only BEFORE UPDATE ON perfume.contact_companies
  FOR EACH ROW EXECUTE FUNCTION perfume.engine_company_blank_only();

-- ---------------------------------------------------------------------------------------------------------------- people
DROP POLICY IF EXISTS contact_people_engine_read ON perfume.contact_people;
CREATE POLICY contact_people_engine_read ON perfume.contact_people FOR SELECT
  USING ((SELECT perfume.is_research_engine()) AND archived_at IS NULL);

DROP POLICY IF EXISTS contact_people_engine_add ON perfume.contact_people;
CREATE POLICY contact_people_engine_add ON perfume.contact_people FOR INSERT
  WITH CHECK ((SELECT perfume.is_research_engine()) AND found_in = 'engine' AND created_by = identity.current_user_id()
              AND archived_at IS NULL);

-- An engine session may add a person as (company_id, name, title, found_in = 'engine') and nothing else, never a second person
-- with a name the company already has, and may never change a person.
CREATE OR REPLACE FUNCTION perfume.engine_person_add_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
  DECLARE
    extra jsonb;
  BEGIN
    IF NOT perfume.is_engine_session() THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' THEN
      RAISE EXCEPTION 'research engine: a person on file is never changed by the engine' USING ERRCODE = '42501';
    END IF;
    IF NEW.name IS NULL OR btrim(NEW.name) = '' OR NEW.found_in IS DISTINCT FROM 'engine' THEN
      RAISE EXCEPTION 'research engine: a person needs a name and found_in = engine' USING ERRCODE = '42501';
    END IF;
    -- every column outside (id, company_id, name, title, found_in, created_by, created_at, updated_at) must be at its empty default
    SELECT jsonb_object_agg(e.key, e.value) INTO extra
      FROM jsonb_each(to_jsonb(NEW) - 'id' - 'company_id' - 'name' - 'title' - 'found_in' - 'created_by' - 'created_at' - 'updated_at') e
     WHERE NOT (jsonb_typeof(e.value) = 'null' OR e.value = '[]'::jsonb OR e.value = 'false'::jsonb);
    IF extra IS NOT NULL THEN
      RAISE EXCEPTION 'research engine: a person is added with company, name and title only (also set: %)', extra USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM perfume.contact_people p
                WHERE p.company_id = NEW.company_id
                  AND lower(regexp_replace(btrim(p.name), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(NEW.name), '\s+', ' ', 'g'))) THEN
      RAISE EXCEPTION 'research engine: this company already has a person with that name' USING ERRCODE = '23505';
    END IF;
    RETURN NEW;
  END $$;

DROP TRIGGER IF EXISTS zz_engine_person_add_only ON perfume.contact_people;
CREATE TRIGGER zz_engine_person_add_only BEFORE INSERT OR UPDATE ON perfume.contact_people
  FOR EACH ROW EXECUTE FUNCTION perfume.engine_person_add_only();

-- --------------------------------------------------------------------------------------------------------------- history
DROP POLICY IF EXISTS lead_events_engine_insert ON perfume.lead_events;
CREATE POLICY lead_events_engine_insert ON perfume.lead_events FOR INSERT
  WITH CHECK ((SELECT perfume.is_research_engine()) AND created_by = identity.current_user_id()
              AND action IN ('engine_filled_blank', 'engine_added_person'));

-- ---------------------------------------------------------------------------------------------------------------- grants
-- engine_switch: read, and the owner's flip. Never INSERT or DELETE from the app. The other tables' grants are unchanged
-- (no DELETE on any of them for ih35_app).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ih35_app') THEN
    EXECUTE 'REVOKE ALL ON perfume.engine_switch FROM ih35_app';
    EXECUTE 'GRANT SELECT ON perfume.engine_switch TO ih35_app';
    EXECUTE 'GRANT UPDATE (enabled, updated_at, updated_by) ON perfume.engine_switch TO ih35_app';
  END IF;
END $$;
