-- PERFUME — two names per company (ROUND 175.1). Owner 12-16-2026 04:53 CT, verbatim: "you can have both names, jpa international,
-- llc dba jpa duty free, the doing business as."
--
--   * perfume.contact_companies.legal_name — the registered name, from the company's own site, an official registry or the owner's
--     own mail (invoice, letterhead, signature). FILL-BLANK ONLY: once set it is never replaced by another value.
--   * perfume.contact_companies.legal_name_source — where it came from: own_site | registry | mail | owner.
--   * name is unchanged and stays the TRADE name (the doing-business-as) the owner sees first. Nothing is renamed, nothing is
--     backfilled. Display: "<legal_name> dba <name>" when the two differ, else "<name>".
--   * The research engine's blank-only trigger (perfume.engine_company_blank_only) may now fill legal_name and legal_name_source,
--     blank only — every other column it may write is unchanged (list as of 202617850900).
-- Idempotent (ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE). Guard: scripts/verify-legal-name-never-overwrites-trade-name.mjs.
-- CC-1 band HH=00, claimed in CLAIMED-MIGRATION-NUMBERS.json (#30899).

ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS legal_name text;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS legal_name_source text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contact_companies_legal_name_source_chk'
                   AND conrelid = 'perfume.contact_companies'::regclass) THEN
    ALTER TABLE perfume.contact_companies ADD CONSTRAINT contact_companies_legal_name_source_chk
      CHECK (legal_name_source IS NULL OR legal_name_source IN ('own_site', 'registry', 'mail', 'owner'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contact_companies_legal_name_len_chk'
                   AND conrelid = 'perfume.contact_companies'::regclass) THEN
    ALTER TABLE perfume.contact_companies ADD CONSTRAINT contact_companies_legal_name_len_chk
      CHECK (legal_name IS NULL OR length(legal_name) <= 300);
  END IF;
END $$;

-- Search matches the registered name too ("JPA International" finds the record filed as Jpadutyfree).
CREATE INDEX IF NOT EXISTS idx_perfume_contact_companies_legal_name_lower
  ON perfume.contact_companies (lower(legal_name)) WHERE legal_name IS NOT NULL;

-- 0065 pattern, re-asserted (already true since 202616740100): forced RLS, the app role's table grant covers the new columns.
ALTER TABLE perfume.contact_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.contact_companies FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON perfume.contact_companies TO ih35_app;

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
      -- name is the owner's trade name: it is not in this list, so the engine can never write it.
      IF k NOT IN ('phone', 'other_phones', 'address', 'city', 'state', 'zip', 'country', 'website', 'facebook', 'instagram',
                   'google_place_id', 'maps_uri', 'google_business_status', 'google_fetched_at', 'legal_name', 'legal_name_source') THEN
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
