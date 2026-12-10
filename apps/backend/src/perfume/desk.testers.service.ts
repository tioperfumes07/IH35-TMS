/**
 * PERFUME — Tester engine (L.73.2, owner 12-09-2026).
 *
 * Per-tester recommended price using the three-step rule:
 *   1. Sold at HK → use the last sold price (HK sales lines, warehouse 008)
 *   2. Lowest vendor list price → use that
 *   3. Regular item's offer price × tester_pct → tester_pct_override ?? price_levels default (70)
 * Competitor check: if Esperanza / Sonia / Broadway / Omni is at or below the computed price,
 *   go at least 10 % under their price (owner 12-09).
 * Per-item override: tester_pct_override on perfume.items (migration 202617690700).
 */
import type { PoolClient } from "pg";
import { z } from "zod";

/** Pricing rule that produced the recommended price. */
export type TesterRule = "sold" | "vendor" | "tester_pct" | "competitor_under" | "none";

export const setTesterPctSchema = z.object({ pct: z.number().min(1).max(100).nullable() });

export type TesterRow = {
  item_id: string;
  display_name: string;
  brand: string;
  name: string;
  size_ml: number | null;
  conc: string;
  gender: string;
  flags: string[];
  upcs: string[];
  hk_codes: string[];

  regular_item_id: string | null;
  regular_name: string | null;

  /** HK warehouse 008 on-hand */
  qty_008: number | null;
  /** HK avg cost cents from snapshot */
  hk_cost_cents: number | null;
  /** last received date from snapshot (populated once CC-1 L.73.1 adds the column) */
  last_received_date: string | null;
  /** aging days = snapshot as_of − last_received_date */
  aging_days: number | null;

  /** Last sold price at HK 008 */
  sold_cents: number | null;
  sold_qty: number | null;
  sold_date: string | null;

  /** Lowest current vendor (buy/purchase) list price */
  vendor_min_cents: number | null;
  vendor_min_name: string | null;

  /** Regular item's offer-list price (for tester_pct calculation) */
  regular_offer_cents: number | null;
  /** tester_pct_override on the item, else null (falls back to level default 70) */
  tester_pct_override: number | null;
  /** Effective tester % used */
  tester_pct_used: number;
  /** Regular price × tester_pct_used = the tester_pct rule result */
  tester_pct_result_cents: number | null;

  /** Competitor prices: keyed by vendor name */
  comp: Record<string, number | null>;

  /** Recommended price and rule */
  recommended_cents: number | null;
  rule: TesterRule;
  /** True if sold or vendor price is above tester_pct% of regular */
  over_pct: boolean;
};

const DEFAULT_TESTER_PCT = 70;
const COMP_UNDER_PCT = 0.9; // go at least 10% under a competitor

export async function listTesters(c: PoolClient): Promise<{ rows: TesterRow[]; snapshot_as_of: string | null; total_testers: number; linked: number; unlinked: number }> {
  // Current snapshot
  const snap = (await c.query<{ id: string; as_of: string }>(
    `SELECT id::text, as_of::text FROM perfume.inventory_snapshots WHERE is_current AND voided_at IS NULL LIMIT 1`)).rows[0] ?? null;

  // All tester items
  const items = (await c.query<{
    id: string; brand: string; name: string; size_ml: number | null; conc: string; gender: string;
    flags: string[]; display_name: string; regular_item_id: string | null; regular_name: string | null;
    tester_pct_override: number | null;
  }>(
    `SELECT i.id::text, i.brand, i.name, i.size_ml::float8 AS size_ml, i.conc, i.gender, i.flags, i.display_name,
            i.regular_item_id::text, ri.display_name AS regular_name, i.tester_pct_override::float8 AS tester_pct_override
       FROM perfume.items i
       LEFT JOIN perfume.items ri ON ri.id = i.regular_item_id AND ri.merged_into_id IS NULL
      WHERE i.merged_into_id IS NULL AND 'TESTER' = ANY(coalesce(i.flags, '{}'))
      ORDER BY i.brand, i.display_name`)).rows;

  if (!items.length) return { rows: [], snapshot_as_of: snap?.as_of ?? null, total_testers: 0, linked: 0, unlinked: 0 };

  const ids = items.map((r) => r.id);

  // UPCs
  const upcQ = (await c.query<{ item_id: string; upcs: string[] }>(
    `SELECT item_id::text, array_agg(upc ORDER BY upc) AS upcs FROM perfume.item_upcs WHERE item_id = ANY($1::uuid[]) GROUP BY item_id`, [ids])).rows;
  const upcMap = new Map(upcQ.map((r) => [r.item_id, r.upcs]));

  // HK codes (vendor kind = inventory)
  const hkQ = (await c.query<{ item_id: string; codes: string[] }>(
    `SELECT a.item_id::text, array_agg(DISTINCT a.sku) AS codes
       FROM perfume.item_aliases a JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
      WHERE a.item_id = ANY($1::uuid[]) AND a.sku IS NOT NULL GROUP BY a.item_id`, [ids])).rows;
  const hkMap = new Map(hkQ.map((r) => [r.item_id, r.codes]));

  // HK 008 snapshot data (qty, avg_cost, last_received if the column exists)
  let snapMap = new Map<string, { qty_008: number | null; hk_cost_cents: number | null; last_received_date: string | null; aging_days: number | null }>();
  if (snap) {
    // last_received_date is added by L.73.1 (CC-1); use it if present, else null.
    const cols = (await c.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'perfume' AND table_name = 'inventory_snapshot_lines' AND column_name = 'last_received_date'`)).rows;
    const lrCol = cols.length ? `, l.last_received_date::text, (s.as_of - l.last_received_date)::int AS aging_days` : `, NULL::text AS last_received_date, NULL::int AS aging_days`;
    const sdQ = (await c.query<{ item_id: string; qty_008: number | null; hk_cost_cents: number | null; last_received_date: string | null; aging_days: number | null }>(
      `SELECT a.item_id::text,
              sum(l.qty)::int AS qty_008,
              round(sum(l.avg_cost_cents * l.qty) / NULLIF(sum(l.qty), 0))::int AS hk_cost_cents
              ${lrCol}
         FROM perfume.item_aliases a
         JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
         JOIN perfume.inventory_snapshot_lines l ON l.item_number = a.sku AND l.site = '008' AND l.snapshot_id = $1::uuid
         JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id
        WHERE a.item_id = ANY($2::uuid[]) AND a.sku IS NOT NULL
        GROUP BY a.item_id${lrCol.includes('last_received_date') ? ', l.last_received_date, s.as_of' : ''}`, [snap.id, ids])).rows;
    snapMap = new Map(sdQ.map((r) => [r.item_id, { qty_008: r.qty_008, hk_cost_cents: r.hk_cost_cents, last_received_date: r.last_received_date, aging_days: r.aging_days }]));
  }

  // HK 008 sales (from current snapshot)
  let salesMap = new Map<string, { sold_cents: number | null; sold_qty: number | null; sold_date: string | null }>();
  if (snap) {
    const slQ = (await c.query<{ item_id: string; sold_cents: number | null; sold_qty: number | null; sold_date: string | null }>(
      `SELECT a.item_id::text,
              round(sp.sales_cents::float8 / NULLIF(sp.qty_sold, 0))::int AS sold_cents,
              sp.qty_sold::int AS sold_qty,
              sp.period_to::text AS sold_date
         FROM perfume.item_aliases a
         JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
         JOIN perfume.item_sales_periods sp ON sp.item_number = a.sku AND sp.site = '008' AND sp.snapshot_id = $1::uuid
        WHERE a.item_id = ANY($2::uuid[]) AND a.sku IS NOT NULL AND sp.qty_sold > 0 AND sp.sales_cents > 0
        ORDER BY a.item_id, sp.period_to DESC`, [snap.id, ids])).rows;
    // keep first row per item (latest period)
    const seen = new Set<string>();
    for (const r of slQ) {
      if (!seen.has(r.item_id)) { salesMap.set(r.item_id, r); seen.add(r.item_id); }
    }
  }

  // Vendor (purchase) min price per item
  const vendorQ = (await c.query<{ item_id: string; price_cents: number; vendor_name: string }>(
    `SELECT DISTINCT ON (r.item_id) r.item_id::text, r.price_cents::int, v.name AS vendor_name
       FROM perfume.price_list_rows r
       JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
       JOIN perfume.vendors v ON v.id = l.vendor_id AND ('purchase' = ANY(v.roles) OR v.kind IN ('buy', 'both'))
      WHERE r.item_id = ANY($1::uuid[]) AND r.price_cents > 0
      ORDER BY r.item_id, r.price_cents ASC`, [ids])).rows;
  const vendorMap = new Map(vendorQ.map((r) => [r.item_id, { price_cents: r.price_cents, name: r.vendor_name }]));

  // Regular item IDs (for offer price lookup)
  const regIds = [...new Set(items.map((r) => r.regular_item_id).filter(Boolean) as string[])];

  // Regular item offer price
  const regOfferMap = new Map<string, number>();
  if (regIds.length) {
    const roQ = (await c.query<{ item_id: string; price_cents: number }>(
      `SELECT DISTINCT ON (r.item_id) r.item_id::text, r.price_cents::int
         FROM perfume.price_list_rows r
         JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
         JOIN perfume.vendors v ON v.id = l.vendor_id AND v.kind = 'offer'
        WHERE r.item_id = ANY($1::uuid[]) AND r.price_cents > 0
        ORDER BY r.item_id, r.price_cents ASC`, [regIds])).rows;
    for (const r of roQ) regOfferMap.set(r.item_id, r.price_cents);
  }

  // Competitor prices (kind = 'sell', roles ∋ 'wholesale') per tester AND regular item
  const allLookupIds = [...new Set([...ids, ...regIds])];
  const compVendors = (await c.query<{ id: string; name: string }>(
    `SELECT DISTINCT v.id::text, v.name FROM perfume.vendors v
      WHERE v.kind = 'sell' AND 'wholesale' = ANY(v.roles) AND v.archived_at IS NULL
      ORDER BY v.name`)).rows;
  const compVendorIds = compVendors.map((v) => v.id);
  const compVendorNameById = new Map(compVendors.map((v) => [v.id, v.name]));

  // comp prices: keyed item_id → vendor_id → price
  const compPriceMap = new Map<string, Map<string, number>>();
  if (compVendorIds.length && allLookupIds.length) {
    const cpQ = (await c.query<{ item_id: string; vendor_id: string; price_cents: number }>(
      `SELECT DISTINCT ON (r.item_id, l.vendor_id) r.item_id::text, l.vendor_id::text, r.price_cents::int
         FROM perfume.price_list_rows r
         JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
        WHERE r.item_id = ANY($1::uuid[]) AND l.vendor_id = ANY($2::uuid[]) AND r.price_cents > 0
        ORDER BY r.item_id, l.vendor_id, r.price_cents ASC`, [allLookupIds, compVendorIds])).rows;
    for (const r of cpQ) {
      if (!compPriceMap.has(r.item_id)) compPriceMap.set(r.item_id, new Map());
      compPriceMap.get(r.item_id)!.set(r.vendor_id, r.price_cents);
    }
  }

  // Build output rows
  const rows: TesterRow[] = items.map((it) => {
    const snap_ = snapMap.get(it.id) ?? null;
    const sales_ = salesMap.get(it.id) ?? null;
    const vendor_ = vendorMap.get(it.id) ?? null;
    const regOffer = it.regular_item_id ? (regOfferMap.get(it.regular_item_id) ?? null) : null;
    const pctOverride = it.tester_pct_override;
    const pctUsed = pctOverride ?? DEFAULT_TESTER_PCT;
    const testerPctResult = regOffer != null ? Math.round((regOffer * pctUsed) / 100) : null;

    // Competitor prices: check tester first, then fall back to regular item
    const comp: Record<string, number | null> = {};
    for (const v of compVendors) {
      const price = compPriceMap.get(it.id)?.get(v.id) ?? (it.regular_item_id ? compPriceMap.get(it.regular_item_id!)?.get(v.id) : undefined) ?? null;
      comp[v.name] = price ?? null;
    }

    // Three-step pricing rule
    let recommended: number | null = null;
    let rule: TesterRule = "none";
    if (sales_?.sold_cents && sales_.sold_cents > 0) { recommended = sales_.sold_cents; rule = "sold"; }
    else if (vendor_?.price_cents && vendor_.price_cents > 0) { recommended = vendor_.price_cents; rule = "vendor"; }
    else if (testerPctResult != null && testerPctResult > 0) { recommended = testerPctResult; rule = "tester_pct"; }

    // Competitor check: if any competitor is at or below recommended, go 10% under
    if (recommended != null) {
      const compMin = Object.values(comp).filter((p): p is number => p != null && p > 0).reduce((m, p) => Math.min(m, p), Infinity);
      if (isFinite(compMin) && compMin <= recommended) {
        const under = Math.floor(compMin * COMP_UNDER_PCT);
        if (under < recommended) { recommended = under; rule = "competitor_under"; }
      }
    }

    // Over-pct flag
    const over_pct = testerPctResult != null && recommended != null && recommended > testerPctResult;

    return {
      item_id: it.id, display_name: it.display_name, brand: it.brand, name: it.name,
      size_ml: it.size_ml, conc: it.conc, gender: it.gender, flags: it.flags,
      upcs: upcMap.get(it.id) ?? [], hk_codes: hkMap.get(it.id) ?? [],
      regular_item_id: it.regular_item_id, regular_name: it.regular_name,
      qty_008: snap_?.qty_008 ?? null, hk_cost_cents: snap_?.hk_cost_cents ?? null,
      last_received_date: snap_?.last_received_date ?? null, aging_days: snap_?.aging_days ?? null,
      sold_cents: sales_?.sold_cents ?? null, sold_qty: sales_?.sold_qty ?? null, sold_date: sales_?.sold_date ?? null,
      vendor_min_cents: vendor_?.price_cents ?? null, vendor_min_name: vendor_?.name ?? null,
      regular_offer_cents: regOffer, tester_pct_override: pctOverride ?? null, tester_pct_used: pctUsed,
      tester_pct_result_cents: testerPctResult, comp,
      recommended_cents: recommended, rule, over_pct,
    };
  });

  const linked = rows.filter((r) => r.regular_item_id != null).length;
  return { rows, snapshot_as_of: snap?.as_of ?? null, total_testers: rows.length, linked, unlinked: rows.length - linked };
}

/** Set or clear the per-item tester_pct override; writes an item_events history row. */
export async function setTesterPctOverride(c: PoolClient, uid: string, itemId: string, pct: number | null): Promise<void> {
  const before = (await c.query<{ tester_pct_override: number | null }>(
    `SELECT tester_pct_override::float8 FROM perfume.items WHERE id = $1 AND merged_into_id IS NULL`, [itemId])).rows[0];
  if (!before) throw Object.assign(new Error("Item not found"), { statusCode: 404 });
  await c.query(`UPDATE perfume.items SET tester_pct_override = $2, updated_at = now() WHERE id = $1`, [itemId, pct]);
  await c.query(
    `INSERT INTO perfume.item_events (item_id, kind, detail, created_by)
     VALUES ($1, 'tester_pct_override', $2::jsonb, $3)`,
    [itemId, JSON.stringify({ from: before.tester_pct_override, to: pct }), uid]);
}
