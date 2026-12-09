-- 202617690100 — PERFUME inventory snapshot v2: extend with HK D365 on-hand columns
--
-- L.73.1 (CC-1 2026-12-09). Owner 2026-12-09: "you need to complete the perfume app. i need the app to work".
-- Extends perfume.inventory_snapshot_lines (never a second table) with every new field the D365 on-hand
-- report carries that the Nov inventory home snapshot lacked: last cost, prices, vendor, on-order qty,
-- last received date, aging, barcodes, brand, HK category.
-- Also adds summary counts to perfume.inventory_snapshots for verification.

BEGIN;

-- ── extend inventory_snapshot_lines ────────────────────────────────────────────────────────────────
ALTER TABLE perfume.inventory_snapshot_lines
  ADD COLUMN IF NOT EXISTS purchase_price_cents bigint,
  ADD COLUMN IF NOT EXISTS sales_price_cents   bigint,
  ADD COLUMN IF NOT EXISTS price_10_cents      bigint,
  ADD COLUMN IF NOT EXISTS price_20_cents      bigint,
  ADD COLUMN IF NOT EXISTS price_30_cents      bigint,
  ADD COLUMN IF NOT EXISTS price_40_cents      bigint,
  ADD COLUMN IF NOT EXISTS vendor_account      text,
  ADD COLUMN IF NOT EXISTS on_order_qty        numeric(14, 2),
  ADD COLUMN IF NOT EXISTS last_received_date  date,
  ADD COLUMN IF NOT EXISTS aging_days          int,
  ADD COLUMN IF NOT EXISTS barcodes            text[],
  ADD COLUMN IF NOT EXISTS brand               text,
  ADD COLUMN IF NOT EXISTS category            text;

-- Index for ordering by last received date (desk tab + inventory home)
CREATE INDEX IF NOT EXISTS idx_inv_snap_lines_last_rcv
  ON perfume.inventory_snapshot_lines (snapshot_id, last_received_date);

-- ── extend inventory_snapshots with verification summary ──────────────────────────────────────────
ALTER TABLE perfume.inventory_snapshots
  ADD COLUMN IF NOT EXISTS item_count_008  int,
  ADD COLUMN IF NOT EXISTS total_qty_008   numeric(14, 2),
  ADD COLUMN IF NOT EXISTS source_kind     text
    CHECK (source_kind IS NULL OR source_kind IN ('hk_aging', 'hk_d365', 'manual'));

-- Note: existing snapshots retain source_kind = NULL until re-imported as 'hk_d365';
-- the import service sets source_kind on each new snapshot it creates.

COMMIT;
