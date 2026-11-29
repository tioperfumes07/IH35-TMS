/**
 * PERFUME — Sales home (owner 2026-11-28 21:37 CT "every single module must follow the transp app format,
 * a home page for each module with kpis, relevant data, graphics"). Live counts from perfume.quotes +
 * perfume.sales_orders. Nothing stored, nothing typed.
 */
import type pg from "pg";

type Q = Pick<pg.PoolClient, "query">;

export async function salesHome(c: Q) {
  const counts = (await c.query<{
    quotes_open: number; quotes_total: number;
    orders_open: number; orders_total: number;
    invoiced_this_month_cents: string;
    ar_open_cents: string;
  }>(`
    SELECT
      count(*) FILTER (WHERE q.archived_at IS NULL AND q.status = 'open')::int AS quotes_open,
      count(*) FILTER (WHERE q.archived_at IS NULL)::int AS quotes_total
    FROM perfume.quotes q`)).rows[0]!;

  const orderCounts = (await c.query<{
    orders_open: number; orders_total: number;
    invoiced_this_month_cents: string; ar_open_cents: string;
  }>(`
    SELECT
      count(*) FILTER (WHERE o.archived_at IS NULL AND o.status IN ('open', 'confirmed'))::int AS orders_open,
      count(*) FILTER (WHERE o.archived_at IS NULL)::int AS orders_total,
      (SELECT coalesce(sum(l.qty * l.unit_price_cents), 0)::bigint FROM perfume.sales_order_lines l
        JOIN perfume.sales_orders o2 ON o2.id = l.so_id
        WHERE o2.archived_at IS NULL AND l.archived_at IS NULL
          AND o2.status = 'invoiced'
          AND date_trunc('month', o2.updated_at) = date_trunc('month', now())) AS invoiced_this_month_cents,
      (SELECT coalesce(sum(l.qty * l.unit_price_cents), 0)::bigint FROM perfume.sales_order_lines l
        JOIN perfume.sales_orders o2 ON o2.id = l.so_id
        WHERE o2.archived_at IS NULL AND l.archived_at IS NULL
          AND o2.status IN ('open', 'confirmed', 'invoiced')) AS ar_open_cents
    FROM perfume.sales_orders o`)).rows[0]!;

  const byMonth = (await c.query<{ month: string; quotes: number; orders: number; invoiced_cents: string }>(`
    WITH m AS (SELECT generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') AS mo)
    SELECT to_char(m.mo, 'YYYY-MM') AS month,
           (SELECT count(*)::int FROM perfume.quotes q WHERE q.archived_at IS NULL AND date_trunc('month', q.quote_date::timestamp) = m.mo) AS quotes,
           (SELECT count(*)::int FROM perfume.sales_orders o WHERE o.archived_at IS NULL AND date_trunc('month', o.order_date::timestamp) = m.mo) AS orders,
           (SELECT coalesce(sum(l.qty * l.unit_price_cents), 0)::bigint FROM perfume.sales_order_lines l
              JOIN perfume.sales_orders o ON o.id = l.so_id
              WHERE o.archived_at IS NULL AND l.archived_at IS NULL AND o.status = 'invoiced'
                AND date_trunc('month', o.order_date::timestamp) = m.mo) AS invoiced_cents
    FROM m ORDER BY m.mo`)).rows;

  const topCustomers = (await c.query<{ customer_name: string; orders: number; total_cents: string }>(`
    SELECT o.customer_name,
           count(*)::int AS orders,
           coalesce(sum(l.qty * l.unit_price_cents), 0)::bigint AS total_cents
    FROM perfume.sales_orders o
    LEFT JOIN perfume.sales_order_lines l ON l.so_id = o.id AND l.archived_at IS NULL
    WHERE o.archived_at IS NULL AND o.status IN ('invoiced', 'open', 'confirmed')
    GROUP BY o.customer_name ORDER BY total_cents DESC LIMIT 10`)).rows;

  return {
    as_of: new Date().toISOString(),
    kpis: {
      quotes_open: counts.quotes_open, quotes_total: counts.quotes_total,
      orders_open: orderCounts.orders_open, orders_total: orderCounts.orders_total,
      invoiced_this_month_cents: Number(orderCounts.invoiced_this_month_cents),
      ar_open_cents: Number(orderCounts.ar_open_cents),
    },
    by_month: byMonth.map((r) => ({ ...r, invoiced_cents: Number(r.invoiced_cents) })),
    top_customers: topCustomers.map((r) => ({ ...r, total_cents: Number(r.total_cents) })),
  };
}
