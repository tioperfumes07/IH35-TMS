-- 202617620100 — SCENTSX RLS: the role check runs once per query, not once per row.
--
-- Live 2026-11-30 15:00 CT: GET /api/v1/scentsx/item-books?linked=no took 4,196–5,715 ms. Prod EXPLAIN: 207 ms under the lucia bypass;
-- for the Owner every scentsx.item_links row (31,385) re-evaluated policy item_links_entity_write, whose
-- identity.current_user_role() is plpgsql (one identity.users SELECT per call) — 31,385 calls per request. 28 scentsx policies
-- carry the same bare call.
--
-- Fix: every bare identity.current_user_role() in a scentsx policy becomes (SELECT identity.current_user_role()). Postgres turns the
-- scalar subquery into an InitPlan evaluated once per statement; the value is identical (STABLE function, same transaction). Policy
-- names, commands, roles, the bypass branch and the company test are unchanged — only the call is wrapped. Idempotent: a call
-- already wrapped (deparsed "SELECT identity.current_user_role()") is not touched; a second run changes nothing.
--
-- CANONICAL-CHECK: no new table; policies on existing scentsx tables only (perfume / ScentsX lane; trucking schemas untouched).

BEGIN;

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
      FROM pg_policies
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
