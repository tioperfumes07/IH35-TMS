-- 202617750100 — L.131 (owner 12-12-2026 09:57 CT, WCDI): "since this company sends updated lists for specific items each day
-- we need to keep the items pricing etc until it is replaced again by another price in its own lists."
-- A vendor with keeps_items_until_replaced = true sends partial offers. Each new offer becomes the vendor's one list in use and
-- CARRIES every line of the vendor's older lists whose item the new offer does not price; the older lists are then voided
-- (kept as the audit record). Result: one current list per vendor, the newest price per item, older prices kept until replaced.
-- rows_carried counts the lines a list carried from older lists (rows_saved stays the file's own lines).
-- Lead band 202617750100. Idempotent.
BEGIN;
ALTER TABLE perfume.vendors ADD COLUMN IF NOT EXISTS keeps_items_until_replaced boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN perfume.vendors.keeps_items_until_replaced IS
  'Vendor sends partial daily offers: a new list carries the older lists'' items it does not price, so each item keeps its last price until this vendor sends a newer one.';
ALTER TABLE perfume.price_lists ADD COLUMN IF NOT EXISTS rows_carried integer NOT NULL DEFAULT 0;
COMMENT ON COLUMN perfume.price_lists.rows_carried IS 'Lines carried from the vendor''s older lists (keeps_items_until_replaced vendors); rows_saved is the file''s own lines.';
-- WCDI Worldwide Limited (Hong Kong) — the vendor the owner named (live id read 12-12-2026).
UPDATE perfume.vendors SET keeps_items_until_replaced = true WHERE id = '4f6928d2-3f85-4c08-abbe-478192c52e09';
COMMIT;
