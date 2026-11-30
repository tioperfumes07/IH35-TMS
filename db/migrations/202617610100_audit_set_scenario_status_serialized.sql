-- 202617610100 — LEAD 2026-11-30: audit.set_scenario_status serialised per (scenario, entity).
--
-- FINDING (prod Render logs 2026-11-30, every 5 minutes on both API instances): "scenario certify: slice error(s)"
--   hop.book@ALL: duplicate key value violates unique constraint "uq_scenario_status_one_current"
-- ROOT CAUSE: the function reads the current row, marks it not-current, then inserts the new one. Two callers at once (the
-- certifier cron runs on each of the 2 API instances) both see the same prior row, both clear it, both insert — the second
-- insert hits the one-current unique index. Nothing in the function made the read-then-write atomic per key.
-- FIX: take a transaction-scoped advisory lock on (scenario_key, entity) first, so concurrent writers of the SAME key queue
-- and each supersedes the row the previous one wrote. Different keys never wait on each other. Body otherwise unchanged
-- (same evidence rule, same supersession chain, nothing deleted). CREATE OR REPLACE keeps the owner, SECURITY DEFINER,
-- search_path and every existing grant.
CREATE OR REPLACE FUNCTION audit.set_scenario_status(
  p_scenario_key text,
  p_operating_company_id uuid,
  p_stage text,
  p_state text,
  p_evidence text,
  p_verified_by text,
  p_is_test_data boolean DEFAULT false
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = audit, pg_catalog, public
AS $fn$
DECLARE
  v_new_id uuid;
  v_prior_ids uuid[];
BEGIN
  IF btrim(coalesce(p_evidence, '')) = '' THEN
    RAISE EXCEPTION 'evidence is required — a scenario stage may not be recorded without proof';
  END IF;

  -- One writer per (scenario, entity) at a time; released at the end of the caller's transaction.
  PERFORM pg_advisory_xact_lock(
    hashtext('audit.scenario_status'),
    hashtext(p_scenario_key || '|' || coalesce(p_operating_company_id::text, 'ALL'))
  );

  SELECT array_agg(id) INTO v_prior_ids
    FROM audit.scenario_status
   WHERE scenario_key = p_scenario_key
     AND operating_company_id IS NOT DISTINCT FROM p_operating_company_id
     AND is_current;

  IF v_prior_ids IS NOT NULL THEN
    UPDATE audit.scenario_status SET is_current = false WHERE id = ANY(v_prior_ids);
  END IF;

  INSERT INTO audit.scenario_status
    (scenario_key, operating_company_id, stage, state, evidence, verified_by, is_test_data)
  VALUES
    (p_scenario_key, p_operating_company_id, p_stage, p_state, p_evidence, p_verified_by,
     coalesce(p_is_test_data, false))
  RETURNING id INTO v_new_id;

  IF v_prior_ids IS NOT NULL THEN
    UPDATE audit.scenario_status
       SET superseded_by = v_new_id
     WHERE id = ANY(v_prior_ids);
  END IF;

  RETURN v_new_id;
END;
$fn$;
