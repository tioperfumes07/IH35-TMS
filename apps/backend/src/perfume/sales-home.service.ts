/**
 * PERFUME — Sales home (owner 2026-11-28 21:37 CT "every single module must follow the transp app format,
 * a home page for each module with kpis, relevant data, graphics"). Live counts from perfume.quotes +
 * perfume.sales_orders. Nothing stored, nothing typed.
 */
import type pg from "pg";

type Q = Pick<pg.PoolClient, "query">;

export async function salesHome(c: Q) {
  // Real schema (measured): quotes.status draft|sent|accepted|rejected|expired (open = draft or sent); sales_orders.status
  // open|shipped|cancelled; lines in sales_order_lines.order_id. Money here is ORDER value (qty × unit price), not invoices — invoices and
  // A/R live in ScentsX's books (Books home / Receivables).
  const k = (await c.query<{ quotes_open: number; quotes_total: number; orders_open: number; orders_total: number; shipped_this_month_cents: string; open_orders_cents: string; pos_today: number }>(`
    SELECT (SELECT count(*)::int FROM perfume.quotes q WHERE q.archived_at IS NULL AND q.status IN ('draft', 'sent')) AS quotes_open,
           (SELECT count(*)::int FROM perfume.quotes q WHERE q.archived_at IS NULL) AS quotes_total,
           (SELECT count(*)::int FROM perfume.sales_orders o WHERE o.archived_at IS NULL AND o.status = 'open') AS orders_open,
           (SELECT count(*)::int FROM perfume.sales_orders o WHERE o.archived_at IS NULL AND o.status <> 'cancelled') AS orders_total,
           (SELECT coalesce(sum(l.qty_shipped * l.unit_price_cents), 0)::bigint FROM perfume.sales_order_lines l JOIN perfume.sales_orders o ON o.id = l.order_id
             WHERE o.archived_at IS NULL AND l.archived_at IS NULL AND o.status <> 'cancelled' AND date_trunc('month', o.order_date) = date_trunc('month', current_date)) AS shipped_this_month_cents,
           (SELECT coalesce(sum(greatest(l.qty - l.qty_shipped, 0) * l.unit_price_cents), 0)::bigint FROM perfume.sales_order_lines l JOIN perfume.sales_orders o ON o.id = l.order_id
             WHERE o.archived_at IS NULL AND l.archived_at IS NULL AND o.status = 'open') AS open_orders_cents,
           (SELECT count(*)::int FROM accounting.invoices i
              JOIN scentsx.customer_links l ON l.customer_id = i.customer_id AND l.voided_at IS NULL
              JOIN perfume.contact_companies cc ON cc.id = l.contact_company_id
             WHERE i.status NOT IN ('proforma','void') AND cc.source = 'walk_in_store' AND cc.archived_at IS NULL
               AND (i.created_at AT TIME ZONE 'America/Chicago')::date = (now() AT TIME ZONE 'America/Chicago')::date) AS pos_today`)).rows[0]!;
  const byMonth = (await c.query<{ month: string; quotes: number; orders: number; ordered_cents: string }>(`
    WITH m AS (SELECT generate_series(date_trunc('month', current_date) - interval '11 months', date_trunc('month', current_date), interval '1 month') AS mo)
    SELECT to_char(m.mo, 'YYYY-MM') AS month,
           (SELECT count(*)::int FROM perfume.quotes q WHERE q.archived_at IS NULL AND date_trunc('month', q.quote_date) = m.mo) AS quotes,
           (SELECT count(*)::int FROM perfume.sales_orders o WHERE o.archived_at IS NULL AND o.status <> 'cancelled' AND date_trunc('month', o.order_date) = m.mo) AS orders,
           (SELECT coalesce(sum(l.qty * l.unit_price_cents), 0)::bigint FROM perfume.sales_order_lines l JOIN perfume.sales_orders o ON o.id = l.order_id
             WHERE o.archived_at IS NULL AND l.archived_at IS NULL AND o.status <> 'cancelled' AND date_trunc('month', o.order_date) = m.mo) AS ordered_cents
      FROM m ORDER BY m.mo`)).rows;
  // Grouped by the linked contact company (so the row opens that customer's card); a typed name with no contact groups by name.
  const top = (await c.query<{ company_id: string | null; customer_name: string; orders: number; total_cents: string }>(`
    SELECT max(o.company_id::text) AS company_id, coalesce(max(cc.name), max(o.customer_name), 'No name') AS customer_name,
           count(DISTINCT o.id)::int AS orders, coalesce(sum(l.qty * l.unit_price_cents), 0)::bigint AS total_cents
      FROM perfume.sales_orders o LEFT JOIN perfume.sales_order_lines l ON l.order_id = o.id AND l.archived_at IS NULL
      LEFT JOIN perfume.contact_companies cc ON cc.id = o.company_id
     WHERE o.archived_at IS NULL AND o.status <> 'cancelled'
     GROUP BY coalesce(o.company_id::text, 'name:' || lower(btrim(o.customer_name)))
     ORDER BY total_cents DESC LIMIT 10`)).rows;
  return {
    as_of: new Date().toISOString(),
    kpis: { quotes_open: k.quotes_open, quotes_total: k.quotes_total, orders_open: k.orders_open, orders_total: k.orders_total,
      shipped_this_month_cents: Number(k.shipped_this_month_cents), open_orders_cents: Number(k.open_orders_cents), pos_today: k.pos_today },
    by_month: byMonth.map((r) => ({ month: r.month, quotes: r.quotes, orders: r.orders, ordered_cents: Number(r.ordered_cents) })),
    top_customers: top.map((r) => ({ ...r, total_cents: Number(r.total_cents) })),
  };
}
