-- PERFUME — nightly integrity snapshots (L.78 Gate 3 2026-12-10).
-- Stores daily counts for 5 UPC integrity classes and bell-alert triggers.
-- CC-3 band: HH=09 (202617710900).

CREATE TABLE IF NOT EXISTS perfume.integrity_snapshots (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_date        date NOT NULL,
  -- integrity class counts
  upc_verified    int  NOT NULL DEFAULT 0,  -- item has >=1 UPC, all from upc/confirmed/key
  attribute_wrong int  NOT NULL DEFAULT 0,  -- item has UPC but name/size/conc mismatch on the matched line
  wrong_check     int  NOT NULL DEFAULT 0,  -- item has UPC but no current upc/confirmed/key line supports it
  twin            int  NOT NULL DEFAULT 0,  -- two active items share the same UPC
  not_linked      int  NOT NULL DEFAULT 0,  -- offer/008 item has no UPC at all
  -- bell alert counts
  verified_to_wrong_check int NOT NULL DEFAULT 0,  -- was verified yesterday, now wrong_check
  multi_product_upc       int NOT NULL DEFAULT 0,  -- item holds UPCs that belong to different products
  -- metadata
  total_items     int  NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE perfume.integrity_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE perfume.integrity_snapshots FORCE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS integrity_snapshots_run_date_uniq ON perfume.integrity_snapshots (run_date);

CREATE POLICY integrity_snapshots_owner ON perfume.integrity_snapshots
  USING (true) WITH CHECK (true);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON perfume.integrity_snapshots TO authenticated';
  END IF;
END $$;
