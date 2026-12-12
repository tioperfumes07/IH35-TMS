-- 202617740200 — L.121 (lead 2026-12-11). perfume.hk_sales_lines / hk_sales_line_imports were created
-- (202617720600) with RLS FORCE but no policy and no GRANT, so the app role reads nothing:
-- testers export 500 "permission denied for table hk_sales_lines" (measured 2026-12-12 01:10 UTC).
-- Same owner-only pattern as perfume.inventory_snapshot_lines (202617410100). No DELETE grant.
BEGIN;
DROP POLICY IF EXISTS hk_sales_lines_owner_only ON perfume.hk_sales_lines;
CREATE POLICY hk_sales_lines_owner_only ON perfume.hk_sales_lines FOR ALL
  USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));
DROP POLICY IF EXISTS hk_sales_line_imports_owner_only ON perfume.hk_sales_line_imports;
CREATE POLICY hk_sales_line_imports_owner_only ON perfume.hk_sales_line_imports FOR ALL
  USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));
GRANT SELECT, INSERT, UPDATE ON perfume.hk_sales_lines, perfume.hk_sales_line_imports TO ih35_app;
COMMIT;
