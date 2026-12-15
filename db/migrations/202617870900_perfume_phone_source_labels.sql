-- PERFUME — phone / address source law (ROUND 171.3, owner 12-14-2026). Every phone carries a source and a visible label:
--   * CELL   — from the owner's phone contacts: the PERSON's, first in that person's list;
--   * DIRECT — from an email signature: that person's;
--   * OFFICE — from a website, registry or search engine: the COMPANY's, NEVER copied onto a person;
--   * COMPANY MAIN — a company number found on a person row: labelled, shown apart, never this person's own.
-- DO NOT DELETE ANY DATA (owner law): nothing leaves perfume.contact_people.phones. A company number on a person is LABELLED
-- 'company main' and the screens leave it out of the person's own list.
--
--   * contact_people.phone_labels jsonb (NULL = none): { "<last 10 digits>": {"label": ..., "source": ..., "at": ...} }.
--     Nullable on purpose: the research engine's add-only trigger allows only empty / NULL extra columns.
--   * perfume.phone_key10(text), perfume.phone_label_rank(text), perfume.person_own_phones(phones, labels): the person's own numbers,
--     cell first, company numbers left out.
--   * trigger person_phone_labels (BEFORE INSERT OR UPDATE OF phones, company_id): any number on a person that equals the company's
--     phone or other_phones and has no label yet is labelled 'company main'. A writer that knows better (a cell picked from the owner's
--     phone contacts) labels it itself first.
--   * trigger phone_contact_cell_labels: assigning one of his phone contacts to a person labels that card's numbers 'cell'.
--   * one pass: cells from the phone contacts assigned to the person, directs from mail signatures, then company numbers;
--     a company number is never labelled cell or direct.
-- Idempotent. Guard: scripts/verify-no-company-number-on-person.mjs. CC-3 band HH=09.

ALTER TABLE perfume.contact_people ADD COLUMN IF NOT EXISTS phone_labels jsonb;

CREATE OR REPLACE FUNCTION perfume.phone_key10(t text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT nullif(right(regexp_replace(coalesce(t, ''), '\D', '', 'g'), 10), '')
  $$;

CREATE OR REPLACE FUNCTION perfume.phone_label_rank(label text) RETURNS integer
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT CASE label WHEN 'cell' THEN 1 WHEN 'direct' THEN 2 WHEN 'office' THEN 4 WHEN 'company main' THEN 9 ELSE 3 END
  $$;

-- The company's own numbers (phone + other_phones), as 10-digit keys.
CREATE OR REPLACE FUNCTION perfume.company_phone_keys(cid uuid) RETURNS text[]
  LANGUAGE sql STABLE AS $$
    SELECT coalesce(array_agg(DISTINCT k) FILTER (WHERE length(k) = 10), '{}')
      FROM perfume.contact_companies c,
           LATERAL unnest(array_append(coalesce(c.other_phones, '{}'), c.phone)) x,
           LATERAL perfume.phone_key10(x) k
     WHERE c.id = cid
  $$;

-- The person's own numbers: cell first, then direct, then the rest; company numbers left out.
CREATE OR REPLACE FUNCTION perfume.person_own_phones(phones text[], labels jsonb) RETURNS text[]
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT coalesce(array_agg(x ORDER BY perfume.phone_label_rank(coalesce(labels, '{}'::jsonb) -> perfume.phone_key10(x) ->> 'label'), n), '{}')
      FROM unnest(coalesce(phones, '{}')) WITH ORDINALITY AS t(x, n)
     WHERE coalesce(coalesce(labels, '{}'::jsonb) -> perfume.phone_key10(x) ->> 'label', '') <> 'company main'
  $$;

CREATE OR REPLACE FUNCTION perfume.person_phone_labels() RETURNS trigger
  LANGUAGE plpgsql AS $$
  DECLARE
    co_keys text[];
    k text;
    x text;
    labels jsonb := coalesce(NEW.phone_labels, '{}'::jsonb);
    changed boolean := false;
  BEGIN
    IF NEW.company_id IS NULL OR cardinality(coalesce(NEW.phones, '{}')) = 0 THEN RETURN NEW; END IF;
    co_keys := perfume.company_phone_keys(NEW.company_id);
    IF co_keys IS NULL OR cardinality(co_keys) = 0 THEN RETURN NEW; END IF;
    FOREACH x IN ARRAY NEW.phones LOOP
      k := perfume.phone_key10(x);
      IF k IS NOT NULL AND length(k) = 10 AND k = ANY (co_keys) AND NOT labels ? k THEN
        labels := labels || jsonb_build_object(k, jsonb_build_object('label', 'company main', 'source', 'company', 'at', now()));
        changed := true;
      END IF;
    END LOOP;
    IF changed THEN NEW.phone_labels := labels; END IF;
    RETURN NEW;
  END $$;
DROP TRIGGER IF EXISTS person_phone_labels ON perfume.contact_people;
CREATE TRIGGER person_phone_labels BEFORE INSERT OR UPDATE OF phones, company_id ON perfume.contact_people
  FOR EACH ROW EXECUTE FUNCTION perfume.person_phone_labels();

-- CELL: when one of the owner's phone contacts is assigned to a person, that card's numbers on the person are labelled 'cell'
-- (the person's own, first in their list) — except a number that is the company's: the office line saved under a name stays 'company main'.
CREATE OR REPLACE FUNCTION perfume.phone_contact_cell_labels() RETURNS trigger
  LANGUAGE plpgsql AS $$
  DECLARE
    add jsonb;
  BEGIN
    IF NEW.assigned_person_id IS NULL OR NEW.assigned_person_id IS NOT DISTINCT FROM OLD.assigned_person_id THEN RETURN NEW; END IF;
    SELECT jsonb_object_agg(k, jsonb_build_object('label', 'cell', 'source', 'phone_contacts', 'at', now())) INTO add
      FROM perfume.contact_people p, LATERAL unnest(p.phones) x, LATERAL perfume.phone_key10(x) k
     WHERE p.id = NEW.assigned_person_id AND length(k) = 10 AND k = ANY (NEW.phone_keys)
       AND NOT coalesce(p.phone_labels, '{}'::jsonb) ? k AND NOT k = ANY (perfume.company_phone_keys(p.company_id));
    IF add IS NOT NULL THEN
      UPDATE perfume.contact_people SET phone_labels = add || coalesce(phone_labels, '{}'::jsonb) WHERE id = NEW.assigned_person_id;
    END IF;
    RETURN NEW;
  END $$;
DROP TRIGGER IF EXISTS phone_contact_cell_labels ON perfume.phone_contacts;
CREATE TRIGGER phone_contact_cell_labels AFTER INSERT OR UPDATE OF assigned_person_id ON perfume.phone_contacts
  FOR EACH ROW EXECUTE FUNCTION perfume.phone_contact_cell_labels();

-- ---------------------------------------------------------------------------------------------------- one pass (labels only)
-- 1. CELL: a number on the person that is on a phone contact assigned to that person.
WITH hit AS (
  SELECT p.id, jsonb_object_agg(perfume.phone_key10(x), jsonb_build_object('label', 'cell', 'source', 'phone_contacts', 'at', now())) AS add
    FROM perfume.contact_people p
    CROSS JOIN LATERAL unnest(p.phones) x
    JOIN perfume.phone_contacts pc ON pc.assigned_person_id = p.id AND perfume.phone_key10(x) = ANY (pc.phone_keys)
   WHERE length(coalesce(perfume.phone_key10(x), '')) = 10
     AND NOT coalesce(p.phone_labels, '{}'::jsonb) ? perfume.phone_key10(x)
     AND NOT perfume.phone_key10(x) = ANY (perfume.company_phone_keys(p.company_id))
   GROUP BY p.id)
UPDATE perfume.contact_people p SET phone_labels = hit.add || coalesce(p.phone_labels, '{}'::jsonb) FROM hit WHERE hit.id = p.id;

-- 2. DIRECT: a number a mail signature gave this person (contact_origins "Mail signature … · <email> · phone <number>").
WITH sig AS (
  SELECT DISTINCT p.id, perfume.phone_key10(substring(o.detail from 'phone (.+)$')) AS k
    FROM perfume.contact_origins o
    JOIN perfume.contact_people p ON p.company_id = o.company_id AND p.email IS NOT NULL AND position(lower(p.email) in lower(o.detail)) > 0
   WHERE o.how = 'Mail signature' AND o.detail ~ 'phone .+$'),
hit AS (
  SELECT p.id, jsonb_object_agg(s.k, jsonb_build_object('label', 'direct', 'source', 'signature', 'at', now())) AS add
    FROM sig s JOIN perfume.contact_people p ON p.id = s.id
   WHERE length(coalesce(s.k, '')) = 10 AND s.k = ANY (perfume.phone_keys(p.phones)) AND NOT coalesce(p.phone_labels, '{}'::jsonb) ? s.k
     AND NOT s.k = ANY (perfume.company_phone_keys(p.company_id))
   GROUP BY p.id)
UPDATE perfume.contact_people p SET phone_labels = hit.add || coalesce(p.phone_labels, '{}'::jsonb) FROM hit WHERE hit.id = p.id;

-- 3. COMPANY MAIN: the company's phone or other_phones on a person, not labelled above. Labelled, never removed.
WITH hit AS (
  SELECT p.id, jsonb_object_agg(k, jsonb_build_object('label', 'company main', 'source', 'company', 'at', now())) AS add
    FROM perfume.contact_people p, LATERAL unnest(p.phones) x, LATERAL perfume.phone_key10(x) k
   WHERE length(k) = 10 AND k = ANY (perfume.company_phone_keys(p.company_id))
     AND NOT coalesce(p.phone_labels, '{}'::jsonb) ? k
   GROUP BY p.id)
UPDATE perfume.contact_people p SET phone_labels = hit.add || coalesce(p.phone_labels, '{}'::jsonb) FROM hit WHERE hit.id = p.id;
