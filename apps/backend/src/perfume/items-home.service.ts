/**
 * PERFUME — Items home (owner 2026-11-28 21:37 CT "every single module must follow the transp app format,
 * a home page for each module with kpis, relevant data, graphics"). Live counts from perfume.items.
 * Nothing stored, nothing typed.
 */
import type pg from "pg";

type Q = Pick<pg.PoolClient, "query">;

export async function itemsHome(c: Q) {
  const counts = (await c.query<{
    total: number; in_stock: number; no_cost: number; no_brand: number; missing_data: number;
    no_upc: number; families: number;
  }>(`
    SELECT
      count(*) FILTER (WHERE merged_into_id IS NULL)::int AS total,
      (SELECT count(*)::int FROM perfume.items i
        WHERE i.merged_into_id IS NULL
          AND EXISTS (SELECT 1 FROM perfume.item_stock s WHERE s.item_id = i.id AND s.qty_on_hand > 0)) AS in_stock,
      count(*) FILTER (WHERE merged_into_id IS NULL AND (cost_cents IS NULL OR cost_cents = 0))::int AS no_cost,
      count(*) FILTER (WHERE merged_into_id IS NULL AND brand IS NULL)::int AS no_brand,
      count(*) FILTER (WHERE merged_into_id IS NULL AND (upc IS NULL OR display_name IS NULL OR brand IS NULL))::int AS missing_data,
      count(*) FILTER (WHERE merged_into_id IS NULL AND upc IS NULL)::int AS no_upc,
      (SELECT count(DISTINCT family_id)::int FROM perfume.items WHERE merged_into_id IS NULL AND family_id IS NOT NULL) AS families
    FROM perfume.items`)).rows[0]!;

  const byBrand = (await c.query<{ brand: string; items: number; in_stock: number }>(`
    SELECT coalesce(nullif(brand, ''), 'No brand') AS brand,
           count(*)::int AS items,
           count(*) FILTER (WHERE EXISTS (
             SELECT 1 FROM perfume.item_stock s WHERE s.item_id = perfume.items.id AND s.qty_on_hand > 0
           ))::int AS in_stock
    FROM perfume.items WHERE merged_into_id IS NULL
    GROUP BY 1 ORDER BY items DESC, 1 LIMIT 15`)).rows;

  const byFamily = (await c.query<{ family: string; items: number }>(`
    SELECT coalesce(f.name, 'No family') AS family, count(i.id)::int AS items
    FROM perfume.items i
    LEFT JOIN perfume.item_families f ON f.id = i.family_id
    WHERE i.merged_into_id IS NULL
    GROUP BY f.name ORDER BY items DESC LIMIT 12`)).rows;

  const recentItems = (await c.query<{ id: string; display_name: string; brand: string | null; upc: string | null; created_at: string }>(`
    SELECT id, display_name, brand, upc, created_at::text
    FROM perfume.items WHERE merged_into_id IS NULL
    ORDER BY created_at DESC LIMIT 20`)).rows;

  return {
    as_of: new Date().toISOString(),
    kpis: counts,
    by_brand: byBrand,
    by_family: byFamily,
    recent_items: recentItems,
  };
}
