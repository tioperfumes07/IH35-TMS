-- 202617600100 — PERFUME catalog kinds: brand, packaging_unit, direct_brand_domain (P1, 2026-11-30).
--
-- Owner 2026-11-30 08:15 / 08:16 CT: "direct brands can only be vendors ... any email with direct brands such as the house brands ...
-- the same goes to chanel, bond". The house-brand email domains are a catalog the owner edits (Catalogs › Direct brand domains); any import
-- whose company domain or person email domain is on it makes the company a vendor, type "Brand direct" (contacts.import.ts).
-- Also: the app already offers the Brands and Units / packaging catalogs (CATALOG_KINDS, #8ba655e0fe) but the kind CHECK never allowed
-- them on production (the L.68.2 draft was never applied) — adding a brand or unit failed. This migration makes all three real.
--
-- CANONICAL-CHECK: perfume.catalog_values is the one list table for every perfume catalog (add / edit / archive / order + history on the
--   Catalogs screen). No new table: three more allowed kinds on it. Existing RLS (forced) and grants apply unchanged.
-- Seeds: brands = the 922 brands on live items, spelled exactly as the items carry them (counts match by value); packaging units = the
--   common units; direct brand domains = the owner's list (08:15 + 08:16 CT). Idempotent: unique (kind, lower(value)) among live values.

BEGIN;

ALTER TABLE perfume.catalog_values DROP CONSTRAINT IF EXISTS catalog_values_kind_check;
ALTER TABLE perfume.catalog_values ADD CONSTRAINT catalog_values_kind_check CHECK (kind = ANY (ARRAY[
  'vendor_type', 'customer_type', 'category', 'segment', 'source_kind', 'product_type', 'gender', 'item_category', 'olfactory_family',
  'industry', 'review_tag', 'origin_country', 'shipping_method', 'concentration', 'size',
  'brand', 'packaging_unit', 'direct_brand_domain']::text[]));

INSERT INTO perfume.catalog_values (kind, value, sort)
SELECT 'brand', b, (row_number() OVER (ORDER BY lower(b)))::int * 10
  FROM (SELECT DISTINCT btrim(brand) AS b FROM perfume.items WHERE merged_into_id IS NULL AND btrim(coalesce(brand, '')) <> '') x
 WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values cv WHERE cv.kind = 'brand' AND lower(btrim(cv.value)) = lower(x.b) AND cv.archived_at IS NULL);

INSERT INTO perfume.catalog_values (kind, value, sort)
SELECT 'packaging_unit', t.v, t.s
  FROM (VALUES ('Each', 10), ('Box', 20), ('Case', 30), ('Display', 40), ('Set', 50), ('Tray', 60), ('Pack', 70), ('Bottle', 80),
               ('Bag', 90), ('Carton', 100)) AS t(v, s)
 WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values cv WHERE cv.kind = 'packaging_unit' AND lower(btrim(cv.value)) = lower(t.v) AND cv.archived_at IS NULL);

INSERT INTO perfume.catalog_values (kind, value, sort)
SELECT 'direct_brand_domain', t.v, t.s
  FROM (VALUES ('puig.com', 10), ('cotyinc.com', 20), ('coty.com', 30), ('pyd.es', 40), ('pydusa.com', 50), ('essence-corp.com', 60),
               ('versailles.com.mx', 70), ('franslux.com', 80), ('qualityking.com', 90), ('qualityfragrancegroup.com', 100), ('parlux.com', 110),
               ('actium.us', 120), ('tairo.com', 130), ('loreal.com', 140), ('esteelauder.com', 150), ('elizabetharden.com', 160),
               ('interparfums.fr', 170), ('interparfumsinc.com', 180), ('chanel.com', 190), ('bondno9.com', 200)) AS t(v, s)
 WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values cv WHERE cv.kind = 'direct_brand_domain' AND lower(btrim(cv.value)) = lower(t.v) AND cv.archived_at IS NULL);

COMMIT;
