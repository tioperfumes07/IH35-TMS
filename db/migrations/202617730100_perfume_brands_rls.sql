-- RLS + REVOKE DELETE fix for perfume.brands.
-- Migration 202617700100 created the table without ENABLE/FORCE RLS and with a DELETE
-- grant to ih35_app (void-not-delete violation). This migration corrects both defects.

ALTER TABLE perfume.brands ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.brands FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS brands_owner_only ON perfume.brands;
CREATE POLICY brands_owner_only ON perfume.brands FOR ALL
  USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));

REVOKE DELETE ON perfume.brands FROM ih35_app;
