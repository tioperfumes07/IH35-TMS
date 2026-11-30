-- 202617530100 — PERFUME duty-free stores (owner 2026-11-29 18:10 CT): "Hidalgo and laredo [are the duty-free shops]. … it depends
-- licor has no sales tax perfumes do if they stay in USA. So the vendor must assign at the time of sale if for export or not."
-- Repo doc: docs/perfume/11-29-2026-OWNER-17-14-SALES-TAX-STORES-SALES-WINDOW.md.
--   1. Sites 005 Hidalgo and 011 Laredo are border duty-free stores (kind border_duty_free). A sale there names, at the time of sale,
--      whether it is FOR EXPORT (no sales tax) or STAYS IN THE USA (taxed at the store's rate). perfume.sales_orders.sale_for_export.
--   2. An item category can carry no sales tax: catalog_values.sales_tax_exempt (item_category). Liquor is seeded exempt.
--      An exempt line is left out of the taxable amount on every invoice.
--   4. perfume.locations.borders_mexico: a site in a county bordering Mexico (34 TAC §3.323(e): a shipper-export refund there may be
--      made 24 hours after the goods cross; elsewhere 7 days). Seeded from the measured site cities: Laredo (Webb), Hidalgo-McAllen
--      (Hidalgo), El Paso (El Paso), Otay + San Ysidro (San Diego), Calexico (Imperial). Austin, New Orleans, 002, T1 stay false.
--   3. 005 Hidalgo's rate: Hidalgo, TX 8.25 % = TX 6.25 % + City of Hidalgo 2.00 % (Hidalgo County levies no county sales tax).
BEGIN;

ALTER TABLE perfume.sales_orders ADD COLUMN IF NOT EXISTS sale_for_export boolean;
COMMENT ON COLUMN perfume.sales_orders.sale_for_export IS 'Duty-free store sale: true = for export (no sales tax), false = stays in the USA (taxed). Set at the time of sale; NULL = not a duty-free sale / not yet chosen.';

ALTER TABLE perfume.catalog_values ADD COLUMN IF NOT EXISTS sales_tax_exempt boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN perfume.catalog_values.sales_tax_exempt IS 'item_category only: items of this category carry no sales tax (owner 2026-11-29 18:10 CT: liquor).';
ALTER TABLE perfume.catalog_values DROP CONSTRAINT IF EXISTS catalog_values_tax_exempt_kind;
ALTER TABLE perfume.catalog_values ADD CONSTRAINT catalog_values_tax_exempt_kind CHECK (NOT sales_tax_exempt OR kind = 'item_category');

INSERT INTO perfume.catalog_values (kind, value, sort, sales_tax_exempt)
SELECT 'item_category', 'Liquor', COALESCE((SELECT max(sort) FROM perfume.catalog_values WHERE kind = 'item_category'), 0) + 10, true
 WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values WHERE kind = 'item_category' AND lower(btrim(value)) = 'liquor' AND archived_at IS NULL);
UPDATE perfume.catalog_values SET sales_tax_exempt = true, updated_at = now()
 WHERE kind = 'item_category' AND lower(btrim(value)) = 'liquor' AND archived_at IS NULL;

ALTER TABLE perfume.locations ADD COLUMN IF NOT EXISTS borders_mexico boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN perfume.locations.borders_mexico IS 'Site is in a county bordering Mexico — 34 TAC §3.323(e) shipper-export refund wait is 24 h here, 7 days elsewhere.';
UPDATE perfume.locations SET borders_mexico = true, updated_at = now() WHERE code IN ('008', '011', '005', '012', '018', '019', '229');

UPDATE perfume.locations SET kind = 'border_duty_free', updated_at = now() WHERE code IN ('005', '011');
UPDATE perfume.locations
   SET state = 'TX', tax_jurisdiction = 'Hidalgo, TX — state 6.25 % + City of Hidalgo 2.00 % (no Hidalgo County sales tax)',
       sales_tax_rate_pct = 8.25, tax_rate_source = 'Avalara Hidalgo TX 2026 rate page (TX 6.25 % + city 2.00 %); Texas Comptroller local rates',
       tax_rate_verified_on = DATE '2026-11-29', updated_at = now()
 WHERE code = '005' AND sales_tax_rate_pct IS NULL;

COMMIT;
