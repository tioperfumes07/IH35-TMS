-- 202617630100 — SCENTSX RLS: the role check runs once per query (redo of 202617620100).
--
-- 202617620100 was recorded applied on prod (2026-11-30 21:23 UTC) but changed 0 policies: db-migrate runs with a search_path that
-- includes identity, so pg_policies deparses identity.current_user_role() as current_user_role() and the pattern matched nothing.
-- Proven on branch p1-rls-probe-1130: 28 bare calls found with search_path public, 0 with the runner's path.
--
-- This migration pins search_path to pg_catalog for its own transaction first, so pg_policies deparses every name fully qualified,
-- then wraps every bare identity.current_user_role() in a scentsx policy as (SELECT identity.current_user_role()) — an InitPlan,
-- evaluated once per statement instead of once per row (scentsx.item_links: 31,385 identity.users lookups per Books request).
-- Same value (STABLE function, one transaction); names, commands, roles, permissive flag, bypass and company tests unchanged.
-- Idempotent: an already wrapped call (deparsed "SELECT identity.current_user_role()") is skipped; a second run changes nothing.
--
-- CANONICAL-CHECK: no new table; policies on existing scentsx tables only (perfume / ScentsX lane; trucking schemas untouched).

BEGIN;

SET LOCAL search_path = pg_catalog;

DO $mig$
DECLARE
  p record;
  bare constant text := '(?<!SELECT )identity\.current_user_role\(\)';
  q text;
  wc text;
  sql text;
BEGIN
  FOR p IN
    SELECT schemaname, tablename, policyname, qual, with_check
      FROM pg_catalog.pg_policies
     WHERE schemaname = 'scentsx'
       AND (coalesce(qual, '') ~ bare OR coalesce(with_check, '') ~ bare)
  LOOP
    q  := CASE WHEN p.qual IS NULL THEN NULL ELSE regexp_replace(p.qual, bare, '(SELECT identity.current_user_role())', 'g') END;
    wc := CASE WHEN p.with_check IS NULL THEN NULL ELSE regexp_replace(p.with_check, bare, '(SELECT identity.current_user_role())', 'g') END;
    sql := format('ALTER POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename);
    IF q IS NOT NULL THEN sql := sql || format(' USING (%s)', q); END IF;
    IF wc IS NOT NULL THEN sql := sql || format(' WITH CHECK (%s)', wc); END IF;
    EXECUTE sql;
  END LOOP;
END
$mig$;

COMMIT;
