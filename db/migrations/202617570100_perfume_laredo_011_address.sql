-- 202617570100 — PERFUME store 011 Laredo address. Owner 2026-11-29 21:35 CT (verbatim): "Laredo is Hidalgo street , iturbide is closed".
-- Google Places lists HKG Duty Free at 801 Hidalgo St, Laredo, TX 78040 (zip confirmed: downtowntx.org listing "801 Hidalgo St Laredo TX 78040").
-- 011 stays border_duty_free at 8.25 % (City of Laredo) from 202617520100 / 202617530100; only the street is set here.
BEGIN;

UPDATE perfume.locations
   SET address = '801 Hidalgo St, Laredo, TX 78040', updated_at = now()
 WHERE code = '011' AND address IS NULL;

COMMIT;
