-- 202617420100 — PERFUME inventory home: the app may set item_id on a loaded report's lines and sales (nothing else).
--
-- Live 2026-11-28 21:37 CT: loading the owner's HK 11-17 report, POST /perfume/inventory/snapshots/:id/finish was refused
-- "permission denied for table inventory_snapshot_lines" (42501). finish links each HK item number to perfume.items
-- (UPDATE ... SET item_id) — 202617410100 granted ih35_app only SELECT, INSERT on the two tables.
-- Fix: a COLUMN grant, UPDATE (item_id) only. Quantities, values, aging and sales stay insert-only (the report is never edited).
--
-- CANONICAL-CHECK: inventory_report_snapshot (no new table; same rows, link column only). RLS already ENABLE + FORCE (202617410100).

BEGIN;
GRANT UPDATE (item_id) ON perfume.inventory_snapshot_lines TO ih35_app;
GRANT UPDATE (item_id) ON perfume.item_sales_periods TO ih35_app;
COMMIT;
