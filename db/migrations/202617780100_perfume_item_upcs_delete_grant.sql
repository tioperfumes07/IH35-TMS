-- 202617780100 — L.168 (owner 12-13-2026 13:41 CT: "if fixes are needed create them, and fully finish"). A UPC typed onto the wrong
-- product must come off it: POST /api/v1/perfume/item-file/:id/upcs/remove (removeUpc, #30755) deletes that one item_upcs row and
-- writes an 'upc_removed' row in item_events (who, when, which UPC). 202616490100 granted SELECT/INSERT/UPDATE only, so the call
-- fails with "permission denied for table item_upcs" (measured live 12-13). Owner-only policy item_upcs_owner_only already covers it.
BEGIN;
GRANT DELETE ON perfume.item_upcs TO ih35_app;
COMMIT;
