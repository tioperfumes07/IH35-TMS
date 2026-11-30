-- Speed L.71.5: item-books page (linked=no filter was scanning item_links + item_account_map without indexes)
-- and conc-check (price_list_rows join was seqscanning).

BEGIN;

-- scentsx.item_links: LEFT JOIN on perfume_item_id (item-books FROM clause, DRIFT subquery)
CREATE INDEX IF NOT EXISTS idx_item_links_perfume_item_id_live
  ON scentsx.item_links (perfume_item_id) WHERE voided_at IS NULL;

-- scentsx.item_account_map: item-scope join (mi) and category-scope functional join (mc)
CREATE INDEX IF NOT EXISTS idx_item_account_map_item_live
  ON scentsx.item_account_map (item_id) WHERE scope = 'item' AND archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_item_account_map_category_lower
  ON scentsx.item_account_map (lower(btrim(category))) WHERE scope = 'category' AND archived_at IS NULL;

-- perfume.price_list_rows: conc-check ev CTE joins on item_id
CREATE INDEX IF NOT EXISTS idx_price_list_rows_item_id
  ON perfume.price_list_rows (item_id);

COMMIT;
