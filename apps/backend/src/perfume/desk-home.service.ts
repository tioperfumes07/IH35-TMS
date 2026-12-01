/**
 * PERFUME — Price desk home (owner 2026-11-28 21:37 CT "every single module must follow the transp app format, a home page for each module
 * with kpis, relevant data, graphics"). Live counts from perfume.price_lists / price_list_rows / vendors / items / item_costs only.
 * "Current list" = is_current AND not voided (the same rule the desk grid prices from).
 */
import type pg from "pg";

export async function deskHome(c: pg.PoolClient) {
  // 2026-12-01 01:58 UTC (CC-3 sweep: 1,254 ms cold): the KPIs and the per-vendor table read the current lists' 52,340 lines once
  // (rr), not five times — prod EXPLAIN 536 + 364 ms → 106–119 ms, same KPIs (md5 3b4064ac…) and same 51 vendor rows (md5 6f9b550b…).
  // by_vendor keeps its order: lines per (vendor, kind, list date) desc — a list with no lines counts 1, as the LEFT JOIN did — then name.
  const one = (await c.query<{ kpis: Record<string, number>; by_vendor: { vendor: string; kind: string; list_date: string; matched: number; review: number; unmatched: number }[] }>(
    `WITH cl AS MATERIALIZED (SELECT l.id, l.vendor_id, l.list_date FROM perfume.price_lists l WHERE l.is_current AND l.voided_at IS NULL),
     rr AS MATERIALIZED (SELECT r.list_id, r.item_id, r.match_status FROM perfume.price_list_rows r WHERE r.list_id IN (SELECT id FROM cl)),
     pv AS (SELECT list_id, count(*)::int AS n, count(*) FILTER (WHERE match_status = 'matched')::int AS matched, count(*) FILTER (WHERE match_status = 'review')::int AS review, count(*) FILTER (WHERE match_status = 'unmatched')::int AS unmatched FROM rr GROUP BY list_id),
     k AS (SELECT (SELECT count(*)::int FROM cl) AS current_lists, (SELECT count(DISTINCT vendor_id)::int FROM cl) AS vendors_with_list, (SELECT count(*)::int FROM cl WHERE list_date < current_date - 30) AS lists_older_30d,
            (SELECT coalesce(sum(matched),0)::int FROM pv) AS rows_matched, (SELECT coalesce(sum(review),0)::int FROM pv) AS rows_review, (SELECT coalesce(sum(unmatched),0)::int FROM pv) AS rows_unmatched,
            (SELECT count(*)::int FROM perfume.items i WHERE i.merged_into_id IS NULL) AS items,
            (SELECT count(*)::int FROM perfume.items i WHERE i.merged_into_id IS NULL AND EXISTS (SELECT 1 FROM perfume.item_costs ic WHERE ic.item_id = i.id AND coalesce(ic.avg_cost_cents, ic.last_cost_cents, 0) > 0)) AS items_with_cost,
            (SELECT count(DISTINCT item_id)::int FROM rr WHERE match_status = 'matched') AS items_on_a_list),
     bv AS (SELECT coalesce(v.short_name, v.name) AS vendor, v.kind, to_char(cl.list_date, 'YYYY-MM-DD') AS list_date, coalesce(sum(pv.matched),0)::int AS matched, coalesce(sum(pv.review),0)::int AS review, coalesce(sum(pv.unmatched),0)::int AS unmatched, sum(greatest(coalesce(pv.n,0),1)) AS n
              FROM cl JOIN perfume.vendors v ON v.id = cl.vendor_id LEFT JOIN pv ON pv.list_id = cl.id GROUP BY 1, 2, 3)
    SELECT row_to_json(k)::jsonb AS kpis, (SELECT coalesce(jsonb_agg(jsonb_build_object('vendor', vendor, 'kind', kind, 'list_date', list_date, 'matched', matched, 'review', review, 'unmatched', unmatched) ORDER BY n DESC, vendor), '[]'::jsonb) FROM bv) AS by_vendor FROM k`)).rows[0]!;
  const k = one.kpis;
  const byVendor = one.by_vendor;
  const age = (await c.query<{ bucket: string; lists: number }>(
    `SELECT b.bucket, count(l.id)::int AS lists FROM (VALUES (1, '0–7 days'), (2, '8–30 days'), (3, '31–90 days'), (4, '90+ days')) AS b(o, bucket)
       LEFT JOIN perfume.price_lists l ON l.is_current AND l.voided_at IS NULL AND
            CASE WHEN current_date - l.list_date <= 7 THEN 1 WHEN current_date - l.list_date <= 30 THEN 2 WHEN current_date - l.list_date <= 90 THEN 3 ELSE 4 END = b.o
      GROUP BY b.o, b.bucket ORDER BY b.o`)).rows;
  return { kpis: k, by_vendor: byVendor, list_age: age };
}
