/**
 * PERFUME — Items home (owner 2026-11-28 21:37 CT "every single module must follow the transp app format,
 * a home page for each module with kpis, relevant data, graphics"). Live counts from perfume.items.
 * Nothing stored, nothing typed.
 */
import type pg from "pg";

type Q = Pick<pg.PoolClient, "query">;

export async function itemsHome(c: Q) {
  // Real schema (measured): stock = perfume.item_stock.qty per site; cost = perfume.item_costs (avg, else last; < $1 = no cost, the
  // MIN_COST_CENTS floor); UPCs = perfume.item_upcs; brand '' / '?' = no brand; families = perfume.item_families via items.family_id.
  const counts = (await c.query<{ total: number; in_stock: number; no_cost: number; no_brand: number; missing_data: number; no_upc: number; families: number }>(`
    WITH i AS MATERIALIZED (SELECT id, brand, size_ml, gender, conc, family_id FROM perfume.items WHERE merged_into_id IS NULL),
         -- On hand today = the CURRENT HK inventory-aging report (the owner's stock, loaded on Inventory home) or the app's own ledger.
         hk AS MATERIALIZED (SELECT DISTINCT l.item_id FROM perfume.inventory_snapshot_lines l JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id
                               WHERE s.is_current AND s.voided_at IS NULL AND l.item_id IS NOT NULL AND l.qty > 0)
    SELECT count(*)::int AS total,
           count(*) FILTER (WHERE i.id IN (SELECT item_id FROM hk) OR EXISTS (SELECT 1 FROM perfume.item_stock s WHERE s.item_id = i.id AND s.qty > 0))::int AS in_stock,
           count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM perfume.item_costs ic WHERE ic.item_id = i.id AND coalesce(ic.avg_cost_cents, ic.last_cost_cents, 0) >= 100))::int AS no_cost,
           count(*) FILTER (WHERE btrim(coalesce(brand, '')) IN ('', '?'))::int AS no_brand,
           count(*) FILTER (WHERE size_ml IS NULL OR btrim(coalesce(gender, '')) = '' OR btrim(coalesce(conc, '')) = '')::int AS missing_data,
           count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM perfume.item_upcs u WHERE u.item_id = i.id))::int AS no_upc,
           count(DISTINCT family_id)::int AS families
      FROM i`)).rows[0]!;
  const byBrand = (await c.query<{ brand: string; items: number; in_stock: number }>(`
    WITH hk AS MATERIALIZED (SELECT DISTINCT l.item_id FROM perfume.inventory_snapshot_lines l JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id
                              WHERE s.is_current AND s.voided_at IS NULL AND l.item_id IS NOT NULL AND l.qty > 0)
    SELECT coalesce(nullif(btrim(i.brand), ''), 'No brand') AS brand, count(*)::int AS items,
           count(*) FILTER (WHERE i.id IN (SELECT item_id FROM hk) OR EXISTS (SELECT 1 FROM perfume.item_stock s WHERE s.item_id = i.id AND s.qty > 0))::int AS in_stock
      FROM perfume.items i WHERE i.merged_into_id IS NULL GROUP BY 1 ORDER BY in_stock DESC, items DESC, 1 LIMIT 15`)).rows;
  const byFamily = (await c.query<{ family: string; items: number }>(`
    SELECT coalesce(f.name, 'No family') AS family, count(i.id)::int AS items
      FROM perfume.items i LEFT JOIN perfume.item_families f ON f.id = i.family_id
     WHERE i.merged_into_id IS NULL GROUP BY 1 ORDER BY items DESC LIMIT 12`)).rows;
  const recentItems = (await c.query<{ id: string; display_name: string; brand: string | null; upc: string | null; created_at: string }>(`
    SELECT i.id::text, i.display_name, i.brand, (SELECT u.upc FROM perfume.item_upcs u WHERE u.item_id = i.id ORDER BY u.upc LIMIT 1) AS upc, i.created_at::text
      FROM perfume.items i WHERE i.merged_into_id IS NULL ORDER BY i.created_at DESC LIMIT 20`)).rows;
  return { as_of: new Date().toISOString(), kpis: counts, by_brand: byBrand, by_family: byFamily, recent_items: recentItems };
}
