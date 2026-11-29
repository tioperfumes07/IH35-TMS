/**
 * PERFUME — Price desk home (owner 2026-11-28 21:37 CT "every single module must follow the transp app format, a home page for each module
 * with kpis, relevant data, graphics"). Live counts from perfume.price_lists / price_list_rows / vendors / items / item_costs only.
 * "Current list" = is_current AND not voided (the same rule the desk grid prices from).
 */
import type pg from "pg";

export async function deskHome(c: pg.PoolClient) {
  const k = (await c.query(
    `SELECT (SELECT count(*)::int FROM perfume.price_lists l WHERE l.is_current AND l.voided_at IS NULL) AS current_lists,
            (SELECT count(DISTINCT l.vendor_id)::int FROM perfume.price_lists l WHERE l.is_current AND l.voided_at IS NULL) AS vendors_with_list,
            (SELECT count(*)::int FROM perfume.price_lists l WHERE l.is_current AND l.voided_at IS NULL AND l.list_date < current_date - 30) AS lists_older_30d,
            (SELECT count(*)::int FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id WHERE l.is_current AND l.voided_at IS NULL AND r.match_status = 'matched') AS rows_matched,
            (SELECT count(*)::int FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id WHERE l.is_current AND l.voided_at IS NULL AND r.match_status = 'review') AS rows_review,
            (SELECT count(*)::int FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id WHERE l.is_current AND l.voided_at IS NULL AND r.match_status = 'unmatched') AS rows_unmatched,
            (SELECT count(*)::int FROM perfume.items i WHERE i.merged_into_id IS NULL) AS items,
            (SELECT count(*)::int FROM perfume.items i WHERE i.merged_into_id IS NULL AND EXISTS (SELECT 1 FROM perfume.item_costs ic WHERE ic.item_id = i.id AND coalesce(ic.avg_cost_cents, ic.last_cost_cents, 0) > 0)) AS items_with_cost,
            (SELECT count(DISTINCT r.item_id)::int FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id WHERE l.is_current AND l.voided_at IS NULL AND r.match_status = 'matched') AS items_on_a_list`)).rows[0];
  const byVendor = (await c.query<{ vendor: string; kind: string; list_date: string; matched: number; review: number; unmatched: number }>(
    `SELECT coalesce(v.short_name, v.name) AS vendor, v.kind, to_char(l.list_date, 'YYYY-MM-DD') AS list_date,
            count(*) FILTER (WHERE r.match_status = 'matched')::int AS matched, count(*) FILTER (WHERE r.match_status = 'review')::int AS review,
            count(*) FILTER (WHERE r.match_status = 'unmatched')::int AS unmatched
       FROM perfume.price_lists l JOIN perfume.vendors v ON v.id = l.vendor_id LEFT JOIN perfume.price_list_rows r ON r.list_id = l.id
      WHERE l.is_current AND l.voided_at IS NULL
      GROUP BY 1, 2, 3 ORDER BY count(*) DESC, 1`)).rows;
  const age = (await c.query<{ bucket: string; lists: number }>(
    `SELECT b.bucket, count(l.id)::int AS lists FROM (VALUES (1, '0–7 days'), (2, '8–30 days'), (3, '31–90 days'), (4, '90+ days')) AS b(o, bucket)
       LEFT JOIN perfume.price_lists l ON l.is_current AND l.voided_at IS NULL AND
            CASE WHEN current_date - l.list_date <= 7 THEN 1 WHEN current_date - l.list_date <= 30 THEN 2 WHEN current_date - l.list_date <= 90 THEN 3 ELSE 4 END = b.o
      GROUP BY b.o, b.bucket ORDER BY b.o`)).rows;
  return { kpis: k, by_vendor: byVendor, list_age: age };
}
