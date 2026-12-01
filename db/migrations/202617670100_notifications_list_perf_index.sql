-- IH35_MIGRATION_NO_TRANSACTION
-- 202617670100 — L.72.8 notifications list perf
--
-- FINDING: notifications list (GET /api/v1/notifications?limit=20) hitting 1292–4057 ms on live prod
--   after billing suspension lifted (2026-12-01). Root causes:
--   1. No composite index covering the WHERE+ORDER BY: user_id = $1 AND dismissed_at IS NULL
--      ORDER BY created_at DESC LIMIT $n. Existing idx_user_notif_user is on (user_id) only;
--      Postgres scans all rows for the user then sorts, which is O(n) per request.
--   2. The list query uses COUNT(*) OVER () to return a pagination total that no frontend
--      consumer ever reads — it forces a full scan of all matching rows on every bell poll.
--   3. notificationsTableReady() fires a SELECT to_regclass() round trip on every request;
--      the table is guaranteed to exist post-migration-0309, so the guard is dead overhead.
-- FIX: add composite index; remove COUNT(*) OVER () and notificationsTableReady() in code.
-- Concurrent: safe on a live table (no table lock).

-- CONCURRENTLY cannot run inside a BEGIN/COMMIT block; this migration is a single statement.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_user_notif_list
    ON notifications.user_notifications (user_id, dismissed_at, created_at DESC);
