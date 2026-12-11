-- REMEDIATION: enforce perfume-desk isolation rules on perfume.brands (CC-1 migration 202617700100 omitted them).
-- Violations caught by verify-perfume-desk-isolation.mjs: no FORCE RLS + DELETE granted.
-- CC-3 obligation (entity isolation guard ownership).
ALTER TABLE perfume.brands FORCE ROW LEVEL SECURITY;
REVOKE DELETE ON perfume.brands FROM ih35_app;
