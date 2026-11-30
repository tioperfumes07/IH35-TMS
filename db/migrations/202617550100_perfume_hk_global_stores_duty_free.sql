-- 202617550100 — PERFUME stores are HK Global's "HKG Duty Free" stores (owner 2026-11-29 19:01-19:02 CT: "It is Hk global" · "All stores are
-- Hk only scentsx dba Tio perfumes Llc , Tio perfumes 2 Llc and Tio perfumes Mexico are mine. Hk global stores I will Manage, but in the app
-- we all share same inventory for right now"). The app keeps ONE shared inventory; nothing about ownership changes in the books here.
-- Owner 18:59 CT: "Check the address search google and use that". Google Places (2026-11-29) lists every store as "HKG Duty Free":
--   005 Hidalgo   1002 International Blvd, Hidalgo, TX 78557       (City of Hidalgo — confirms 8.25 %)
--   012 El Paso   821 S Stanton St #3338, El Paso, TX 79901
--   018 Otay      2493 Roll Dr #214, San Diego, CA 92154           (Otay Mesa, City of San Diego → CDTFA 7.750 %)
--   019 San Ysidro 443 E San Ysidro Blvd, San Ysidro, CA 92173   (City of San Diego → 7.750 %, already set)
--   229 Calexico  229 Imperial Ave, Calexico, CA 92231
--   011 Laredo    two HKG Duty Free stores on Google (801 Hidalgo St and 1114 Iturbide St) — address left for the owner to pick.
-- Each is a duty-free store: a sale names For export (no sales tax) or Stays in the USA (the store's rate) — migration 202617530100.
BEGIN;

UPDATE perfume.locations SET address = '1002 International Blvd, Hidalgo, TX 78557', updated_at = now() WHERE code = '005' AND address IS NULL;
UPDATE perfume.locations SET address = '821 S Stanton St #3338, El Paso, TX 79901', kind = 'border_duty_free', updated_at = now() WHERE code = '012';
UPDATE perfume.locations SET address = '2493 Roll Dr #214, San Diego, CA 92154', kind = 'border_duty_free', state = 'CA',
       tax_jurisdiction = 'Otay Mesa — City of San Diego, CA', sales_tax_rate_pct = 7.75,
       tax_rate_source = 'Google Places: HKG Duty Free, 2493 Roll Dr #214, San Diego CA 92154; CDTFA rate table effective 2026-10-01: San Diego 7.750 %',
       tax_rate_verified_on = DATE '2026-11-29', updated_at = now()
 WHERE code = '018' AND sales_tax_rate_pct IS NULL;
UPDATE perfume.locations SET kind = 'border_duty_free', updated_at = now() WHERE code = '018';
UPDATE perfume.locations SET address = '443 E San Ysidro Blvd, San Ysidro, CA 92173', kind = 'border_duty_free', updated_at = now() WHERE code = '019';
UPDATE perfume.locations SET address = '229 Imperial Ave, Calexico, CA 92231', kind = 'border_duty_free', updated_at = now() WHERE code = '229';

COMMIT;
