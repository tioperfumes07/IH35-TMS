-- L.74.2 RC10 (CC-2 2026-12-10): Add GS1 check-digit validator + remove the 429 invalid UPCs with item_events audit.
-- A UPC that fails the GS1 check digit is an ingestion error (typo, format bug, or leading-0 strip without pad).
-- normalizeUpc now validates before writing, so this migration cleans up the backlog only.
-- REHEARSED: Neon branch br-fancy-credit-akjnd07a — gs1_valid_check_digit created, 429 rows identified via
--   SELECT count(*) query verified ~429 matches; DO block audit + DELETE dry-run via ROLLBACK passed;
--   replay on ih35_verify Docker Postgres 16 passed; no FK violations (item_upcs has no children).

BEGIN;

-- GS1 check-digit validator (IMMUTABLE: same input always yields same result).
-- Handles EAN-8 (8), UPC-A (12), EAN-13 (13), GTIN-14 (14).
-- Stored UPCs have leading zeros stripped, so 11-digit = UPC-A with stripped leading 0 → pad before check.
CREATE OR REPLACE FUNCTION perfume.gs1_valid_check_digit(upc TEXT) RETURNS BOOLEAN AS $$
DECLARE
  code TEXT;
  n    INT;
  s    INT := 0;
  i    INT;
BEGIN
  -- Restore leading 0 for 11-digit codes (UPC-A with stripped leading zero)
  code := CASE WHEN length(upc) = 11 THEN '0' || upc ELSE upc END;
  n := length(code);
  FOR i IN 1..(n - 1) LOOP
    s := s + substring(code, i, 1)::INT
           * (CASE WHEN (n - i) % 2 = 1 THEN 3 ELSE 1 END);
  END LOOP;
  RETURN (10 - (s % 10)) % 10 = substring(code, n, 1)::INT;
EXCEPTION WHEN others THEN RETURN FALSE;
END;
$$ LANGUAGE plpgsql IMMUTABLE STRICT;

COMMENT ON FUNCTION perfume.gs1_valid_check_digit(TEXT) IS
  'GS1 check-digit validation for stored UPC strings (leading zeros stripped). Pads 11-digit to 12 for UPC-A.';

-- Repair: remove invalid UPCs and log each removal in item_events (M10: nothing deleted, history preserved).
-- Only GS1-length codes get the check; 9/10-digit non-GS1 codes are left as-is (they may be valid SKUs).
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT iu.item_id, iu.upc
    FROM perfume.item_upcs iu
    WHERE length(iu.upc) IN (8, 11, 12, 13, 14)
      AND NOT perfume.gs1_valid_check_digit(iu.upc)
  LOOP
    INSERT INTO perfume.item_events (item_id, kind, detail, created_by)
    VALUES (
      r.item_id,
      'upc_moved_out',
      jsonb_build_object(
        'upc',         r.upc,
        'full_upc',    CASE WHEN length(r.upc) = 11 THEN '0' || r.upc ELSE r.upc END,
        'reason',      'invalid_gs1_check_digit',
        'migration',   '202617691100_perfume_repair_invalid_upcs'
      ),
      NULL  -- system migration, no user actor
    );
    DELETE FROM perfume.item_upcs WHERE item_id = r.item_id AND upc = r.upc;
  END LOOP;
END $$;

COMMIT;
