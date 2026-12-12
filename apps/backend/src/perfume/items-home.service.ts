/**
 * PERFUME — Items home (owner 2026-11-28 21:37 CT "every single module must follow the transp app format,
 * a home page for each module with kpis, relevant data, graphics"). Live counts from perfume.items.
 * Nothing stored, nothing typed.
 */
import type pg from "pg";

type Q = Pick<pg.PoolClient, "query">;

export async function itemsHome(c: Q) {
  // Single CTE query replaces 4 serial round-trips; has_cost/has_upc replace N+1 EXISTS per item;
  // hk and in_stk are computed once and reused across kpis and by_brand.
  type Kpis = { total: number; in_stock: number; no_cost: number; no_brand: number; missing_data: number; no_upc: number; families: number };
  type ByBrand = { brand: string; items: number; in_stock: number };
  type ByFamily = { family: string; items: number };
  type RecentItem = { id: string; display_name: string; brand: string | null; upc: string | null; created_at: string };
  const row = (await c.query<{ kpis: Kpis; by_brand: ByBrand[]; by_family: ByFamily[]; recent_items: RecentItem[] }>(`
    WITH i AS MATERIALIZED (
      SELECT id, brand, size_ml, gender, conc, family_id, display_name, created_at
        FROM perfume.items WHERE merged_into_id IS NULL
    ),
    hk AS MATERIALIZED (
      SELECT DISTINCT l.item_id
        FROM perfume.inventory_snapshot_lines l
        JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id
       WHERE s.is_current AND s.voided_at IS NULL AND l.item_id IS NOT NULL AND l.qty > 0 AND coalesce(l.item_group, '03') = '03'
    ),
    stk AS (SELECT DISTINCT item_id FROM perfume.item_stock WHERE qty > 0 AND item_id IS NOT NULL),
    in_stk AS (SELECT id FROM i WHERE id IN (SELECT item_id FROM hk) OR id IN (SELECT item_id FROM stk)),
    has_cost AS (SELECT item_id FROM perfume.item_costs WHERE coalesce(avg_cost_cents, last_cost_cents, 0) >= 100 AND item_id IS NOT NULL),
    has_upc AS (SELECT DISTINCT item_id FROM perfume.item_upcs WHERE item_id IS NOT NULL),
    kpis AS (
      SELECT count(*)::int AS total,
             (SELECT count(*)::int FROM in_stk) AS in_stock,
             count(*) FILTER (WHERE id NOT IN (SELECT item_id FROM has_cost))::int AS no_cost,
             count(*) FILTER (WHERE btrim(coalesce(brand, '')) IN ('', '?'))::int AS no_brand,
             count(*) FILTER (WHERE size_ml IS NULL OR btrim(coalesce(gender, '')) = '' OR btrim(coalesce(conc, '')) = '')::int AS missing_data,
             count(*) FILTER (WHERE id NOT IN (SELECT item_id FROM has_upc))::int AS no_upc,
             count(DISTINCT family_id)::int AS families
        FROM i
    ),
    bb AS (
      SELECT coalesce(nullif(btrim(brand), ''), 'No brand') AS brand,
             count(*)::int AS items,
             count(*) FILTER (WHERE id IN (SELECT id FROM in_stk))::int AS in_stock
        FROM i GROUP BY 1
    ),
    bf AS (
      SELECT coalesce(f.name, 'No family') AS family, count(i2.id)::int AS items
        FROM i i2 LEFT JOIN perfume.item_families f ON f.id = i2.family_id GROUP BY 1
    ),
    rc AS (SELECT id, display_name, brand, created_at FROM i ORDER BY created_at DESC LIMIT 20),
    rc_upc AS (
      SELECT DISTINCT ON (item_id) item_id, upc
        FROM perfume.item_upcs WHERE item_id IN (SELECT id FROM rc) ORDER BY item_id, upc
    )
    SELECT
      (SELECT row_to_json(k) FROM kpis k) AS kpis,
      (SELECT coalesce(json_agg(b ORDER BY b.in_stock DESC, b.items DESC, b.brand), '[]'::json)
         FROM (SELECT * FROM bb ORDER BY in_stock DESC, items DESC, brand LIMIT 15) b) AS by_brand,
      (SELECT coalesce(json_agg(f ORDER BY f.items DESC), '[]'::json)
         FROM (SELECT * FROM bf ORDER BY items DESC LIMIT 12) f) AS by_family,
      (SELECT coalesce(json_agg(r ORDER BY r.created_at DESC), '[]'::json)
         FROM (SELECT rc.id::text, rc.display_name, rc.brand, rc_upc.upc, rc.created_at::text
                 FROM rc LEFT JOIN rc_upc ON rc_upc.item_id = rc.id ORDER BY rc.created_at DESC) r) AS recent_items`)).rows[0]!;
  return { as_of: new Date().toISOString(), kpis: row.kpis, by_brand: row.by_brand ?? [], by_family: row.by_family ?? [], recent_items: row.recent_items ?? [] };
}
