/**
 * PERFUME — Customers home (L.55, owner 2026-11-28 21:37 CT).
 * Live counts/sums only. No stored figures.
 */
import type pg from "pg";

export async function customersHome(c: pg.PoolClient) {
  const kpis = (await c.query<{
    total: number; active_90d: number; no_purchase_90d: number; with_ar: number; top_country: string | null;
  }>(
    `SELECT
       count(*)::int AS total,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.scentsx_sales s WHERE s.company_id = co.id AND s.date >= now() - interval '90 days'))::int AS active_90d,
       count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM perfume.scentsx_sales s WHERE s.company_id = co.id AND s.date >= now() - interval '90 days'))::int AS no_purchase_90d,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.scentsx_sales s WHERE s.company_id = co.id AND s.payment_status IN ('open','partial')))::int AS with_ar,
       (SELECT country FROM perfume.contact_companies WHERE role IN ('customer','both') AND archived_at IS NOT NULL AND approved_at IS NOT NULL AND country IS NOT NULL AND country <> '' GROUP BY country ORDER BY count(*) DESC LIMIT 1) AS top_country
     FROM perfume.contact_companies co
    WHERE co.archived_at IS NULL AND co.approved_at IS NOT NULL AND co.role IN ('customer','both')`)).rows[0] ?? { total: 0, active_90d: 0, no_purchase_90d: 0, with_ar: 0, top_country: null };

  const salesByMonth = (await c.query<{ month: string; revenue_cents: number; orders: number }>(
    `SELECT to_char(date_trunc('month', s.date), 'YYYY-MM') AS month,
            coalesce(sum(s.total_cents)::bigint, 0)::int AS revenue_cents,
            count(DISTINCT s.id)::int AS orders
       FROM perfume.scentsx_sales s
       JOIN perfume.contact_companies co ON co.id = s.company_id AND co.approved_at IS NOT NULL
      WHERE s.date >= now() - interval '12 months'
      GROUP BY 1 ORDER BY 1`)).rows;

  const topByRevenue = (await c.query<{ id: string; name: string; revenue_cents: number; orders: number }>(
    `SELECT co.id::text, co.name,
            coalesce(sum(s.total_cents), 0)::int AS revenue_cents,
            count(DISTINCT s.id)::int AS orders
       FROM perfume.contact_companies co
       LEFT JOIN perfume.scentsx_sales s ON s.company_id = co.id AND s.date >= now() - interval '12 months'
      WHERE co.archived_at IS NULL AND co.approved_at IS NOT NULL AND co.role IN ('customer','both')
      GROUP BY co.id, co.name
      ORDER BY revenue_cents DESC LIMIT 20`)).rows;

  return { as_of: new Date().toISOString(), kpis, sales_by_month: salesByMonth, top_by_revenue: topByRevenue };
}
