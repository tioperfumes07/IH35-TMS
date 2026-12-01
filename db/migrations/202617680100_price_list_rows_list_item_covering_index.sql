-- IH35_MIGRATION_NO_TRANSACTION
-- 202617680100 — stock-linkage perf: covering index for the unlinked-mine CTE.
--
-- FINDING (prod 2026-12-01 01:15 UTC, EXPLAIN ANALYZE as ih35_app): GET /api/v1/perfume/stock-linkage reads the current price-list
--   lines (52,340 of 529,219 rows) to split items into ours / vendors'. Through price_list_rows_list (list_id only) every line is a
--   heap fetch: 7,516 heap blocks, 6,400 read from disk, ~83 ms per pass, and the request makes that pass more than once.
-- FIX: (list_id, item_id) WHERE item_id IS NOT NULL — the CTE needs only those two columns with that exact filter, so it becomes an
--   index-only scan (table is 94% all-visible: relallvisible 31,034 / relpages 32,993). Additive; nothing else changes.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_price_list_rows_list_item
  ON perfume.price_list_rows (list_id, item_id) WHERE item_id IS NOT NULL;
