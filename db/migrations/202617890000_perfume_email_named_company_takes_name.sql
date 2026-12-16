-- PERFUME — a company named after an email takes its verified business name (ROUND 175.2).
--
-- 458 live companies (11:10Z 12-16-2026) carry an email in name ("_contabilidad.perfumeria@gmail.com"): a placeholder the import
-- left behind, not a trade name the owner typed. ROUND 175.1 keeps name untouched by research; this is its one exception:
--   * name LIKE '%@%' (name_is_email, the test the export and every lane use) AND a legal name is on file from a verified source
--     (legal_name_source own_site | registry | mail | owner) -> name takes the legal name. Nothing else ever renames by research.
--   * A company whose name is not an email keeps its trade name forever.
-- The app writes it through apps/backend/src/perfume/email-named-company.ts (promoteEmailNamedCompany). For the research engine's
-- login the blank-only trigger below holds the same rule: name may change ONLY from an email to the legal name on file, verified,
-- itself not an email. Every other column is exactly as in 202617880000. Idempotent (CREATE OR REPLACE), nothing backfilled here.
-- CC-1 band HH=00, claimed in CLAIMED-MIGRATION-NUMBERS.json (#30906). Guard: scripts/verify-email-named-company-may-be-renamed.mjs.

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
      -- ROUND 175.2: name only from an email to the verified legal name on file — never a trade name, never to an email.
      IF k = 'name' THEN
        IF (o ->> 'name') LIKE '%@%' AND (n ->> 'name') NOT LIKE '%@%' AND btrim(n ->> 'name') <> ''
           AND (n ->> 'name') = (n ->> 'legal_name') AND (n ->> 'legal_name_source') IN ('own_site', 'registry', 'mail', 'owner') THEN
          CONTINUE;
        END IF;
        RAISE EXCEPTION 'research engine: name is the owner''s trade name; only a name that is an email takes the verified legal name' USING ERRCODE = '42501';
      END IF;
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
