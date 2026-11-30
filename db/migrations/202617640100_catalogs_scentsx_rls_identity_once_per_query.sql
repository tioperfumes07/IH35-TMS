-- 202617640100 — P1 2026-11-30: catalogs + scentsx row-level security evaluates its identity checks ONCE per query.
--
-- FINDING (prod, after 202617630100): GET /api/v1/scentsx/item-books?linked=no still 1.6–2.8 s live. The Books query joins
--   scentsx.item_links to catalogs.items; catalogs policies still call identity.current_user_role() (76 bare calls),
--   identity.is_lucia_bypass() (282) and identity.current_user_id() (18) bare, so Postgres runs those plpgsql functions once
--   per ROW read. They take no row argument — one answer per statement.
-- FIX: each bare call becomes (SELECT identity.fn()) — an InitPlan, evaluated once per statement, same value (all three are
--   STABLE). Policy names, commands, roles, permissive flag and every other predicate unchanged. Data is not touched.
-- search_path is pinned to pg_catalog so pg_policies prints the calls schema-qualified (202617620100 was a no-op on prod
--   because the runner's search_path includes identity and the call was printed unqualified). Idempotent: a wrapped call is
--   printed "( SELECT identity.fn() AS fn)" and the lookbehind skips it. Ends by proving none is left bare.
BEGIN;
SET LOCAL search_path = pg_catalog;
DO $mig$
DECLARE
  p record;
  bare constant text := '(?<!SELECT )identity\.(current_user_role|is_lucia_bypass|current_user_id)\(\)';
  q text;
  wc text;
  sql text;
  fixed int := 0;
  leftover int;
BEGIN
  FOR p IN
    SELECT schemaname, tablename, policyname, qual, with_check
      FROM pg_catalog.pg_policies
     WHERE schemaname IN ('catalogs', 'scentsx')
       AND (coalesce(qual, '') ~ bare OR coalesce(with_check, '') ~ bare)
  LOOP
    q  := CASE WHEN p.qual IS NULL THEN NULL ELSE regexp_replace(p.qual, bare, '(SELECT identity.\1())', 'g') END;
    wc := CASE WHEN p.with_check IS NULL THEN NULL ELSE regexp_replace(p.with_check, bare, '(SELECT identity.\1())', 'g') END;
    sql := format('ALTER POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename);
    IF q IS NOT NULL THEN sql := sql || format(' USING (%s)', q); END IF;
    IF wc IS NOT NULL THEN sql := sql || format(' WITH CHECK (%s)', wc); END IF;
    EXECUTE sql;
    fixed := fixed + 1;
  END LOOP;

  SELECT count(*) INTO leftover FROM pg_catalog.pg_policies
   WHERE schemaname IN ('catalogs', 'scentsx') AND (coalesce(qual, '') ~ bare OR coalesce(with_check, '') ~ bare);
  IF leftover > 0 THEN
    RAISE EXCEPTION 'catalogs/scentsx RLS once-per-query: % policies still call identity functions per row', leftover;
  END IF;
  RAISE NOTICE 'catalogs/scentsx RLS once-per-query: % policies rewritten', fixed;
END
$mig$;
COMMIT;
