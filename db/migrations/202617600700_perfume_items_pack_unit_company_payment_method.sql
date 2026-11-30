-- L.70.2 (CC-2 work, finished by LEAD 2026-11-30): perfume Catalogs → Brands and Packaging units become real lists,
-- items get their packaging unit, and a company gets its default payment method.
--
-- Measured on production 2026-11-30 (bypass_rls=lucia): perfume.catalog_values_kind_check does NOT admit 'brand' or
-- 'packaging_unit' — the L.68.2 Catalogs screen and the item-file pickers read lists that could not hold one value
-- (0 rows of either kind). perfume.items has units_per_pack but no pack_unit; contact_companies has no payment_method_id.
--
-- Additive only, idempotent, fresh-DB safe. No RLS/GRANT change (both tables already carry theirs).

-- 1. Brands and Packaging units are catalog kinds (every existing kind kept; two added).
ALTER TABLE perfume.catalog_values DROP CONSTRAINT IF EXISTS catalog_values_kind_check;
ALTER TABLE perfume.catalog_values ADD CONSTRAINT catalog_values_kind_check
  CHECK (kind IN (
    'vendor_type', 'customer_type', 'category', 'segment', 'source_kind', 'product_type', 'gender', 'item_category',
    'olfactory_family', 'industry', 'review_tag', 'origin_country', 'shipping_method', 'concentration', 'size',
    'brand', 'packaging_unit'
  ));

-- 2. The packaging units a perfume wholesaler sells by (owner can add / archive more on Catalogs).
INSERT INTO perfume.catalog_values (kind, value, sort)
SELECT 'packaging_unit', t.v, t.s
  FROM (VALUES ('Each', 10), ('Box', 20), ('Case', 30), ('Display', 40), ('Set', 50), ('Tray', 60), ('Pack', 70), ('Carton', 80)) AS t(v, s)
 WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values cv
                    WHERE cv.kind = 'packaging_unit' AND lower(btrim(cv.value)) = lower(t.v) AND cv.archived_at IS NULL);

-- 3. Brands: seeded from the brands already on the items (none today; the list fills as brands are added).
INSERT INTO perfume.catalog_values (kind, value, sort)
SELECT 'brand', b, (row_number() OVER (ORDER BY lower(b)))::int * 10
  FROM (SELECT DISTINCT btrim(brand) AS b FROM perfume.items WHERE merged_into_id IS NULL AND btrim(coalesce(brand, '')) <> '') x
 WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values cv WHERE cv.kind = 'brand' AND lower(btrim(cv.value)) = lower(x.b) AND cv.archived_at IS NULL);

-- 4. The item's packaging unit (a Packaging units value; the service refuses a word not in that list).
ALTER TABLE perfume.items ADD COLUMN IF NOT EXISTS pack_unit text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'items_pack_unit_len') THEN
    ALTER TABLE perfume.items ADD CONSTRAINT items_pack_unit_len CHECK (pack_unit IS NULL OR length(btrim(pack_unit)) BETWEEN 1 AND 60);
  END IF;
END $$;

-- 5. The company's default payment method (defaults Receive payment / Pay bill).
ALTER TABLE perfume.contact_companies ADD COLUMN IF NOT EXISTS payment_method_id uuid REFERENCES catalogs.payment_methods(id);
CREATE INDEX IF NOT EXISTS idx_perfume_contact_companies_payment_method ON perfume.contact_companies (payment_method_id) WHERE payment_method_id IS NOT NULL;
