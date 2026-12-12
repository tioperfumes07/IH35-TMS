/**
 * PERFUME — Tester engine (L.101.2, owner 12-10-2026).
 *
 * Recommended price via suggestPrice() (market-price engine, one engine everywhere).
 * Sales data from perfume.hk_sales_lines when available (CC-2); falls back to
 * item_sales_periods when the table does not exist yet.
 * Per-item override: tester_pct_override on perfume.items (migration 202617690700).
 */
import type { PoolClient } from "pg";
import { z } from "zod";
import { suggestPrice, type MarketInputs } from "./market-price.js";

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

  qty_008: number | null;
  hk_cost_cents: number | null;
  last_received_date: string | null;
  aging_days: number | null;

  /** Last real sale ≥ $1; 1 ($0.01) when only no-charge lines; null when no history */
  sold_cents: number | null;
  sold_qty: number | null;
  sold_date: string | null;
  /** Cheapest real sale ≥ $1 (engine M3 / T1 source) */
  sales_low_cents: number | null;
  /** Last real sale ≥ $1 only — never $0.01 — passed to engine T1 */
  sales_last_cents: number | null;

  vendor_min_cents: number | null;
  vendor_min_name: string | null;

  regular_offer_cents: number | null;
  tester_pct_override: number | null;
  tester_pct_used: number;
  tester_pct_result_cents: number | null;

  comp: Record<string, number | null>;

  /** Engine output */
  recommended_cents: number | null;   // = suggested_cash_cents (alias for panel compat)
  rule: string;                        // MarketRule string e.g. "T1", "T4", "M6"
  suggested_credit_cents: number | null;
  suggested_reason: string;
  suggested_confidence: string;
  engine_flags: string[];
  over_pct: boolean;                   // true if LAREDO HIGHER flag present
};

const DEFAULT_TESTER_PCT = 70;
const LAREDO_FOR_ENGINE = ["Esperanza", "Sonia", "Broadway"];

export async function listTesters(c: PoolClient): Promise<{ rows: TesterRow[]; snapshot_as_of: string | null; total_testers: number; linked: number; unlinked: number }> {
  const snap = (await c.query<{ id: string; as_of: string }>(
    `SELECT id::text, as_of::text FROM perfume.inventory_snapshots WHERE is_current AND voided_at IS NULL LIMIT 1`)).rows[0] ?? null;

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

  const upcQ = (await c.query<{ item_id: string; upcs: string[] }>(
    `SELECT item_id::text, array_agg(upc ORDER BY upc) AS upcs FROM perfume.item_upcs WHERE item_id = ANY($1::uuid[]) GROUP BY item_id`, [ids])).rows;
  const upcMap = new Map(upcQ.map((r) => [r.item_id, r.upcs]));

  const hkQ = (await c.query<{ item_id: string; codes: string[] }>(
    `SELECT a.item_id::text, array_agg(DISTINCT a.sku) AS codes
       FROM perfume.item_aliases a JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
      WHERE a.item_id = ANY($1::uuid[]) AND a.sku IS NOT NULL GROUP BY a.item_id`, [ids])).rows;
  const hkMap = new Map(hkQ.map((r) => [r.item_id, r.codes]));

  // HK 008 snapshot: qty, avg_cost, last_received, price10
  let snapMap = new Map<string, { qty_008: number | null; hk_cost_cents: number | null; last_received_date: string | null; aging_days: number | null; price10_cents: number | null }>();
  if (snap) {
    const cols = (await c.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'perfume' AND table_name = 'inventory_snapshot_lines' AND column_name = 'last_received_date'`)).rows;
    const hasLR = cols.length > 0;
    // UNION: alias-sku path + item_id-direct path so items without inventory aliases are included.
    // aging_days is a snapshot_lines column (pre-computed by the HK import); use it directly.
    const lrInner = hasLR ? `, l.last_received_date, l.aging_days` : `, NULL::date AS last_received_date, NULL::int AS aging_days`;
    const lrOuter = hasLR
      ? `, max(src.last_received_date)::text AS last_received_date, max(src.aging_days)::int AS aging_days`
      : `, NULL::text AS last_received_date, NULL::int AS aging_days`;
    const sdQ = (await c.query<{ item_id: string; qty_008: number | null; hk_cost_cents: number | null; last_received_date: string | null; aging_days: number | null }>(
      `SELECT src.item_id::text,
              sum(src.qty)::int AS qty_008,
              round(sum(src.avg_cost_cents * src.qty) / NULLIF(sum(src.qty), 0))::int AS hk_cost_cents
              ${lrOuter}
         FROM (
           SELECT a.item_id, l.id AS lid, l.qty, l.avg_cost_cents${lrInner}
             FROM perfume.item_aliases a
             JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
             JOIN perfume.inventory_snapshot_lines l ON l.item_number = a.sku AND l.site = '008' AND l.snapshot_id = $1::uuid
            WHERE a.item_id = ANY($2::uuid[]) AND a.sku IS NOT NULL
           UNION
           SELECT l.item_id, l.id AS lid, l.qty, l.avg_cost_cents${lrInner}
             FROM perfume.inventory_snapshot_lines l
            WHERE l.snapshot_id = $1::uuid AND l.site = '008' AND l.item_id = ANY($2::uuid[])
         ) src
        GROUP BY src.item_id`, [snap.id, ids])).rows;
    // HK Price 10 = offer price for this tester's SKU.
    // UNION: (1) direct — price_list_rows.item_id = tester item_id;
    //         (2) via SKU — inventory alias sku → offer alias item_id (handles divergent item_ids
    //             where the offer alias's item_id differs from the inventory alias's item_id).
    const p10Q = (await c.query<{ item_id: string; price10_cents: number | null }>(
      `SELECT DISTINCT ON (item_id_key) item_id_key::text AS item_id, min_price::int AS price10_cents
         FROM (
           SELECT r.item_id AS item_id_key, r.price_cents AS min_price
             FROM perfume.price_list_rows r
             JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
             JOIN perfume.vendors v ON v.id = l.vendor_id AND v.kind = 'offer'
            WHERE r.item_id = ANY($1::uuid[]) AND r.price_cents > 0
           UNION
           SELECT a_inv.item_id AS item_id_key, r.price_cents AS min_price
             FROM perfume.item_aliases a_inv
             JOIN perfume.vendors v_inv ON v_inv.id = a_inv.vendor_id AND v_inv.kind = 'inventory'
             JOIN perfume.item_aliases a_off ON a_off.sku = a_inv.sku
             JOIN perfume.vendors v_off ON v_off.id = a_off.vendor_id AND v_off.kind = 'offer'
             JOIN perfume.price_list_rows r ON r.item_id = a_off.item_id AND r.price_cents > 0
             JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
            WHERE a_inv.item_id = ANY($1::uuid[]) AND a_inv.sku IS NOT NULL
         ) p10_combined
        ORDER BY item_id_key, min_price ASC`,
      [ids])).rows;
    const p10Map = new Map(p10Q.map((r) => [r.item_id, r.price10_cents]));
    snapMap = new Map(sdQ.map((r) => [r.item_id, {
      qty_008: r.qty_008, hk_cost_cents: r.hk_cost_cents,
      last_received_date: r.last_received_date, aging_days: r.aging_days,
      price10_cents: p10Map.get(r.item_id) ?? null,
    }]));
    // fill for items in p10Q but still not in sdQ (no snapshot row via either path)
    for (const r of p10Q) { if (!snapMap.has(r.item_id)) snapMap.set(r.item_id, { qty_008: null, hk_cost_cents: null, last_received_date: null, aging_days: null, price10_cents: r.price10_cents }); }
  }

  // Sales: hk_sales_lines (CC-2) when available, else item_sales_periods fallback
  type SalesRow = { sold_cents: number | null; sold_qty: number | null; sold_date: string | null; sales_low_cents: number | null; sales_last_cents: number | null };
  let salesMap = new Map<string, SalesRow>();

  const hklExists = (await c.query<{ ex: boolean }>(
    `SELECT to_regclass('perfume.hk_sales_lines') IS NOT NULL AS ex`)).rows[0]?.ex ?? false;
  if (!hklExists) void "hk_sales_lines_unavailable"; // CLS: intentional fallback to item_sales_periods until migration 202617720600 applies

  if (hklExists) {
    // Aggregate: cheapest real sale, only-no-charge flag, total lines.
    // Three paths: (1) inventory alias sku, (2) offer alias sku (items with no inventory alias),
    // (3) item_id-direct (hk_sales_lines.item_id set).
    const aggQ = (await c.query<{ item_id: string; sales_low_cents: number | null; only_no_charge: boolean; total_lines: number }>(
      `SELECT item_id::text,
              min(CASE WHEN unit_price_cents >= 100 THEN unit_price_cents END) AS sales_low_cents,
              bool_and(unit_price_cents < 100) AS only_no_charge,
              count(*)::int AS total_lines
         FROM (
           SELECT a.item_id, l.id AS lid, l.unit_price_cents
             FROM perfume.item_aliases a
             JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
             JOIN perfume.hk_sales_lines l ON l.item_number = a.sku
            WHERE a.item_id = ANY($1::uuid[]) AND a.sku IS NOT NULL
           UNION
           SELECT a.item_id, l.id AS lid, l.unit_price_cents
             FROM perfume.item_aliases a
             JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'offer'
             JOIN perfume.hk_sales_lines l ON l.item_number = a.sku
            WHERE a.item_id = ANY($1::uuid[]) AND a.sku IS NOT NULL
           UNION
           SELECT l.item_id, l.id AS lid, l.unit_price_cents
             FROM perfume.hk_sales_lines l
            WHERE l.item_id = ANY($1::uuid[]) AND l.item_id IS NOT NULL
         ) src
        GROUP BY item_id`, [ids])).rows;
    // Last real sale per item (ordered by ship_date desc) — three-path union.
    const lastQ = (await c.query<{ item_id: string; sold_cents: number; sold_qty: number; sold_date: string }>(
      `SELECT DISTINCT ON (item_id)
              item_id::text,
              unit_price_cents AS sold_cents,
              qty::int AS sold_qty,
              ship_date::text AS sold_date
         FROM (
           SELECT a.item_id, l.unit_price_cents, l.qty, l.ship_date
             FROM perfume.item_aliases a
             JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
             JOIN perfume.hk_sales_lines l ON l.item_number = a.sku AND l.unit_price_cents >= 100
            WHERE a.item_id = ANY($1::uuid[]) AND a.sku IS NOT NULL
           UNION
           SELECT a.item_id, l.unit_price_cents, l.qty, l.ship_date
             FROM perfume.item_aliases a
             JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'offer'
             JOIN perfume.hk_sales_lines l ON l.item_number = a.sku AND l.unit_price_cents >= 100
            WHERE a.item_id = ANY($1::uuid[]) AND a.sku IS NOT NULL
           UNION
           SELECT l.item_id, l.unit_price_cents, l.qty, l.ship_date
             FROM perfume.hk_sales_lines l
            WHERE l.item_id = ANY($1::uuid[]) AND l.item_id IS NOT NULL AND l.unit_price_cents >= 100
         ) src
        ORDER BY item_id, ship_date DESC, unit_price_cents ASC`, [ids])).rows;
    const lastMap = new Map(lastQ.map((r) => [r.item_id, r]));
    for (const r of aggQ) {
      const last = lastMap.get(r.item_id) ?? null;
      const sold_cents = last?.sold_cents ?? (r.only_no_charge && r.total_lines > 0 ? 1 : null);
      salesMap.set(r.item_id, {
        sold_cents,
        sold_qty: last?.sold_qty ?? null,
        sold_date: last?.sold_date ?? null,
        sales_low_cents: r.sales_low_cents,
        sales_last_cents: last?.sold_cents ?? null,  // only real ≥ $1 value
      });
    }
  } else if (snap) {
    // Fallback: item_sales_periods (63 real sales, no $0.01 items)
    const slQ = (await c.query<{ item_id: string; sold_cents: number | null; sold_qty: number | null; sold_date: string | null }>(
      `SELECT a.item_id::text,
              round(sp.sales_cents::float8 / NULLIF(sp.qty_sold, 0))::int AS sold_cents,
              sp.qty_sold::int AS sold_qty,
              sp.period_to::text AS sold_date
         FROM perfume.item_aliases a
         JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
         JOIN perfume.item_sales_periods sp ON sp.item_number = a.sku AND sp.site = '008'
          AND sp.snapshot_id = coalesce((SELECT s2.snapshot_id FROM perfume.item_sales_periods s2 ORDER BY s2.period_to DESC, (s2.snapshot_id = $1::uuid) DESC LIMIT 1), $1::uuid)
        WHERE a.item_id = ANY($2::uuid[]) AND a.sku IS NOT NULL AND sp.qty_sold > 0 AND sp.sales_cents > 0
        ORDER BY a.item_id, sp.period_to DESC`, [snap.id, ids])).rows;
    const seen = new Set<string>();
    for (const r of slQ) {
      if (!seen.has(r.item_id)) {
        salesMap.set(r.item_id, { sold_cents: r.sold_cents, sold_qty: r.sold_qty, sold_date: r.sold_date, sales_low_cents: r.sold_cents, sales_last_cents: r.sold_cents });
        seen.add(r.item_id);
      }
    }
  }

  // Vendor min price
  const vendorQ = (await c.query<{ item_id: string; price_cents: number; vendor_name: string }>(
    `SELECT DISTINCT ON (r.item_id) r.item_id::text, r.price_cents::int, v.name AS vendor_name
       FROM perfume.price_list_rows r
       JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
       JOIN perfume.vendors v ON v.id = l.vendor_id AND ('purchase' = ANY(v.roles) OR v.kind IN ('buy', 'both'))
      WHERE r.item_id = ANY($1::uuid[]) AND r.price_cents > 0
      ORDER BY r.item_id, r.price_cents ASC`, [ids])).rows;
  const vendorMap = new Map(vendorQ.map((r) => [r.item_id, { price_cents: r.price_cents, name: r.vendor_name }]));

  const regIds = [...new Set(items.map((r) => r.regular_item_id).filter(Boolean) as string[])];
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

  // Competitor prices
  const allLookupIds = [...new Set([...ids, ...regIds])];
  const compVendors = (await c.query<{ id: string; name: string }>(
    `SELECT DISTINCT v.id::text, v.name FROM perfume.vendors v
      WHERE v.kind = 'sell' AND 'wholesale' = ANY(v.roles) AND v.archived_at IS NULL
      ORDER BY v.name`)).rows;
  const compVendorIds = compVendors.map((v) => v.id);
  const compVendorNameById = new Map(compVendors.map((v) => [v.id, v.name]));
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

  const rows: TesterRow[] = items.map((it) => {
    const snap_ = snapMap.get(it.id) ?? null;
    const sales_ = salesMap.get(it.id) ?? null;
    const vendor_ = vendorMap.get(it.id) ?? null;
    const regOffer = it.regular_item_id ? (regOfferMap.get(it.regular_item_id) ?? null) : null;
    const pctOverride = it.tester_pct_override;
    const pctUsed = pctOverride ?? DEFAULT_TESTER_PCT;
    const testerPctResult = regOffer != null ? Math.round((regOffer * pctUsed) / 100) : null;

    const comp: Record<string, number | null> = {};
    for (const v of compVendors) {
      comp[v.name] = compPriceMap.get(it.id)?.get(v.id) ?? (it.regular_item_id ? compPriceMap.get(it.regular_item_id!)?.get(v.id) : undefined) ?? null;
    }

    // Build engine inputs
    const inputs: MarketInputs = {
      avg_cost_cents: snap_?.hk_cost_cents ?? null,
      my_list_cents: null,  // not used for testers
      laredo: LAREDO_FOR_ENGINE.map((n) => ({ store: n, cents: comp[n] ?? null })),
      sales_low_cents: sales_?.sales_low_cents ?? null,
      sales_last_cents: sales_?.sales_last_cents ?? null,
      price10_cents: snap_?.price10_cents ?? null,
      vendor_low_cents: vendor_?.price_cents ?? null,
      is_tester: true,
      regular_list_cents: regOffer ?? null,
      tester_pct: pctUsed,
    };
    const eng = suggestPrice(inputs);

    return {
      item_id: it.id, display_name: it.display_name, brand: it.brand, name: it.name,
      size_ml: it.size_ml, conc: it.conc, gender: it.gender, flags: it.flags,
      upcs: upcMap.get(it.id) ?? [], hk_codes: hkMap.get(it.id) ?? [],
      regular_item_id: it.regular_item_id, regular_name: it.regular_name,
      qty_008: snap_?.qty_008 ?? null, hk_cost_cents: snap_?.hk_cost_cents ?? null,
      last_received_date: snap_?.last_received_date ?? null, aging_days: snap_?.aging_days ?? null,
      sold_cents: sales_?.sold_cents ?? null,
      sold_qty: sales_?.sold_qty ?? null,
      sold_date: sales_?.sold_date ?? null,
      sales_low_cents: sales_?.sales_low_cents ?? null,
      sales_last_cents: sales_?.sales_last_cents ?? null,
      vendor_min_cents: vendor_?.price_cents ?? null, vendor_min_name: vendor_?.name ?? null,
      regular_offer_cents: regOffer, tester_pct_override: pctOverride ?? null, tester_pct_used: pctUsed,
      tester_pct_result_cents: testerPctResult, comp,
      recommended_cents: eng.cash_cents,
      rule: eng.rule,
      suggested_credit_cents: eng.credit_cents,
      suggested_reason: eng.reason,
      suggested_confidence: eng.confidence,
      engine_flags: eng.flags,
      over_pct: eng.flags.some((f) => f.startsWith("LAREDO HIGHER")),
    };
  });

  // Only return items with HK on-hand Qty 008 > 0 (owner rule: a row = item with Qty 008 > 0)
  const filteredRows = rows.filter((r) => (r.qty_008 ?? 0) > 0);
  const linked = filteredRows.filter((r) => r.regular_item_id != null).length;
  return { rows: filteredRows, snapshot_as_of: snap?.as_of ?? null, total_testers: filteredRows.length, linked, unlinked: filteredRows.length - linked };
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
