/**
 * Company brands (CC-2 L.41): one row per brand for a contact company — how many price-list lines they carry as a vendor,
 * how many units TIO sold to them as a ScentsX customer (via their customer link), and open trades involving them.
 * Brand cell links to /perfume?tab=traders&brands=<brand> on the frontend. Read only.
 */
import type pg from "pg";

type Q = Pick<pg.PoolClient, "query">;
export type CompanyBrandRow = {
  brand: string;
  vendor_lines: number;
  customer_units: number;
  customer_last_bought: string | null;
  open_trades: number;
};

export async function companyBrands(c: Q, companyId: string): Promise<{ brands: CompanyBrandRow[] }> {
  const rows = (await c.query<{ brand: string; vendor_lines: number; customer_units: string; last_bought: string | null; open_trades: number }>(
    `WITH vendor_brands AS (
       -- Brands this company carries on their current vendor price list.
       SELECT upper(btrim(i.brand)) AS brand, count(*)::int AS lines
         FROM perfume.price_list_rows r
         JOIN perfume.price_lists l ON l.id = r.list_id AND l.voided_at IS NULL AND l.is_current
         JOIN perfume.vendors v ON v.id = l.vendor_id AND v.company_id = $1::uuid
         JOIN perfume.items i ON i.id = r.item_id AND btrim(i.brand) <> ''
        GROUP BY 1
     ),
     customer_brands AS (
       -- Brands TIO has sold to this company (via their ScentsX customer link → invoice lines → items).
       SELECT upper(btrim(it.brand)) AS brand,
              sum(coalesce(x.qty, il.quantity))::bigint AS units,
              max(inv.issue_date)::text AS last_bought
         FROM scentsx.customer_links cl
         JOIN accounting.invoices inv ON inv.customer_id = cl.customer_id
              AND inv.operating_company_id = scentsx.company_id()
              AND inv.status IN ('sent','partial','paid','factored')
              AND inv.voided_at IS NULL AND coalesce(inv.is_sample_data, false) = false
         JOIN accounting.invoice_lines il ON il.invoice_id = inv.id AND il.soft_deleted_at IS NULL
         JOIN scentsx.sales_order_invoice_lines x ON x.invoice_line_id = il.id
         JOIN perfume.sales_order_lines sol ON sol.id = x.so_line_id
         JOIN perfume.items it ON it.id = sol.item_id AND btrim(it.brand) <> ''
        WHERE cl.contact_company_id = $1::uuid AND cl.voided_at IS NULL
        GROUP BY 1
     ),
     trade_brands AS (
       -- Brands in open trades where this company is the source vendor or a buyer.
       SELECT upper(btrim(t.brand)) AS brand, count(*)::int AS n
         FROM perfume.trades t
        WHERE t.archived_at IS NULL AND t.stage NOT IN ('closed', 'lost')
          AND btrim(t.brand) <> ''
          AND (t.from_company_id = $1::uuid OR EXISTS (
               SELECT 1 FROM perfume.trade_buyers tb WHERE tb.trade_id = t.id AND tb.company_id = $1::uuid AND tb.archived_at IS NULL))
        GROUP BY 1
     ),
     all_brands AS (
       SELECT brand FROM vendor_brands
       UNION SELECT brand FROM customer_brands
       UNION SELECT brand FROM trade_brands
     )
     SELECT ab.brand,
            coalesce(vb.lines, 0) AS vendor_lines,
            coalesce(cb.units, 0)::text AS customer_units,
            cb.last_bought,
            coalesce(tb.n, 0) AS open_trades
       FROM all_brands ab
       LEFT JOIN vendor_brands vb ON vb.brand = ab.brand
       LEFT JOIN customer_brands cb ON cb.brand = ab.brand
       LEFT JOIN trade_brands tb ON tb.brand = ab.brand
      ORDER BY vb.lines DESC NULLS LAST, ab.brand`, [companyId])).rows;
  return {
    brands: rows.map((r) => ({
      brand: r.brand,
      vendor_lines: r.vendor_lines,
      customer_units: Number(r.customer_units),
      customer_last_bought: r.last_bought,
      open_trades: r.open_trades,
    })),
  };
}
