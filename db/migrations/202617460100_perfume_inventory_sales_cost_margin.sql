-- 202617460100 — PERFUME inventory home: sales COST (so margin shows) and the HK report site on each line.
--
-- Owner 2026-11-28 22:15 CT sent the HKG "Invoiced Sales Order Lines" (D365, 10/01–11/22/2026: per sales order line — site, warehouse,
-- item number, sales price, invoiced qty, net, cost, margin) with Ricardo's note: "este reporte son las ventas de todas las tiendas,
-- como también mayoreo que es básicamente el warehouse 008 … para no vender todo por mayoreo, cuando en las tiendas se puede estar
-- vendiendo bien el producto a un mayor margen." The store / location unit is the WAREHOUSE (site 008 holds warehouses 008, 011, 500,
-- 600, T1), so lines and sales are keyed by warehouse; the HK site is kept beside it.
--
-- 1) perfume.item_sales_periods.cost_cents (invoiced cost) and order_lines (how many invoice lines made the row).
-- 2) perfume.item_sales_periods.item_group (from the sales line's main category) so an item sold out of the report still files under
--    its group (36 items sold in the period are not on the 11-17 report).
-- 3) perfume.inventory_snapshot_lines.report_site (the HK site of the warehouse).
--
-- CANONICAL-CHECK: inventory_report_snapshot (no new table). Same append-only rules as 202617410100: rows are inserted with the report
-- and never edited (the app role keeps INSERT + UPDATE (item_id) only). RLS already ENABLE + FORCE.

BEGIN;
ALTER TABLE perfume.item_sales_periods ADD COLUMN IF NOT EXISTS cost_cents bigint;
ALTER TABLE perfume.item_sales_periods ADD COLUMN IF NOT EXISTS order_lines integer;
ALTER TABLE perfume.item_sales_periods ADD COLUMN IF NOT EXISTS item_group text;
ALTER TABLE perfume.inventory_snapshot_lines ADD COLUMN IF NOT EXISTS report_site text;
COMMIT;
