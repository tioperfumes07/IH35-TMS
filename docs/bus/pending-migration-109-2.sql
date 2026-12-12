-- 202617760100 — L.109.2 hk_sales_lines unique key fix
-- CC-2 cannot author db/migrations/ SQL; Lead or CC-3 applies this.
-- Purpose: the existing UNIQUE (sales_order, item_number, ship_date, unit_price_cents, qty)
--   drops 54 real lines per import when the same item appears twice at the same price/qty in a
--   different warehouse. The fix tracks source_row_ordinal (1-based row in the source file) so
--   every row in one import is unique by (import_id, source_row_ordinal).
--
-- After this migration: Lead re-imports ~/Downloads/_claude-work/hk/Invoiced_Sales_Order_Lines.xlsx
-- Proof: hk_sales_line_imports.row_count = 7356; SUM(net_cents)/100 = 1445100.95.

BEGIN;

ALTER TABLE perfume.hk_sales_lines
  ADD COLUMN IF NOT EXISTS source_row_ordinal integer;

ALTER TABLE perfume.hk_sales_lines
  DROP CONSTRAINT IF EXISTS hk_sales_lines_unique_line;

-- Re-populate source_row_ordinal for existing rows (assign by id order within import_id)
WITH ranked AS (
  SELECT id,
         row_number() OVER (PARTITION BY import_id ORDER BY id) AS rn
    FROM perfume.hk_sales_lines
   WHERE source_row_ordinal IS NULL
)
UPDATE perfume.hk_sales_lines l
   SET source_row_ordinal = r.rn
  FROM ranked r
 WHERE l.id = r.id;

-- Now that every row has an ordinal, make it NOT NULL
ALTER TABLE perfume.hk_sales_lines
  ALTER COLUMN source_row_ordinal SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS hk_sales_lines_import_row_uq
  ON perfume.hk_sales_lines (import_id, source_row_ordinal);

COMMIT;
