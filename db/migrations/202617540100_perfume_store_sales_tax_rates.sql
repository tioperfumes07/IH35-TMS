-- 202617540100 — PERFUME store sales tax rates, each with its source (owner 2026-11-29 17:14 CT "for every location the sales tax might be
-- different"; 18:42 CT "make sure you and all coders complete all pending items"). Repo doc: docs/perfume/11-29-2026-PENDING-REGISTER.md.
-- Verified 2026-11-29 by LEAD (CC2's board table had 3 wrong rates: Calexico ~9.75 → 8.25, New Orleans 9.45 → 10.0, Otay by Chula Vista):
--   012 El Paso, TX   8.25 % — TX 6.25 % + local 2.00 % (Texas caps local sales tax at 2 %; El Paso is at the cap)
--   230 Austin, TX    8.25 % — TX 6.25 % + local 2.00 % (at the cap)
--   019 San Ysidro    7.75 % — City of San Diego, CDTFA rate table effective 2026-10-01
--   229 Calexico      8.25 % — Imperial County / City of Calexico, CDTFA rate table effective 2026-10-01
--   231 New Orleans  10.00 % — Louisiana 5 % + Orleans Parish 5 % (City of New Orleans, nola.gov/sales-tax-rate)
-- NOT seeded: 018 Otay — 7.75 % inside the City of San Diego (Otay Mesa) or 8.75 % in Chula Vista; the store's address decides (owner).
-- Only sites with no rate yet are touched (a rate set on Inventory › Sites is never overwritten).
BEGIN;

UPDATE perfume.locations SET state = 'TX', tax_jurisdiction = 'El Paso, TX — state 6.25 % + local 2.00 % (Texas local cap)', sales_tax_rate_pct = 8.25,
       tax_rate_source = 'Texas Comptroller local sales tax (local cap 2 %); Stripe/Avalara El Paso 2026 = 8.25 %', tax_rate_verified_on = DATE '2026-11-29', updated_at = now()
 WHERE code = '012' AND sales_tax_rate_pct IS NULL;
UPDATE perfume.locations SET state = 'TX', tax_jurisdiction = 'Austin, TX — state 6.25 % + local 2.00 % (Texas local cap)', sales_tax_rate_pct = 8.25,
       tax_rate_source = 'Texas Comptroller local sales tax (local cap 2 %); Stripe/Avalara Austin 2026 = 8.25 %', tax_rate_verified_on = DATE '2026-11-29', updated_at = now()
 WHERE code = '230' AND sales_tax_rate_pct IS NULL;
UPDATE perfume.locations SET state = 'CA', tax_jurisdiction = 'San Ysidro — City of San Diego, CA', sales_tax_rate_pct = 7.75,
       tax_rate_source = 'CDTFA California City & County Sales & Use Tax Rates, effective 2026-10-01: San Diego 7.750 %', tax_rate_verified_on = DATE '2026-11-29', updated_at = now()
 WHERE code = '019' AND sales_tax_rate_pct IS NULL;
UPDATE perfume.locations SET state = 'CA', tax_jurisdiction = 'Calexico, Imperial County, CA', sales_tax_rate_pct = 8.25,
       tax_rate_source = 'CDTFA California City & County Sales & Use Tax Rates, effective 2026-10-01: Calexico 8.250 %', tax_rate_verified_on = DATE '2026-11-29', updated_at = now()
 WHERE code = '229' AND sales_tax_rate_pct IS NULL;
UPDATE perfume.locations SET state = 'LA', tax_jurisdiction = 'New Orleans, LA — state 5 % + Orleans Parish 5 %', sales_tax_rate_pct = 10.00,
       tax_rate_source = 'City of New Orleans, nola.gov/sales-tax-rate: combined Louisiana + Orleans Parish 10 %', tax_rate_verified_on = DATE '2026-11-29', updated_at = now()
 WHERE code = '231' AND sales_tax_rate_pct IS NULL;
-- Otay is in a county bordering Mexico regardless of its city (San Diego County).
UPDATE perfume.locations SET state = 'CA', updated_at = now() WHERE code = '018' AND state IS NULL;

COMMIT;
