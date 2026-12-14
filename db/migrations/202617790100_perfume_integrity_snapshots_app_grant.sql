-- 202617790100 — L.169e (owner 12-13-2026 16:01 CT "make sure … there are no mistakes"; measured live 12-13 19:33 CT):
-- Items › UPC integrity shows "Could not load integrity snapshots": GET /api/v1/perfume/desk/integrity-snapshots answers 500
-- "permission denied for table integrity_snapshots". 202617710900 granted the table to role `authenticated` only; the app
-- connects as ih35_app (same as 202617780100 for item_upcs). The nightly job inserts/updates, the panel reads.
-- The owner policy integrity_snapshots_owner (USING true) already covers the rows.
BEGIN;
GRANT SELECT, INSERT, UPDATE ON perfume.integrity_snapshots TO ih35_app;
COMMIT;
