/**
 * PERFUME — Vendors home (L.55, owner 2026-11-28 21:37 CT).
 * Live counts/sums only. No stored figures.
 */
import type pg from "pg";

export async function vendorsHome(c: pg.PoolClient) {
  // Real sources (measured): vendor companies = approved contact_companies with role vendor/both; their price-list vendors are
  // perfume.vendors.company_id; current lists = perfume.price_lists is_current AND not voided; purchases = perfume.purchase_orders
  // (vendor_id → perfume.vendors) with lines qty × unit_cost_cents, cancelled left out.
  const kpis = (await c.query<{ total: number; with_pricelist: number; with_ap: number; active_90d: number }>(
    `WITH ve AS MATERIALIZED (SELECT id FROM perfume.contact_companies WHERE archived_at IS NULL AND approved_at IS NOT NULL AND role IN ('vendor', 'both'))
     SELECT count(*)::int AS total,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.vendors v JOIN perfume.price_lists l ON l.vendor_id = v.id
                                            WHERE v.company_id = ve.id AND l.is_current AND l.voided_at IS NULL))::int AS with_pricelist,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.vendors v JOIN perfume.purchase_orders p ON p.vendor_id = v.id
                                            WHERE v.company_id = ve.id AND p.archived_at IS NULL AND p.status = 'open'))::int AS with_ap,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.vendors v JOIN perfume.purchase_orders p ON p.vendor_id = v.id
                                            WHERE v.company_id = ve.id AND p.archived_at IS NULL AND p.order_date >= current_date - 90))::int AS active_90d
       FROM ve`)).rows[0] ?? { total: 0, with_pricelist: 0, with_ap: 0, active_90d: 0 };
  const purchasesByMonth = (await c.query<{ month: string; amount_cents: string; orders: number }>(
    `WITH m AS (SELECT generate_series(date_trunc('month', current_date) - interval '11 months', date_trunc('month', current_date), interval '1 month')::date AS mo)
     SELECT to_char(m.mo, 'YYYY-MM') AS month,
            coalesce((SELECT sum(l.qty * l.unit_cost_cents) FROM perfume.purchase_order_lines l JOIN perfume.purchase_orders p ON p.id = l.po_id
                       WHERE p.archived_at IS NULL AND l.archived_at IS NULL AND p.status <> 'cancelled' AND date_trunc('month', p.order_date) = m.mo), 0)::bigint AS amount_cents,
            (SELECT count(*)::int FROM perfume.purchase_orders p WHERE p.archived_at IS NULL AND p.status <> 'cancelled' AND date_trunc('month', p.order_date) = m.mo) AS orders
       FROM m ORDER BY m.mo`)).rows;
  const topByPurchases = (await c.query<{ id: string; name: string; amount_cents: string; orders: number }>(
    `SELECT co.id::text, co.name, coalesce(sum(l.qty * l.unit_cost_cents), 0)::bigint AS amount_cents, count(DISTINCT p.id)::int AS orders
       FROM perfume.purchase_orders p JOIN perfume.vendors v ON v.id = p.vendor_id JOIN perfume.contact_companies co ON co.id = v.company_id
       LEFT JOIN perfume.purchase_order_lines l ON l.po_id = p.id AND l.archived_at IS NULL
      WHERE p.archived_at IS NULL AND p.status <> 'cancelled' AND p.order_date >= current_date - 365
      GROUP BY co.id, co.name ORDER BY amount_cents DESC LIMIT 20`)).rows;
  return { as_of: new Date().toISOString(), kpis,
    purchases_by_month: purchasesByMonth.map((r) => ({ ...r, amount_cents: Number(r.amount_cents) })),
    top_by_purchases: topByPurchases.map((r) => ({ ...r, amount_cents: Number(r.amount_cents) })) };
}
