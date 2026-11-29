-- 202617410100 — PERFUME inventory home: the HK system's inventory-aging report + item sales as of a date, and two more site kinds.
--
-- Owner 2026-11-28 20:53 CT: "in inventory, i gave you the file inv file for hk, that is the items and inventory that should be in the app,
-- with all the relevant data, and sales of items for the past months, aging inventory, etc. so create a better inventory home page with
-- kpis, and aging inventory and correct filters, searchboxes". And: "in sites, kind, we are also missing airport duty free, Border Duty Free".
--
-- 1) perfume.locations.kind gains 'airport_duty_free' and 'border_duty_free' (a site of ours inside an airport or a border duty-free zone).
-- 2) perfume.inventory_snapshots / inventory_snapshot_lines — one HK "Inventory aging report" as of a date: per item number and site the
--    on-hand quantity, on-hand value, average unit cost and the five aging buckets (0-30, 31-60, 61-90, 91-120, 120+ days, qty and $).
-- 3) perfume.item_sales_periods — invoiced sales per item number and site for a period (qty, $), from the HK sales lines.
--
-- CANONICAL-CHECK: inventory_report_snapshot. NOT a second stock ledger: perfume.item_stock / stock_moves / inventory_lots stay the app's
--   own ledger (posted by the inventory engine). These rows are the HK system's REPORT as of a date — read by the inventory home page and
--   replaced by the next report (a new snapshot; the old one is kept, never edited). No GL posting, no money movement.
--   Money in integer cents. Item link (item_id) is the same HK item number → perfume.items match the desk already made (price_list_rows).

BEGIN;

ALTER TABLE perfume.locations DROP CONSTRAINT IF EXISTS locations_kind_check;
ALTER TABLE perfume.locations ADD CONSTRAINT locations_kind_check
  CHECK (kind IN ('warehouse', 'store', 'transit', 'consignment', 'quarantine', 'airport_duty_free', 'border_duty_free'));

CREATE TABLE IF NOT EXISTS perfume.inventory_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  as_of date NOT NULL,
  label text NOT NULL,
  source_file text,
  sales_from date,
  sales_to date,
  is_current boolean NOT NULL DEFAULT false,
  imported_by uuid REFERENCES identity.users(id),
  imported_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  void_reason text,
  CHECK ((voided_at IS NULL) = (void_reason IS NULL)),
  CHECK (sales_to IS NULL OR sales_from IS NULL OR sales_to >= sales_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_perfume_inventory_snapshot_current ON perfume.inventory_snapshots ((true)) WHERE is_current AND voided_at IS NULL;

CREATE TABLE IF NOT EXISTS perfume.inventory_snapshot_lines (
  id bigserial PRIMARY KEY,
  snapshot_id uuid NOT NULL REFERENCES perfume.inventory_snapshots(id),
  item_number text NOT NULL,
  item_id uuid REFERENCES perfume.items(id),
  item_group text,
  product_name text NOT NULL,
  site text NOT NULL,
  qty numeric(14, 2) NOT NULL DEFAULT 0,
  value_cents bigint NOT NULL DEFAULT 0,
  avg_cost_cents bigint,
  aged_0_30_qty numeric(14, 2) NOT NULL DEFAULT 0, aged_0_30_cents bigint NOT NULL DEFAULT 0,
  aged_31_60_qty numeric(14, 2) NOT NULL DEFAULT 0, aged_31_60_cents bigint NOT NULL DEFAULT 0,
  aged_61_90_qty numeric(14, 2) NOT NULL DEFAULT 0, aged_61_90_cents bigint NOT NULL DEFAULT 0,
  aged_91_120_qty numeric(14, 2) NOT NULL DEFAULT 0, aged_91_120_cents bigint NOT NULL DEFAULT 0,
  aged_120_qty numeric(14, 2) NOT NULL DEFAULT 0, aged_120_cents bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_perfume_inventory_snapshot_line ON perfume.inventory_snapshot_lines (snapshot_id, item_number, site);
CREATE INDEX IF NOT EXISTS idx_perfume_inventory_snapshot_lines_item ON perfume.inventory_snapshot_lines (item_id);

CREATE TABLE IF NOT EXISTS perfume.item_sales_periods (
  id bigserial PRIMARY KEY,
  snapshot_id uuid NOT NULL REFERENCES perfume.inventory_snapshots(id),
  item_number text NOT NULL,
  item_id uuid REFERENCES perfume.items(id),
  site text NOT NULL,
  period_from date NOT NULL,
  period_to date NOT NULL,
  qty_sold numeric(14, 2) NOT NULL DEFAULT 0,
  sales_cents bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_to >= period_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_perfume_item_sales_period ON perfume.item_sales_periods (snapshot_id, item_number, site, period_from, period_to);

ALTER TABLE perfume.inventory_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.inventory_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS inventory_snapshots_owner_only ON perfume.inventory_snapshots;
CREATE POLICY inventory_snapshots_owner_only ON perfume.inventory_snapshots FOR ALL USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));
ALTER TABLE perfume.inventory_snapshot_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.inventory_snapshot_lines FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS inventory_snapshot_lines_owner_only ON perfume.inventory_snapshot_lines;
CREATE POLICY inventory_snapshot_lines_owner_only ON perfume.inventory_snapshot_lines FOR ALL USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));
ALTER TABLE perfume.item_sales_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.item_sales_periods FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS item_sales_periods_owner_only ON perfume.item_sales_periods;
CREATE POLICY item_sales_periods_owner_only ON perfume.item_sales_periods FOR ALL USING ((SELECT perfume.is_owner())) WITH CHECK ((SELECT perfume.is_owner()));

-- A report is loaded once and kept; a newer report becomes current (the older one stays, never edited or deleted).
GRANT SELECT, INSERT, UPDATE ON perfume.inventory_snapshots TO ih35_app;
GRANT SELECT, INSERT ON perfume.inventory_snapshot_lines, perfume.item_sales_periods TO ih35_app;
GRANT USAGE ON SEQUENCE perfume.inventory_snapshot_lines_id_seq, perfume.item_sales_periods_id_seq TO ih35_app;

COMMIT;
