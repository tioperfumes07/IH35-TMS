-- 202617610200 — LEAD 2026-11-30: ScentsX row-level security evaluates its identity checks ONCE per query.
--
-- FINDING (prod, after #30351): GET /api/v1/scentsx/item-books?linked=no still 2.4–9.0 s. EXPLAIN on prod as the app role:
--   the count query alone 536 ms (98 ms under the bypass) — 31,586 probes into scentsx.item_links, each re-running
--   identity.is_lucia_bypass(), current_setting(...) and identity.current_user_role() (a users-table lookup) per ROW.
-- ROOT CAUSE: the scentsx policies call those functions bare, so Postgres evaluates them for every row it reads. They do not
--   depend on the row — they are the same answer for the whole statement.
-- FIX: the same rule written as (SELECT identity.fn()) — an init plan evaluated once per query and reused (the perfume schema
--   got the identical change in 202616970100). Same predicate, same tables, same FORCE RLS, same roles and commands.
--   Measured on a 31,586-item / 31,297-link copy as ih35_app: see the PR.
-- Only zero-argument identity functions and the constant current_setting('app.operating_company_id', true) are wrapped; nothing
-- that reads a row column. Idempotent: Postgres stores a wrapped call as "( SELECT identity.fn() AS fn)", so a policy with no
-- bare call left is skipped. The block ends by proving none is left unwrapped.
BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.scentsx_bare_identity_call(t text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $f$
  SELECT regexp_replace(coalesce(t, ''),
           'SELECT (identity\.\w+\(\)|current_setting\(''app\.operating_company_id''::text, true\))', '', 'g')
         ~ '(identity\.(is_lucia_bypass|current_user_role|current_user_id)\(\)|current_setting\(''app\.operating_company_id''::text, true\))'
$f$;

CREATE OR REPLACE FUNCTION pg_temp.scentsx_wrap_identity_calls(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
  SELECT replace(replace(replace(replace(t,
    'identity.is_lucia_bypass()', '(SELECT identity.is_lucia_bypass())'),
    'identity.current_user_role()', '(SELECT identity.current_user_role())'),
    'identity.current_user_id()', '(SELECT identity.current_user_id())'),
    'current_setting(''app.operating_company_id''::text, true)', '(SELECT current_setting(''app.operating_company_id''::text, true))')
$f$;

DO $$
DECLARE
  p record;
  stmt text;
  fixed int := 0;
  leftover int;
BEGIN
  FOR p IN
    SELECT tablename, policyname, qual, with_check FROM pg_policies
     WHERE schemaname = 'scentsx'
       AND (pg_temp.scentsx_bare_identity_call(qual) OR pg_temp.scentsx_bare_identity_call(with_check))
  LOOP
    stmt := format('ALTER POLICY %I ON scentsx.%I', p.policyname, p.tablename);
    IF p.qual IS NOT NULL THEN
      stmt := stmt || ' USING (' || pg_temp.scentsx_wrap_identity_calls(p.qual) || ')';
    END IF;
    IF p.with_check IS NOT NULL THEN
      stmt := stmt || ' WITH CHECK (' || pg_temp.scentsx_wrap_identity_calls(p.with_check) || ')';
    END IF;
    EXECUTE stmt;
    fixed := fixed + 1;
  END LOOP;

  SELECT count(*) INTO leftover FROM pg_policies
   WHERE schemaname = 'scentsx'
     AND (pg_temp.scentsx_bare_identity_call(qual) OR pg_temp.scentsx_bare_identity_call(with_check));
  IF leftover > 0 THEN
    RAISE EXCEPTION 'scentsx RLS once-per-query: % policies still call identity functions per row', leftover;
  END IF;
  RAISE NOTICE 'scentsx RLS once-per-query: % policies rewritten', fixed;
END $$;

COMMIT;
