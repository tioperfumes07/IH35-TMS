-- 202617510100 — PERFUME catalogs: Concentration and Size (owner 2026-11-29 16:23 CT: "arent we missing the category for items as well
-- whatever is called the type, if its edt, edp, parfum, extrait, etc. arent we also missing sizes, that should be available for perfumes,
-- then all those, for roll ons or body mists etc.").
-- Measured on production 2026-11-29: perfume.items.conc is a fixed list in a CHECK (EDT 15,686 · EDP 7,309 · PARFUM 1,507 · EXTRAIT 946 ·
-- MIST 495 · EDC 355 · blank 5,038); size_ml is free numeric (29,562 items, 121 distinct values). Neither is a catalog.
-- This migration (additive, idempotent):
--   1) catalog kinds 'concentration' and 'size';
--   2) seeds Concentration with the six values already in the CHECK — nothing new invented; the owner adds more on Catalogs;
--   3) seeds Size with every size already on a live item (ml, written without trailing zeros: 100, 1.5);
--   4) items.conc: the fixed CHECK becomes "blank or 1–40 characters" — the service checks the value is in the Concentration catalog.
BEGIN;

ALTER TABLE perfume.catalog_values DROP CONSTRAINT IF EXISTS catalog_values_kind_check;
ALTER TABLE perfume.catalog_values ADD CONSTRAINT catalog_values_kind_check
  CHECK (kind IN ('vendor_type', 'customer_type', 'category', 'segment', 'source_kind', 'product_type', 'gender', 'item_category',
                  'olfactory_family', 'industry', 'review_tag', 'origin_country', 'shipping_method', 'concentration', 'size'));

INSERT INTO perfume.catalog_values (kind, value, sort)
SELECT 'concentration', v, s FROM (VALUES ('EDT', 10), ('EDP', 20), ('PARFUM', 30), ('EXTRAIT', 40), ('EDC', 50), ('MIST', 60)) AS x(v, s)
 WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values c WHERE c.kind = 'concentration' AND lower(btrim(c.value)) = lower(x.v) AND c.archived_at IS NULL);

INSERT INTO perfume.catalog_values (kind, value, sort)
SELECT 'size', v, (row_number() OVER (ORDER BY n))::int
  FROM (SELECT DISTINCT size_ml AS n, trim(trailing '.' FROM trim(trailing '0' FROM size_ml::text)) AS v
          FROM perfume.items WHERE merged_into_id IS NULL AND size_ml IS NOT NULL AND size_ml > 0) s
 WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values c WHERE c.kind = 'size' AND c.value = s.v AND c.archived_at IS NULL);

ALTER TABLE perfume.items DROP CONSTRAINT IF EXISTS items_conc_check;
ALTER TABLE perfume.items ADD CONSTRAINT items_conc_check CHECK (conc = '' OR length(btrim(conc)) BETWEEN 1 AND 40);

COMMIT;
