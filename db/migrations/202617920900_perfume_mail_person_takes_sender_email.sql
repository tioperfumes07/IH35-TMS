-- PERFUME — a person the engine added from the owner's mail takes the sender's address (ROUND 179.10). The engine may add a person with
-- a name and a title only (trigger engine_person_add_only, 202617840900) and that limit stays as it is; the address the person signed
-- from is already stored on the candidate the person came from: source_url 'owner-mail:Email signature:<address>:<date>'.
--
--   * one pass: live person, found_in 'engine', blank email, whose own engine_added_person history row names an APPLIED person_name
--     candidate of source owner_mail for the same company -> email := that address, one lead_events row each (person_email_from_mail).
--   * fill blank only; an address already on any live person is left alone; an address that would go to two people is left alone.
-- No address or name is written in this file: the values come from the rows. Nothing is removed. Idempotent: a second run finds no
-- blank email it can fill. CC-3 band HH=09, claimed in #30939.

DO $$
DECLARE n_found int; n_written int;
BEGIN
  CREATE TEMP TABLE r17910 ON COMMIT DROP AS
    SELECT * FROM (
    SELECT DISTINCT p.id, p.company_id,
           lower((regexp_match(rc.source_url, '^owner-mail:Email signature:([^:@[:space:]]+@[^:@[:space:]]+\.[^:@[:space:]]+):\d{4}-\d{2}-\d{2}$'))[1]) AS email
      FROM perfume.contact_people p
      JOIN perfume.contact_companies co ON co.id = p.company_id AND co.archived_at IS NULL AND co.merged_into_id IS NULL
      JOIN perfume.lead_events ev ON ev.entity = 'person' AND ev.entity_id = p.id AND ev.action = 'engine_added_person'
      JOIN perfume.research_candidates rc ON rc.id::text = ev.detail ->> 'candidate_id' AND rc.company_id = p.company_id
                                         AND rc.kind = 'person_name' AND rc.decision = 'applied' AND rc.source_type = 'owner_mail'
     WHERE p.found_in = 'engine' AND p.archived_at IS NULL AND coalesce(btrim(p.email), '') = '') f
     WHERE f.email IS NOT NULL;
  SELECT count(*) INTO n_found FROM r17910;

  WITH w AS (
    UPDATE perfume.contact_people p SET email = r.email, updated_at = now()
      FROM r17910 r
     WHERE p.id = r.id AND p.archived_at IS NULL AND coalesce(btrim(p.email), '') = ''
       AND NOT EXISTS (SELECT 1 FROM r17910 o WHERE o.id <> r.id AND o.email = r.email)
       AND NOT EXISTS (SELECT 1 FROM r17910 o WHERE o.id = r.id AND o.email <> r.email)
       AND NOT EXISTS (SELECT 1 FROM perfume.contact_people x WHERE x.id <> r.id AND x.archived_at IS NULL AND lower(x.email) = r.email)
    RETURNING p.id, p.company_id, p.email)
  , e AS (
    INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by, created_at)
    SELECT 'person', w.id, w.company_id, 'person_email_from_mail',
           jsonb_build_object('field', 'email', 'to', w.email, 'was', NULL, 'from', 'sender of the signed message', 'round', '179.10'), NULL, clock_timestamp()
      FROM w RETURNING 1)
  SELECT count(*) INTO n_written FROM e;
  RAISE NOTICE 'ROUND 179.10: engine people added from the owner''s mail with no email %, written %', n_found, n_written;
END $$;
