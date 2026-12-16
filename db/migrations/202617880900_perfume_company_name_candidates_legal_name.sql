-- PERFUME — company_name candidates into legal_name (ROUND 175.3, after 175.1 / 202617880000). Owner 12-16-2026: "you can have both
-- names, jpa international, llc dba jpa duty free". A found company name is the REGISTERED name: it fills legal_name (blank only)
-- with legal_name_source, and NEVER touches name (the owner's trade name).
--
--   * perfume.legal_name_key(text): the name with case, accents, punctuation, spaces and legal suffixes (Inc, LLC, Ltd, S.A. de C.V.,
--     S. de R.L., SAPI, GmbH, ...) taken out. The SQL copy of legalKey() in apps/backend/src/perfume/legal-name.rules.ts — the guard
--     scripts/verify-company-name-candidate-targets-legal-name.mjs keeps the suffix lists equal.
--   * one pass over the QUEUED company_name candidates of live, unmerged companies (only decision / reason / decided_at / decided_by
--     change on a ledger row; no row is removed; name is not in any SET list below):
--       a. not from a registry and the trade name written another way -> rejected "same name, different spelling";
--       b. from a registry (DENUE razón social, state registries) or the company's own site / social page, the company's legal_name
--          blank -> legal_name := the value, legal_name_source := registry | own_site; one per company (registry first, then score);
--          two DIFFERENT own-site names and no registry name for one company -> left queued for the owner;
--          the candidate -> applied; a lead_events row records the fill (Gifan, Miniso, Mega Fix are case b, registry);
--       c. still queued and the same name as the legal name now on file -> applied "confirms the legal name on file".
--     Anything else stays queued for the owner (a second, different registered name for one company; a source that is not own site
--     or registry).
-- Idempotent: a second run finds nothing queued that it can decide. CC-3 band HH=09, claimed in #30902.

CREATE OR REPLACE FUNCTION perfume.legal_name_key(t text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT coalesce(string_agg(w, '' ORDER BY i), '')
      FROM regexp_split_to_table(
             regexp_replace(
               replace(replace(lower(translate(coalesce(t, ''),
                 'ÁÀÂÄÃÅáàâäãåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÖÕóòôöõÚÙÛÜúùûüÑñÇçÝýÿ',
                 'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuNnCcYyy')), '&', ' and '), '.', ''),
               '[^a-z0-9]+', ' ', 'g'), ' ') WITH ORDINALITY AS x(w, i)
     WHERE w <> '' AND w <> ALL (ARRAY['inc', 'incorporated', 'llc', 'llp', 'pllc', 'lp', 'corp', 'corporation', 'co', 'company', 'companies',
       'ltd', 'ltda', 'limited', 'plc', 'pty', 'pvt', 'pte', 'sa', 'sas', 'sapi', 'sab', 'srl', 'spa', 'sl', 'sarl', 'gmbh', 'kg', 'ag', 'bv',
       'nv', 'oy', 'ab', 'aps', 'sp', 'z', 'oo', 'o', 'de', 'cv', 'rl', 's', 'the', 'dba'])
  $$;

DO $$
DECLARE
  n_same int; n_filled int; n_confirm int;
BEGIN
  -- a. the trade name written another way: not a finding.
  WITH x AS (
    UPDATE perfume.research_candidates rc
       SET decision = 'rejected', reason = 'same name, different spelling', decided_at = now(), decided_by = 'round-175.3'
      FROM perfume.contact_companies co
     WHERE rc.kind = 'company_name' AND rc.decision = 'queued' AND rc.source_type IS DISTINCT FROM 'registry'
       AND co.id = rc.company_id AND co.archived_at IS NULL AND co.merged_into_id IS NULL
       AND perfume.legal_name_key(rc.value) <> '' AND perfume.legal_name_key(rc.value) = perfume.legal_name_key(co.name)
    RETURNING rc.id)
  SELECT count(*) INTO n_same FROM x;

  -- b. registry / own site into a blank legal_name, one per company.
  CREATE TEMP TABLE r1753_pick ON COMMIT DROP AS
    SELECT DISTINCT ON (rc.company_id) rc.id, rc.company_id, btrim(rc.value) AS value, rc.source_url,
           CASE WHEN rc.source_type = 'registry' THEN 'registry' ELSE 'own_site' END AS src
      FROM perfume.research_candidates rc
      JOIN perfume.contact_companies co ON co.id = rc.company_id AND co.archived_at IS NULL AND co.merged_into_id IS NULL
     WHERE rc.kind = 'company_name' AND rc.decision = 'queued' AND rc.source_type IN ('registry', 'own_site', 'own_social')
       AND coalesce(btrim(co.legal_name), '') = '' AND length(btrim(rc.value)) BETWEEN 1 AND 300
       -- two different own-site names and no registry name: the owner picks (Tridel Pro: "Tridel Perfumes" / "tridel production").
       AND NOT EXISTS (SELECT 1 FROM perfume.research_candidates o
                        WHERE o.company_id = rc.company_id AND o.kind = 'company_name' AND o.decision = 'queued'
                          AND o.source_type IN ('own_site', 'own_social') AND rc.source_type <> 'registry'
                          AND NOT EXISTS (SELECT 1 FROM perfume.research_candidates g WHERE g.company_id = rc.company_id AND g.kind = 'company_name'
                                             AND g.decision = 'queued' AND g.source_type = 'registry')
                          AND perfume.legal_name_key(o.value) <> perfume.legal_name_key(rc.value))
     ORDER BY rc.company_id, (rc.source_type = 'registry') DESC, rc.score DESC NULLS LAST, rc.found_at, rc.id;

  UPDATE perfume.contact_companies co
     SET legal_name = p.value, legal_name_source = p.src, updated_at = now()
    FROM r1753_pick p
   WHERE co.id = p.company_id AND coalesce(btrim(co.legal_name), '') = '';
  GET DIAGNOSTICS n_filled = ROW_COUNT;

  INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by, created_at)
  SELECT 'company', p.company_id, p.company_id, 'legal_name_filled',
         jsonb_build_object('field', 'legal_name', 'to', p.value, 'source', p.src, 'was', NULL, 'candidate_id', p.id,
                            'source_url', p.source_url, 'round', '175.3'), NULL, clock_timestamp()
    FROM r1753_pick p;

  UPDATE perfume.research_candidates rc
     SET decision = 'applied', reason = 'legal name (' || CASE p.src WHEN 'registry' THEN 'registry' ELSE 'own site' END || ') — the trade name is unchanged',
         decided_at = now(), decided_by = 'round-175.3'
    FROM r1753_pick p WHERE rc.id = p.id AND rc.decision = 'queued';

  -- c. a queued name equal to the legal name now on file confirms it.
  WITH x AS (
    UPDATE perfume.research_candidates rc
       SET decision = 'applied', reason = 'confirms the legal name on file', decided_at = now(), decided_by = 'round-175.3'
      FROM perfume.contact_companies co
     WHERE rc.kind = 'company_name' AND rc.decision = 'queued'
       AND co.id = rc.company_id AND co.archived_at IS NULL AND co.merged_into_id IS NULL
       AND perfume.legal_name_key(rc.value) <> '' AND perfume.legal_name_key(rc.value) = perfume.legal_name_key(co.legal_name)
    RETURNING rc.id)
  SELECT count(*) INTO n_confirm FROM x;

  RAISE NOTICE 'ROUND 175.3: % same-name rejected, % legal names filled, % confirmed', n_same, n_filled, n_confirm;
END $$;
