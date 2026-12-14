-- PERFUME — Contact Match Engine: a Google business listing as a ledger source (ROUND 162.3).
-- The app already looks companies up on Google Places (apps/backend/src/perfume/google-prospects.ts searchText, key
-- GOOGLE_PLACES_API_KEY on the API service). The engine now asks for one listing per company through its own route
-- (POST /api/v1/perfume/research/engine/google-place); the route judges the listing (contact-match.rules.ts
-- googlePlaceVerdict) and writes the ledger rows itself with source_type 'google_place'.
--
--   * research_candidates.source_type gains 'google_place' (the CHECK is the same 14 values as SourceType in the rules file)
--   * research_candidates.kind gains 'zip', 'google_place_id', 'maps_uri'
--   * perfume.engine_company_blank_only(): the engine may also fill google_place_id, maps_uri, google_business_status and
--     google_fetched_at — still ONLY when the old value is NULL, empty or 'Not verified'. Nothing on file is ever changed.
--   * lead_events: the engine may also write action engine_google_place_closed (a closed listing, as a note)
--
-- Idempotent: each CHECK is dropped if present and added again; the function is CREATE OR REPLACE. No row is changed or
-- removed (the ledger's append-only triggers stay). Guards: tools/guards/research-ledger-append-only.mjs (source-type lists
-- agree), scripts/verify-google-place-accept-rule.mjs (a listing with a different site and no phone match is never applied).
-- CC-3 band HH=09.

ALTER TABLE perfume.research_candidates DROP CONSTRAINT IF EXISTS research_candidates_source_type_check;
ALTER TABLE perfume.research_candidates ADD CONSTRAINT research_candidates_source_type_check
  CHECK (source_type IN ('own_site', 'own_social', 'tenant_page', 'registry', 'linkedin', 'owner_mail', 'owner_phone_card',
                         'owner_ruling', 'search_summary', 'directory', 'people_search', 'press', 'import', 'google_place'));

ALTER TABLE perfume.research_candidates DROP CONSTRAINT IF EXISTS research_candidates_kind_check;
ALTER TABLE perfume.research_candidates ADD CONSTRAINT research_candidates_kind_check
  CHECK (kind IN ('phone', 'address', 'city', 'state', 'country', 'website', 'facebook', 'instagram', 'linkedin', 'person_name',
                  'person_title', 'company_name', 'belongs_to_company', 'zip', 'google_place_id', 'maps_uri'));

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
      IF k NOT IN ('phone', 'other_phones', 'address', 'city', 'state', 'zip', 'country', 'website', 'facebook', 'instagram',
                   'google_place_id', 'maps_uri', 'google_business_status', 'google_fetched_at') THEN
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

-- A permanently closed listing is a note in the company's history, never contact data: the engine may write that one
-- event too (its other two actions unchanged).
DROP POLICY IF EXISTS lead_events_engine_insert ON perfume.lead_events;
CREATE POLICY lead_events_engine_insert ON perfume.lead_events FOR INSERT
  WITH CHECK ((SELECT perfume.is_research_engine()) AND created_by = identity.current_user_id()
              AND action IN ('engine_filled_blank', 'engine_added_person', 'engine_google_place_closed'));
