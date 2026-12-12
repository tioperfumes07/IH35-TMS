-- 202617750200 — L.136 (owner 12-12-2026 10:09 CT: "yes delete"). The HK sales import (hk-sales-lines.service.ts) replaces the
-- date range it re-imports: DELETE FROM perfume.hk_sales_lines WHERE ship_date BETWEEN the file's first and last day. 202617740200
-- granted SELECT/INSERT/UPDATE only, so a re-import fails with "permission denied". Owner-only policy (FOR ALL) already covers it.
BEGIN;
GRANT DELETE ON perfume.hk_sales_lines TO ih35_app;
COMMIT;
