/**
 * PERFUME — Customers home (L.55, owner 2026-11-28 21:37 CT).
 * Live counts/sums only. No stored figures.
 */
import type pg from "pg";

export async function customersHome(c: pg.PoolClient) {
  // Real sources (measured 11-29): perfume.customer_purchase_history — the owner's POS sales by customer, USD by MONTH (6,565 rows,
  // 2020-01 → 2026-11) and MXN by YEAR (kept apart, never added to USD); perfume.sales_orders (company_id) for the app's own orders.
  // Customers = approved companies whose role is customer or both.
  const kpis = (await c.query<{ total: number; active_90d: number; no_purchase_90d: number; with_ar: number; top_country: string | null }>(
    `WITH cu AS MATERIALIZED (SELECT id, country FROM perfume.contact_companies WHERE archived_at IS NULL AND approved_at IS NOT NULL AND role IN ('customer', 'both')),
          act AS (SELECT DISTINCT company_id FROM perfume.customer_purchase_history WHERE company_id IS NOT NULL AND currency = 'USD' AND period_kind = 'month'
                    AND period_start >= date_trunc('month', current_date) - interval '2 months'
                  UNION SELECT DISTINCT company_id FROM perfume.sales_orders WHERE archived_at IS NULL AND status <> 'cancelled' AND order_date >= current_date - 90)
     SELECT count(*)::int AS total,
            count(*) FILTER (WHERE cu.id IN (SELECT company_id FROM act))::int AS active_90d,
            count(*) FILTER (WHERE cu.id NOT IN (SELECT company_id FROM act WHERE company_id IS NOT NULL))::int AS no_purchase_90d,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.sales_orders o WHERE o.company_id = cu.id AND o.archived_at IS NULL AND o.status = 'open'))::int AS with_ar,
            (SELECT nullif(btrim(country), '') FROM cu WHERE nullif(btrim(country), '') IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 1) AS top_country
       FROM cu`)).rows[0] ?? { total: 0, active_90d: 0, no_purchase_90d: 0, with_ar: 0, top_country: null };
  const salesByMonth = (await c.query<{ month: string; revenue_cents: string; orders: number }>(
    `WITH m AS (SELECT generate_series(date_trunc('month', current_date) - interval '11 months', date_trunc('month', current_date), interval '1 month')::date AS mo)
     SELECT to_char(m.mo, 'YYYY-MM') AS month,
            coalesce((SELECT sum(h.amount_cents) FROM perfume.customer_purchase_history h WHERE h.currency = 'USD' AND h.period_kind = 'month' AND h.period_start = m.mo), 0)::bigint AS revenue_cents,
            coalesce((SELECT sum(h.invoices) FROM perfume.customer_purchase_history h WHERE h.currency = 'USD' AND h.period_kind = 'month' AND h.period_start = m.mo), 0)::int AS orders
       FROM m ORDER BY m.mo`)).rows;
  const topByRevenue = (await c.query<{ id: string; name: string; revenue_cents: string; orders: number }>(
    `SELECT co.id::text, co.name, sum(h.amount_cents)::bigint AS revenue_cents, sum(h.invoices)::int AS orders
       FROM perfume.customer_purchase_history h JOIN perfume.contact_companies co ON co.id = h.company_id AND co.archived_at IS NULL
      WHERE h.currency = 'USD' AND h.period_kind = 'month' AND h.period_start >= date_trunc('month', current_date) - interval '11 months'
      GROUP BY co.id, co.name ORDER BY revenue_cents DESC LIMIT 20`)).rows;
  return { as_of: new Date().toISOString(), kpis,
    sales_by_month: salesByMonth.map((r) => ({ ...r, revenue_cents: Number(r.revenue_cents) })),
    top_by_revenue: topByRevenue.map((r) => ({ ...r, revenue_cents: Number(r.revenue_cents) })) };
}
