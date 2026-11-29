/**
 * PERFUME — Vendors home (L.55, owner 2026-11-28 21:37 CT).
 * Live counts/sums only. No stored figures.
 */
import type pg from "pg";

export async function vendorsHome(c: pg.PoolClient) {
  const kpis = (await c.query<{ total: number; with_pricelist: number; with_ap: number; active_90d: number }>(
    `SELECT
       count(*)::int AS total,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.scentsx_supplier_profiles sp WHERE sp.company_id = co.id AND sp.archived_at IS NULL))::int AS with_pricelist,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.scentsx_purchases p WHERE p.vendor_id = co.id AND p.payment_status IN ('open','partial')))::int AS with_ap,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.scentsx_purchases p WHERE p.vendor_id = co.id AND p.order_date >= now() - interval '90 days'))::int AS active_90d
     FROM perfume.contact_companies co
    WHERE co.archived_at IS NULL AND co.approved_at IS NOT NULL AND co.role IN ('vendor','both')`)).rows[0] ?? { total: 0, with_pricelist: 0, with_ap: 0, active_90d: 0 };

  const purchasesByMonth = (await c.query<{ month: string; amount_cents: number; orders: number }>(
    `SELECT to_char(date_trunc('month', p.order_date), 'YYYY-MM') AS month,
            coalesce(sum(p.total_cents)::bigint, 0)::int AS amount_cents,
            count(DISTINCT p.id)::int AS orders
       FROM perfume.scentsx_purchases p
       JOIN perfume.contact_companies co ON co.id = p.vendor_id AND co.approved_at IS NOT NULL
      WHERE p.order_date >= now() - interval '12 months'
      GROUP BY 1 ORDER BY 1`)).rows;

  const topByPurchases = (await c.query<{ id: string; name: string; amount_cents: number; orders: number }>(
    `SELECT co.id::text, co.name,
            coalesce(sum(p.total_cents), 0)::int AS amount_cents,
            count(DISTINCT p.id)::int AS orders
       FROM perfume.contact_companies co
       LEFT JOIN perfume.scentsx_purchases p ON p.vendor_id = co.id AND p.order_date >= now() - interval '12 months'
      WHERE co.archived_at IS NULL AND co.approved_at IS NOT NULL AND co.role IN ('vendor','both')
      GROUP BY co.id, co.name
      ORDER BY amount_cents DESC LIMIT 20`)).rows;

  return { as_of: new Date().toISOString(), kpis, purchases_by_month: purchasesByMonth, top_by_purchases: topByPurchases };
}
