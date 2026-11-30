-- L.68.2 owner one-off: Brands + Packaging Units catalogs + items.pack_unit column
-- Apply via db-migrate.mjs owner one-off path BEFORE deploying cc-2/l68-2-catalogs-fully-wired.
-- Idempotent (safe to re-run).
-- Measured on production 2026-11-29: items.brand text NOT NULL '' on many rows; no pack_unit column.
-- After this migration:
--   1) catalog_values kind 'brand' and 'packaging_unit' are valid → the catalog CRUD in Catalogs page works
--   2) items.pack_unit text — the packaging_unit picker on the item form writes here
--   3) items.units_per_pack int — how many units in one pack (e.g. 12 items in a case)
--   4) brands seeded from distinct items.brand values (non-blank, normalized)
--   5) packaging_unit seeded with common defaults

BEGIN;

-- 1. Extend catalog_values kind check to include brand and packaging_unit.
ALTER TABLE perfume.catalog_values DROP CONSTRAINT IF EXISTS catalog_values_kind_check;
ALTER TABLE perfume.catalog_values ADD CONSTRAINT catalog_values_kind_check
  CHECK (kind IN (
    'vendor_type', 'customer_type', 'category', 'segment', 'source_kind', 'product_type', 'gender', 'item_category',
    'olfactory_family', 'industry', 'review_tag', 'origin_country', 'shipping_method', 'concentration', 'size',
    'brand', 'packaging_unit'
  ));

-- 2. Seed brands from existing distinct items.brand values (non-blank, case-normalized).
INSERT INTO perfume.catalog_values (kind, value, sort)
SELECT 'brand', brand, (row_number() OVER (ORDER BY lower(brand)))::int * 10
  FROM (
    SELECT DISTINCT initcap(lower(btrim(brand))) AS brand
      FROM perfume.items
     WHERE merged_into_id IS NULL AND brand IS NOT NULL AND btrim(brand) <> ''
  ) x
 WHERE NOT EXISTS (
   SELECT 1 FROM perfume.catalog_values cv
    WHERE cv.kind = 'brand' AND lower(btrim(cv.value)) = lower(x.brand) AND cv.archived_at IS NULL
 );

-- 3. Seed packaging units with common defaults.
INSERT INTO perfume.catalog_values (kind, value, sort)
SELECT 'packaging_unit', t.v, t.s
  FROM (VALUES
    ('Each', 10), ('Box', 20), ('Case', 30), ('Display', 40), ('Set', 50),
    ('Tray', 60), ('Pack', 70), ('Bottle', 80), ('Bag', 90), ('Carton', 100)
  ) AS t(v, s)
 WHERE NOT EXISTS (
   SELECT 1 FROM perfume.catalog_values cv
    WHERE cv.kind = 'packaging_unit' AND lower(btrim(cv.value)) = lower(t.v) AND cv.archived_at IS NULL
 );

-- 4. Add pack_unit and units_per_pack columns to perfume.items (additive, nullable).
ALTER TABLE perfume.items
  ADD COLUMN IF NOT EXISTS pack_unit       text CHECK (pack_unit IS NULL OR length(btrim(pack_unit)) BETWEEN 1 AND 80),
  ADD COLUMN IF NOT EXISTS units_per_pack  int  CHECK (units_per_pack IS NULL OR units_per_pack > 0);

CREATE INDEX IF NOT EXISTS idx_perfume_items_pack_unit ON perfume.items (pack_unit) WHERE pack_unit IS NOT NULL;

COMMIT;
