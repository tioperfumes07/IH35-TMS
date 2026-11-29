-- 202617520100 — PERFUME sales tax per store (owner 2026-11-29 17:14 CT: "for every location the sales tax might be different, and for
-- duty free shops there should be no sales tax"). Repo doc: docs/perfume/11-29-2026-OWNER-17-14-SALES-TAX-STORES-SALES-WINDOW.md.
-- Measured on prod: 12 locations in TX (Laredo, McAllen, El Paso, Austin), CA (Otay, San Ysidro, Calexico) and LA (New Orleans); none
-- carries a tax rate or a state; ScentsX taxed every sale at one constant 8.25 %.
-- Each location now carries its own sales tax: state, jurisdiction, combined rate (percent, 4 decimals — California rates such as 7.375 % do not fit whole basis points), source + verified date.
-- Duty-free is NOT a new flag: the site's existing kind (airport_duty_free / border_duty_free) already says it — one source of truth.
-- Seeded ONLY where verified: 011 Laredo and 008 Perfume Bodega Laredo = 8.25 % (TX 6.25 + Webb County 0.50 + City of Laredo 1.25 +
-- Laredo transit 0.25). Every other store stays unset — invoicing a sale there is refused until its rate is set on Inventory › Sites.
BEGIN;

ALTER TABLE perfume.locations ADD COLUMN IF NOT EXISTS state text CHECK (state IS NULL OR state ~ '^[A-Z]{2}$');
ALTER TABLE perfume.locations ADD COLUMN IF NOT EXISTS tax_jurisdiction text CHECK (tax_jurisdiction IS NULL OR length(btrim(tax_jurisdiction)) BETWEEN 1 AND 200);
ALTER TABLE perfume.locations ADD COLUMN IF NOT EXISTS sales_tax_rate_pct numeric(7,4) CHECK (sales_tax_rate_pct IS NULL OR sales_tax_rate_pct BETWEEN 0 AND 20);
ALTER TABLE perfume.locations ADD COLUMN IF NOT EXISTS tax_rate_source text CHECK (tax_rate_source IS NULL OR length(btrim(tax_rate_source)) BETWEEN 1 AND 500);
ALTER TABLE perfume.locations ADD COLUMN IF NOT EXISTS tax_rate_verified_on date;
COMMENT ON COLUMN perfume.locations.sales_tax_rate_pct IS 'Combined sales tax rate charged at this location, percent to 4 decimals (8.25, 7.375). NULL = not set: sales here are refused until set.';

UPDATE perfume.locations
   SET state = 'TX', tax_jurisdiction = 'Laredo, TX — state 6.25 % + Webb County 0.50 % + City of Laredo 1.25 % + Laredo transit 0.25 %',
       sales_tax_rate_pct = 8.25, tax_rate_source = 'Texas Comptroller local sales tax rates; Avalara Laredo TX rate page (2026)',
       tax_rate_verified_on = DATE '2026-11-29', updated_at = now()
 WHERE code IN ('011', '008') AND sales_tax_rate_pct IS NULL;

COMMIT;
