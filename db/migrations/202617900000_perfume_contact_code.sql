-- PERFUME — contact code (ROUND 176.1). Owner 12-16-2026 05:32 / 05:36 CT: a number in front of every contact so the lists sort and
-- group by source, the SAME number on every address of one entity ("yes whichever number you want to use its the same for me ... i can
-- sort by number as well").
--
-- THE NUMBER BELONGS TO THE COMPANY; every person and address under it shows it. 5 digits, the first names the source:
--   10001-29999 leaked  ·  30001-49999 his own mail  ·  50001-69999 his cel contacts only.
-- A company both leaked and in his mail takes the mail band (its Leaked origin stays). A company with a cel card and an email keeps its
-- email-band code. A company with none of the three (research only) carries no code.
-- The band tests are the list's own (apps/backend/src/perfume/contacts.service.ts ORIGIN_SQL): mail = an Email origin or an Email
-- signature / invoice read, or a 'Master Database' company with no origin row; leaked = 'Leaked email' / 'Shared list (Kumar)';
-- cel = a 'Phone contact' origin or a phone card put on one of its people. Enrichment steps are never an origin.
--
-- SEEDED ONCE below (each band alphabetically by the company's lowest email, by name when it has none), THEN FROZEN:
--   * a code, once set, is never changed or cleared (trigger zz_contact_code_frozen — every session, the owner's too);
--   * a new company takes the NEXT FREE number of its band (max + 1) — never an insert into the order, never a renumber;
--   * contact_code_band records the band the code was given in; a CHECK holds the code inside it.
-- Idempotent: ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE, the seed only fills companies without a code.
-- CC-1 band HH=00, claimed in CLAIMED-MIGRATION-NUMBERS.json (#30910). Guard: scripts/verify-contact-code-stable.mjs.

ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS contact_code integer;
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS contact_code_band text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contact_companies_contact_code_band_chk'
                   AND conrelid = 'perfume.contact_companies'::regclass) THEN
    ALTER TABLE perfume.contact_companies ADD CONSTRAINT contact_companies_contact_code_band_chk CHECK (
      (contact_code IS NULL AND contact_code_band IS NULL)
      OR (contact_code_band = 'leaked' AND contact_code BETWEEN 10001 AND 29999)
      OR (contact_code_band = 'mail'   AND contact_code BETWEEN 30001 AND 49999)
      OR (contact_code_band = 'cel'    AND contact_code BETWEEN 50001 AND 69999));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_perfume_contact_companies_contact_code
  ON perfume.contact_companies (contact_code) WHERE contact_code IS NOT NULL;

-- 0065 pattern, re-asserted: forced RLS, the app role's table grant covers the new columns.
ALTER TABLE perfume.contact_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.contact_companies FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON perfume.contact_companies TO ih35_app;

-- Which band a company belongs in NOW (mail > leaked > cel), or NULL. Only used to give a code to a company that has none.
CREATE OR REPLACE FUNCTION perfume.contact_code_band_of(p_company uuid) RETURNS text
  LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM perfume.contact_origins o WHERE o.company_id = p_company
                   AND coalesce(o.how, '') NOT IN ('Phone E.164 repair', 'Contact info lookup', 'Email domain', 'e3-verdict')
                   AND (o.source_kind = 'Email' OR o.how IN ('Email signature', 'Email invoice')))
      OR EXISTS (SELECT 1 FROM perfume.contact_companies co WHERE co.id = p_company AND co.source = 'Master Database'
                   AND NOT EXISTS (SELECT 1 FROM perfume.contact_origins o WHERE o.company_id = co.id)) THEN 'mail'
    WHEN EXISTS (SELECT 1 FROM perfume.contact_origins o WHERE o.company_id = p_company
                   AND coalesce(o.how, '') NOT IN ('Phone E.164 repair', 'Contact info lookup', 'Email domain', 'e3-verdict')
                   AND o.source_kind IN ('Leaked email', 'Shared list (Kumar)')) THEN 'leaked'
    WHEN EXISTS (SELECT 1 FROM perfume.contact_origins o WHERE o.company_id = p_company
                   AND coalesce(o.how, '') NOT IN ('Phone E.164 repair', 'Contact info lookup', 'Email domain', 'e3-verdict')
                   AND o.source_kind = 'Phone contact')
      OR EXISTS (SELECT 1 FROM perfume.phone_contacts pc JOIN perfume.contact_people pp ON pp.id = pc.assigned_person_id
                   WHERE pp.company_id = p_company AND pc.archived_at IS NULL) THEN 'cel'
    ELSE NULL END
$$;

-- The one writer of a code: a live company without one takes the next free number of its band. Never touches a company with a code.
CREATE OR REPLACE FUNCTION perfume.assign_contact_code(p_company uuid) RETURNS integer
  LANGUAGE plpgsql AS $$
  DECLARE
    b text; lo int; hi int; nxt int; cur int;
  BEGIN
    IF p_company IS NULL THEN RETURN NULL; END IF;
    SELECT contact_code INTO cur FROM perfume.contact_companies WHERE id = p_company AND archived_at IS NULL AND merged_into_id IS NULL;
    IF NOT FOUND OR cur IS NOT NULL THEN RETURN cur; END IF;
    b := perfume.contact_code_band_of(p_company);
    IF b IS NULL THEN RETURN NULL; END IF;
    lo := CASE b WHEN 'leaked' THEN 10001 WHEN 'mail' THEN 30001 ELSE 50001 END;
    hi := lo + 19998;
    -- One writer at a time: two new companies never take the same next number.
    PERFORM pg_advisory_xact_lock(hashtext('perfume.contact_code'));
    SELECT greatest(coalesce(max(contact_code), lo - 1), lo - 1) + 1 INTO nxt
      FROM perfume.contact_companies WHERE contact_code BETWEEN lo AND hi;
    IF nxt > hi THEN RAISE EXCEPTION 'contact code band % is full', b; END IF;
    UPDATE perfume.contact_companies SET contact_code = nxt, contact_code_band = b
     WHERE id = p_company AND contact_code IS NULL;
    RETURN nxt;
  END $$;

-- FROZEN: a code (and its band) once set is never changed or cleared, by anyone.
CREATE OR REPLACE FUNCTION perfume.contact_code_frozen() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    IF OLD.contact_code IS NOT NULL AND (NEW.contact_code IS DISTINCT FROM OLD.contact_code OR NEW.contact_code_band IS DISTINCT FROM OLD.contact_code_band) THEN
      RAISE EXCEPTION 'contact code % is permanent; it is never changed', OLD.contact_code USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END $$;
DROP TRIGGER IF EXISTS zz_contact_code_frozen ON perfume.contact_companies;
CREATE TRIGGER zz_contact_code_frozen BEFORE UPDATE ON perfume.contact_companies
  FOR EACH ROW EXECUTE FUNCTION perfume.contact_code_frozen();

-- New companies: a code as soon as their band is known (an origin row, a phone card on one of their people, or the company itself).
CREATE OR REPLACE FUNCTION perfume.contact_code_after_origin() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN PERFORM perfume.assign_contact_code(NEW.company_id); RETURN NULL; END $$;
DROP TRIGGER IF EXISTS zz_contact_code_after_origin ON perfume.contact_origins;
CREATE TRIGGER zz_contact_code_after_origin AFTER INSERT ON perfume.contact_origins
  FOR EACH ROW EXECUTE FUNCTION perfume.contact_code_after_origin();

CREATE OR REPLACE FUNCTION perfume.contact_code_after_card() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.assigned_person_id IS NOT NULL THEN
      PERFORM perfume.assign_contact_code((SELECT company_id FROM perfume.contact_people WHERE id = NEW.assigned_person_id));
    END IF;
    RETURN NULL;
  END $$;
DROP TRIGGER IF EXISTS zz_contact_code_after_card ON perfume.phone_contacts;
CREATE TRIGGER zz_contact_code_after_card AFTER INSERT OR UPDATE OF assigned_person_id ON perfume.phone_contacts
  FOR EACH ROW EXECUTE FUNCTION perfume.contact_code_after_card();

CREATE OR REPLACE FUNCTION perfume.contact_code_after_company() RETURNS trigger
  LANGUAGE plpgsql AS $$
  BEGIN PERFORM perfume.assign_contact_code(NEW.id); RETURN NULL; END $$;
DROP TRIGGER IF EXISTS zz_contact_code_after_company ON perfume.contact_companies;
CREATE TRIGGER zz_contact_code_after_company AFTER INSERT ON perfume.contact_companies
  FOR EACH ROW EXECUTE FUNCTION perfume.contact_code_after_company();

-- THE SEED (once): each band alphabetically by the company's lowest email (its live people's email / other emails), by name when it
-- has none, then id; numbers continue after the highest code already in the band, so a re-run only appends companies still without one.
WITH bands AS (
  SELECT co.id, perfume.contact_code_band_of(co.id) AS band,
         coalesce((SELECT min(lower(btrim(e))) FROM perfume.contact_people p
                     CROSS JOIN LATERAL unnest(array_prepend(p.email, coalesce(p.other_emails, '{}'::text[]))) AS e
                    WHERE p.company_id = co.id AND p.archived_at IS NULL AND btrim(coalesce(e, '')) <> ''),
                  lower(btrim(coalesce(co.name, '')))) AS sort_key
    FROM perfume.contact_companies co
   WHERE co.archived_at IS NULL AND co.merged_into_id IS NULL AND co.contact_code IS NULL
), numbered AS (
  SELECT b.id, b.band,
         (SELECT greatest(coalesce(max(x.contact_code), base.lo - 1), base.lo - 1) FROM perfume.contact_companies x
           WHERE x.contact_code BETWEEN base.lo AND base.lo + 19998)
         + row_number() OVER (PARTITION BY b.band ORDER BY b.sort_key, b.id) AS code
    FROM bands b
    CROSS JOIN LATERAL (SELECT CASE b.band WHEN 'leaked' THEN 10001 WHEN 'mail' THEN 30001 ELSE 50001 END AS lo) base
   WHERE b.band IS NOT NULL
)
UPDATE perfume.contact_companies co SET contact_code = n.code, contact_code_band = n.band
  FROM numbered n WHERE co.id = n.id AND co.contact_code IS NULL;

-- The research engine's blank-only trigger: the list of 202617890000 plus contact_code / contact_code_band (blank only — and frozen
-- above for everyone). The name arm (ROUND 175.2) is unchanged.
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
                   'google_place_id', 'maps_uri', 'google_business_status', 'google_fetched_at', 'legal_name', 'legal_name_source',
                   'contact_code', 'contact_code_band') THEN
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
