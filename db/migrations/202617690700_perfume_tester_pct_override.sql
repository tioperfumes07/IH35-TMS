-- PERFUME — per-item tester % override (L.73.2 owner 12-09-2026 "Tous Love Me The Onyx Parfum 90 ml tester = 75% of the
-- regular's price"). The price-level tester_pct (default 70) stays the global default; this per-item column wins when set.
-- Also widens item_events kind to record override history.

ALTER TABLE perfume.items ADD COLUMN IF NOT EXISTS tester_pct_override numeric(5, 2);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'items_tester_pct_override_check') THEN
    ALTER TABLE perfume.items ADD CONSTRAINT items_tester_pct_override_check CHECK (tester_pct_override > 0 AND tester_pct_override <= 100);
  END IF;
END $$;

ALTER TABLE perfume.item_events DROP CONSTRAINT IF EXISTS item_events_kind_check;
ALTER TABLE perfume.item_events ADD CONSTRAINT item_events_kind_check CHECK (kind = ANY (ARRAY[
  'edited', 'tio_code', 'upc_added', 'upc_moved_in', 'upc_moved_out',
  'hk_code_added', 'hk_code_moved_in', 'hk_code_moved_out',
  'line_linked', 'codes_filled', 'attributes', 'created', 'family',
  'price_override', 'split', 'tester_pct_override'
]));

-- Re-run auto-link for testers added since the original backfill.
UPDATE perfume.items i
   SET regular_item_id = perfume.find_regular_item(i.id, i.brand, i.name, i.size_ml, i.conc, i.flags),
       updated_at = now()
 WHERE i.merged_into_id IS NULL
   AND i.regular_item_id IS NULL
   AND 'TESTER' = ANY(coalesce(i.flags, '{}'))
   AND perfume.find_regular_item(i.id, i.brand, i.name, i.size_ml, i.conc, i.flags) IS NOT NULL;
