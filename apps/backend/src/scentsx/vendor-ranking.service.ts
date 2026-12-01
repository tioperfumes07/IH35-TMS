/**
 * SCENTSX vendor ranking (lives in scentsx/: it reads ScentsX's books — perfume/ reads perfume.* only, verify-perfume-desk-isolation) — ROUND L.31 M27 (owner 2026-11-27 19:38 CT "VENDORS … ALL FULLY COMPLETELY DONE"). The vendor side of the
 * customer ranking: every buying vendor (perfume.vendors kind 'buy') ranked by what TIO actually bought from it — ScentsX LLC's own
 * bills from the vendor (the books, through scentsx.vendor_links; same on-books rule as the A/P aging: drafts, voids, revoked and
 * sample bills excluded), then the purchase orders placed (non-cancelled lines, qty × unit cost) and received (qty received × cost).
 * ABC tier on billed (the customer ranking's abcTiers: A = first 80 % of spend, B = next 15 %, C = the rest). Also how wide the
 * vendor's latest price lists are. READ ONLY — no money is written here.
 */
import type pg from "pg";
import { abcTiers, type Tier } from "../perfume/customer-ranking.service.js";
import { ON_BOOKS, VENDOR_OF } from "./payables.service.js";
import { scopeToScentsx } from "./links.service.js";

type Q = Pick<pg.PoolClient, "query">;

export type VendorRankRow = { vendor_id: string; vendor: string; company_id: string | null; billed_cents: number; billed12_cents: number; bills: number;
  ordered_cents: number; received_cents: number; units_ordered: number; units_received: number; pos: number; last_po_date: string | null; last_bill_date: string | null; price_rows: number;
  brands_carried: number; cheapest_at_count: number; last_list_date: string | null;
  tier: Tier | null; rank: number | null; share: number };

export async function vendorRanking(c: Q) {
  // The bills are ScentsX's books: scope RLS to ScentsX for this transaction (the A/P aging does the same).
  const co = await scopeToScentsx(c);
  const today = (await c.query<{ d: string }>(`SELECT (now() AT TIME ZONE 'America/Chicago')::date::text AS d`)).rows[0]!.d;
  const rows = (await c.query<{ vendor_id: string; vendor: string; company_id: string | null; billed: string; billed12: string; bills: number;
    ordered: string; received: string; units_ordered: number; units_received: number; pos: number; last_po_date: string | null; last_bill_date: string | null; price_rows: number;
    brands_carried: number; cheapest_at_count: number; last_list_date: string | null }>(
    // L.71.7: pre-aggregate per vendor to eliminate correlated subqueries (each ran once per vendor per bill/list row scan)
    `WITH bl AS (
       SELECT l.perfume_vendor_id, b.amount_cents, b.bill_date
         FROM accounting.bills b JOIN scentsx.vendor_links l ON l.vendor_id = ${VENDOR_OF("b")} AND l.voided_at IS NULL
        WHERE ${ON_BOOKS("b")}),
     vbl AS (
       SELECT perfume_vendor_id,
              coalesce(sum(amount_cents), 0)                                                     AS billed,
              coalesce(sum(amount_cents) FILTER (WHERE bill_date > ($2::date - interval '12 months')::date), 0) AS billed12,
              count(*)::int                                                                       AS bills,
              max(bill_date)::text                                                                AS last_bill_date
         FROM bl GROUP BY perfume_vendor_id),
     po AS (
       SELECT p.vendor_id, count(DISTINCT p.id)::int AS pos, max(p.order_date) AS last_po_date,
              coalesce(sum(pl.qty::bigint * coalesce(pl.unit_cost_cents, 0)), 0) AS ordered,
              coalesce(sum(pl.qty_received::bigint * coalesce(pl.unit_cost_cents, 0)), 0) AS received,
              coalesce(sum(pl.qty), 0)::int AS units_ordered,
              coalesce(sum(pl.qty_received), 0)::int AS units_received
         FROM perfume.purchase_orders p LEFT JOIN perfume.purchase_order_lines pl ON pl.po_id = p.id AND pl.archived_at IS NULL
        WHERE p.archived_at IS NULL AND p.status <> 'cancelled' GROUP BY p.vendor_id),
     pr AS (
       SELECT DISTINCT ON (l.vendor_id) l.vendor_id, l.rows_saved FROM perfume.price_lists l WHERE l.voided_at IS NULL
        ORDER BY l.vendor_id, l.is_current DESC, l.list_date DESC NULLS LAST, l.imported_at DESC),
     -- Owner-visible numbers must not change (P1 2026-11-30 15:03 CT): #30345 counted DISTINCT items against buy-side vendors only and
     -- read the last list date from current lists only (cheapest_at 1,903 → 1,944 on one vendor). Restored exactly: a price-list row
     -- counts when no OTHER vendor's current list has that item cheaper (rows with no item always count); last list date over every
     -- non-voided list. Set-based: each item's cheapest vendor and the runner-up price, so "other vendors' min" is one lookup.
     -- Prod 15:03 CT: 42 vendors, 0 differences against the per-row original, 2.2 s → 0.18 s.
     vmin AS (
       SELECT r.item_id, l.vendor_id, min(r.price_cents) AS p
         FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
        WHERE l.is_current AND l.voided_at IS NULL AND r.price_cents > 0 AND r.item_id IS NOT NULL GROUP BY 1, 2),
     vrank AS (SELECT item_id, vendor_id, p, row_number() OVER (PARTITION BY item_id ORDER BY p, vendor_id) AS rn FROM vmin),
     top2 AS (
       SELECT item_id, max(vendor_id::text) FILTER (WHERE rn = 1) AS v1, min(p) FILTER (WHERE rn = 1) AS p1, min(p) FILTER (WHERE rn = 2) AS p2
         FROM vrank WHERE rn <= 2 GROUP BY item_id),
     vpr AS (
       SELECT l3.vendor_id,
              count(DISTINCT CASE WHEN r2.brand IS NOT NULL AND r2.brand <> '' THEN r2.brand END)::int AS brands_carried
         FROM perfume.price_list_rows r2 JOIN perfume.price_lists l3 ON l3.id = r2.list_id
        WHERE l3.is_current AND l3.voided_at IS NULL GROUP BY l3.vendor_id),
     vcheap AS (
       SELECT l3.vendor_id, count(*)::int AS cheapest_at_count
         FROM perfume.price_list_rows r2 JOIN perfume.price_lists l3 ON l3.id = r2.list_id
              LEFT JOIN top2 t ON t.item_id = r2.item_id
        WHERE l3.is_current AND l3.voided_at IS NULL AND r2.price_cents > 0
          AND (r2.item_id IS NULL OR (CASE WHEN t.v1 = l3.vendor_id::text THEN t.p2 ELSE t.p1 END) IS NULL
               OR r2.price_cents <= (CASE WHEN t.v1 = l3.vendor_id::text THEN t.p2 ELSE t.p1 END))
        GROUP BY l3.vendor_id),
     lastl AS (SELECT vendor_id, max(list_date)::text AS last_list_date FROM perfume.price_lists WHERE voided_at IS NULL GROUP BY vendor_id)
     SELECT v.id::text AS vendor_id, v.name AS vendor, v.company_id::text,
            coalesce(vbl.billed, 0)::text AS billed,
            coalesce(vbl.billed12, 0)::text AS billed12,
            coalesce(vbl.bills, 0) AS bills,
            vbl.last_bill_date,
            coalesce(po.ordered, 0)::text AS ordered, coalesce(po.received, 0)::text AS received,
            coalesce(po.units_ordered, 0) AS units_ordered, coalesce(po.units_received, 0) AS units_received,
            coalesce(po.pos, 0) AS pos, po.last_po_date::text,
            coalesce(pr.rows_saved, 0)::int AS price_rows,
            coalesce(vpr.brands_carried, 0) AS brands_carried,
            coalesce(vcheap.cheapest_at_count, 0) AS cheapest_at_count,
            lastl.last_list_date
       FROM perfume.vendors v
            LEFT JOIN vbl    ON vbl.perfume_vendor_id = v.id
            LEFT JOIN po     ON po.vendor_id          = v.id
            LEFT JOIN pr     ON pr.vendor_id          = v.id
            LEFT JOIN vpr    ON vpr.vendor_id         = v.id
            LEFT JOIN vcheap ON vcheap.vendor_id      = v.id
            LEFT JOIN lastl  ON lastl.vendor_id       = v.id
      WHERE v.archived_at IS NULL AND v.kind = 'buy'`, [co, today])).rows;
  rows.sort((a, b) => Number(b.billed) - Number(a.billed) || Number(b.ordered) - Number(a.ordered) || b.price_rows - a.price_rows || a.vendor.localeCompare(b.vendor));
  const bought = rows.filter((r) => Number(r.billed) > 0);
  const tiers = abcTiers(bought.map((r) => Number(r.billed)));
  const total = bought.reduce((s, r) => s + Number(r.billed), 0);
  const out: VendorRankRow[] = rows.map((r) => {
    const i = bought.indexOf(r);
    return { vendor_id: r.vendor_id, vendor: r.vendor, company_id: r.company_id, billed_cents: Number(r.billed), billed12_cents: Number(r.billed12), bills: r.bills,
      ordered_cents: Number(r.ordered), received_cents: Number(r.received), units_ordered: r.units_ordered ?? 0, units_received: r.units_received ?? 0,
      pos: r.pos, last_po_date: r.last_po_date, last_bill_date: r.last_bill_date, price_rows: r.price_rows,
      brands_carried: r.brands_carried ?? 0, cheapest_at_count: r.cheapest_at_count ?? 0, last_list_date: r.last_list_date ?? null,
      tier: i >= 0 ? tiers[i]! : null, rank: i >= 0 ? i + 1 : null, share: i >= 0 && total > 0 ? Number(r.billed) / total : 0 };
  });
  const count = (t: Tier) => out.filter((r) => r.tier === t).length;
  return { total_billed_cents: total, vendors: out.length, bought_from: bought.length, tiers: { A: count("A"), B: count("B"), C: count("C") },
    ordered_cents: out.reduce((s, r) => s + r.ordered_cents, 0), rows: out };
}
