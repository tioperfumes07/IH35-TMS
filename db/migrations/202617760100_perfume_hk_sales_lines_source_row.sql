-- 202617760100 — L.109.2 (independent verifier B4, 12-12-2026): the unique key (sales_order, item_number, ship_date, unit_price_cents,
-- qty) with ON CONFLICT DO NOTHING dropped 54 real lines ($3,197.64) of Invoiced_Sales_Order_Lines.xlsx (7,356 source lines → 7,302).
-- The importer (#30678) now writes each line's row number in the source file; a line is unique by (import_id, source_row_ordinal).
-- Safe whatever the migration role can see under RLS: the column stays nullable (rows imported before this have none; the next
-- re-import of the same date range replaces them, L.136), and NULLs never collide in the new unique index. Idempotent. Nothing deleted.
BEGIN;
ALTER TABLE perfume.hk_sales_lines ADD COLUMN IF NOT EXISTS source_row_ordinal integer;
ALTER TABLE perfume.hk_sales_lines DROP CONSTRAINT IF EXISTS hk_sales_lines_unique_line;
CREATE UNIQUE INDEX IF NOT EXISTS hk_sales_lines_import_row_uq ON perfume.hk_sales_lines (import_id, source_row_ordinal);
COMMENT ON COLUMN perfume.hk_sales_lines.source_row_ordinal IS
  '1-based row of this line in the imported source file. Unique per import. NULL only on lines imported before 2026-12-12 L.109.2.';
COMMIT;
