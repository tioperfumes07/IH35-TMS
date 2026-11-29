-- PERFUME — item history gains 'split' (owner 2026-11-28 22:53 CT "Yes split": two different products that were merged into one are
-- split back apart — YSL Y Refill vs Y, Black XS Her vs Black XS, Odyssey Mandarin vs Mandarin Sky). Additive; same kinds as before + 'split'.
ALTER TABLE perfume.item_events DROP CONSTRAINT IF EXISTS item_events_kind_check;
ALTER TABLE perfume.item_events ADD CONSTRAINT item_events_kind_check CHECK (kind = ANY (ARRAY['edited', 'tio_code', 'upc_added', 'upc_moved_in',
  'upc_moved_out', 'hk_code_added', 'hk_code_moved_in', 'hk_code_moved_out', 'line_linked', 'codes_filled', 'attributes', 'created', 'family',
  'price_override', 'split']));
