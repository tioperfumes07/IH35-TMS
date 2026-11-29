-- PERFUME — the POS code and ticket text take the owner's OWN shape (owner 2026-11-28 19:19 / 19:48 CT: "MY COMPANY CODES … H360R,
-- THAT IS WHAT I TYPE IN MY SYSTEM"; "it was in the file i already provided you … it was my item file").
-- Measured on his POS item export (ADETSALE.CSV, 4,486 codes): 471 codes carry ".", 4 carry "*" (MRJ2.50101, MCK1S3.3 …), the longest
-- code is 15; 12 ticket descriptions run 41–48 characters. 202617100100 allowed letters / digits / "-" and 40 characters, so 121 of
-- his codes were refused when written. Same constraint name, same other rules; only those two widen. Idempotent.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'perfume_items_control_check'
              AND pg_get_constraintdef(oid) NOT LIKE '%A-Za-z0-9.*-%') THEN
    ALTER TABLE perfume.items DROP CONSTRAINT perfume_items_control_check;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'perfume_items_control_check') THEN
    ALTER TABLE perfume.items ADD CONSTRAINT perfume_items_control_check CHECK (
      (pos_code IS NULL OR pos_code ~ '^[A-Za-z0-9.*-]{1,30}$')
      AND (ticket_description IS NULL OR length(btrim(ticket_description)) BETWEEN 1 AND 60)
      AND sold_by IN ('piece', 'pack')
      AND ((sold_by = 'piece' AND units_per_pack IS NULL) OR (sold_by = 'pack' AND units_per_pack BETWEEN 2 AND 100000))
      AND (special_price_cents IS NULL OR special_price_cents >= 0)
      AND (min_price_cents IS NULL OR min_price_cents >= 0));
  END IF;
END $$;
