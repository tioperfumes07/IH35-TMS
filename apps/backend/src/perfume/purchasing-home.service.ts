/**
 * PERFUME — Purchasing home (owner 2026-11-28 21:37 CT "every single module must follow the transp app format,
 * a home page for each module with kpis, relevant data, graphics"). Live counts from perfume.purchase_orders +
 * purchase_order_lines + purchase_order_receipts. Nothing stored, nothing typed.
 */
import type pg from "pg";

type Q = Pick<pg.PoolClient, "query">;

export async function purchasingHome(c: Q) {
  const counts = (await c.query<{
    total: number; open: number; received: number; cancelled: number;
    to_receive_lines: number; pending_value_cents: string;
  }>(`
    SELECT
      count(*)::int AS total,
      count(*) FILTER (WHERE status = 'open')::int AS open,
      count(*) FILTER (WHERE status = 'received')::int AS received,
      count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
      (SELECT count(*)::int FROM perfume.purchase_order_lines l
        JOIN perfume.purchase_orders p2 ON p2.id = l.po_id
        WHERE p2.status = 'open' AND l.archived_at IS NULL AND l.qty_received < l.qty) AS to_receive_lines,
      (SELECT coalesce(sum(l.qty * l.unit_cost_cents), 0)::bigint FROM perfume.purchase_order_lines l
        JOIN perfume.purchase_orders p2 ON p2.id = l.po_id
        WHERE p2.status = 'open' AND l.archived_at IS NULL) AS pending_value_cents
    FROM perfume.purchase_orders WHERE archived_at IS NULL`)).rows[0]!;

  // purchase_orders.vendor_id REFERENCES perfume.vendors (the supplier) — never contact_companies (that join matched no PO, so
  // "Top vendors" was always empty and every recent PO showed no vendor). The vendor id travels so each row opens its supplier.
  const byVendor = (await c.query<{ vendor_id: string; vendor_name: string; open: number; total_cents: string }>(`
    SELECT v.id::text AS vendor_id, v.name AS vendor_name,
           count(*) FILTER (WHERE p.status = 'open')::int AS open,
           coalesce(sum(CASE WHEN p.status = 'open' THEN
             (SELECT coalesce(sum(l.qty * l.unit_cost_cents), 0) FROM perfume.purchase_order_lines l WHERE l.po_id = p.id AND l.archived_at IS NULL)
           ELSE 0 END), 0)::bigint AS total_cents
    FROM perfume.purchase_orders p
    JOIN perfume.vendors v ON v.id = p.vendor_id
    WHERE p.archived_at IS NULL
    GROUP BY v.id, v.name ORDER BY open DESC, total_cents DESC LIMIT 10`)).rows;

  const byMonth = (await c.query<{ month: string; pos: number; value_cents: string }>(`
    WITH m AS (SELECT generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') AS mo)
    SELECT to_char(m.mo, 'YYYY-MM') AS month,
           (SELECT count(*)::int FROM perfume.purchase_orders p WHERE p.archived_at IS NULL AND date_trunc('month', p.order_date::timestamp) = m.mo) AS pos,
           (SELECT coalesce(sum(l.qty * l.unit_cost_cents), 0)::bigint FROM perfume.purchase_order_lines l
              JOIN perfume.purchase_orders p ON p.id = l.po_id
              WHERE p.archived_at IS NULL AND l.archived_at IS NULL AND date_trunc('month', p.order_date::timestamp) = m.mo) AS value_cents
    FROM m ORDER BY m.mo`)).rows;

  const recentPos = (await c.query<{ id: string; number: string; vendor_id: string; vendor_name: string; order_date: string; status: string; total_cents: string }>(`
    SELECT p.id, p.number,
           p.vendor_id::text AS vendor_id, (SELECT v.name FROM perfume.vendors v WHERE v.id = p.vendor_id) AS vendor_name,
           p.order_date::text, p.status,
           (SELECT coalesce(sum(l.qty * l.unit_cost_cents), 0)::bigint FROM perfume.purchase_order_lines l WHERE l.po_id = p.id AND l.archived_at IS NULL) AS total_cents
    FROM perfume.purchase_orders p WHERE p.archived_at IS NULL
    ORDER BY p.created_at DESC LIMIT 20`)).rows;

  return {
    as_of: new Date().toISOString(),
    kpis: {
      total: counts.total, open: counts.open, received: counts.received, cancelled: counts.cancelled,
      to_receive_lines: counts.to_receive_lines, pending_value_cents: Number(counts.pending_value_cents),
    },
    by_vendor: byVendor.map((r) => ({ ...r, total_cents: Number(r.total_cents) })),
    by_month: byMonth.map((r) => ({ ...r, value_cents: Number(r.value_cents) })),
    recent_pos: recentPos.map((r) => ({ ...r, total_cents: Number(r.total_cents) })),
  };
}
