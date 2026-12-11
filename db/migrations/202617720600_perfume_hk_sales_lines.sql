-- 202617720600 — PERFUME hk_sales_lines: HK invoiced sales line items
--
-- L.101.1 (CC-2 2026-12-10). Source: ~/Downloads/_claude-work/hk/Invoiced_Sales_Order_Lines.xlsx
-- (sheet "Invoiced Lines", 10/01–11/22/2026, all warehouses). Provides sales_low / sales_last
-- inputs to the market-price engine (market-price.loader.ts). Linked to perfume.items via
-- perfume.item_aliases (vendor kind = 'inventory', sku = item_number).

BEGIN;

CREATE TABLE IF NOT EXISTS perfume.hk_sales_lines (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id      uuid        NOT NULL,
  sales_order    text        NOT NULL,
  ship_date      date        NOT NULL,
  site           text        NOT NULL,
  warehouse      text        NOT NULL,
  item_number    text        NOT NULL,
  description    text,
  category       text,
  unit_price_cents bigint    NOT NULL,
  qty            numeric(14,4) NOT NULL,
  net_cents      bigint      NOT NULL,
  cost_cents     bigint,
  item_id        uuid        REFERENCES perfume.items(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hk_sales_lines_unique_line
    UNIQUE (sales_order, item_number, ship_date, unit_price_cents, qty)
);

CREATE INDEX IF NOT EXISTS idx_hk_sales_lines_item_id    ON perfume.hk_sales_lines (item_id);
CREATE INDEX IF NOT EXISTS idx_hk_sales_lines_item_num   ON perfume.hk_sales_lines (item_number);
CREATE INDEX IF NOT EXISTS idx_hk_sales_lines_import_id  ON perfume.hk_sales_lines (import_id);
CREATE INDEX IF NOT EXISTS idx_hk_sales_lines_ship_date  ON perfume.hk_sales_lines (ship_date);

ALTER TABLE perfume.hk_sales_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.hk_sales_lines FORCE ROW LEVEL SECURITY;

-- import_log: tracks each upload (date range, row count, who imported)
CREATE TABLE IF NOT EXISTS perfume.hk_sales_line_imports (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  imported_by    uuid        NOT NULL,
  ship_date_min  date        NOT NULL,
  ship_date_max  date        NOT NULL,
  row_count      int         NOT NULL,
  source_filename text,
  created_at     timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE perfume.hk_sales_line_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.hk_sales_line_imports FORCE ROW LEVEL SECURITY;

COMMIT;
