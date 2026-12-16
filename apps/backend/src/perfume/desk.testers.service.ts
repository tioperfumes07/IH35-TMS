/**
 * PERFUME — Tester engine (L.101.2 → R102.2d, owner 12-10/11-2026).
 *
 * Rows driven from perfume.inventory_snapshot_lines (site='008', category TESTERS*, qty>0).
 * One row per HK snapshot line; tester_item_number = that line's item_number.
 * Pricing inputs (vendors, Laredo, regular item, sold-at) from the line's item_id.
 */
import type { PoolClient } from "pg";
import { z } from "zod";
import { landedCents, laredoStoreOf, suggestPrice, type MarketInputs } from "./market-price.js";

export const setTesterPctSchema = z.object({ pct: z.number().min(1).max(100).nullable() });

export type TesterRow = {
  /** HK item number from the snapshot line — the canonical "Tester item #" */
  tester_item_number: string;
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
  my_list_cents: number | null;               // L.138 my own list price for this tester (offer list)

  comp: Record<string, number | null>;

  /** Engine output */
  recommended_cents: number | null;
  rule: string;
  suggested_credit_cents: number | null;
  suggested_reason: string;
  suggested_confidence: string;
  engine_flags: string[];
  over_pct: boolean;
};

const DEFAULT_TESTER_PCT = 70;
// ROUND 179.4: the list once filed under "Sonia" is Omni's.
const LAREDO_FOR_ENGINE = ["Esperanza", "Omni", "Broadway"];

export async function listTesters(c: PoolClient): Promise<{ rows: TesterRow[]; snapshot_as_of: string | null; total_testers: number; linked: number; unlinked: number }> {
  const snap = (await c.query<{ id: string; as_of: string }>(
    `SELECT id::text, as_of::text FROM perfume.inventory_snapshots WHERE is_current AND voided_at IS NULL LIMIT 1`)).rows[0] ?? null;

  if (!snap) return { rows: [], snapshot_as_of: null, total_testers: 0, linked: 0, unlinked: 0 };

  // RULE (R102.2d): a row = one HK snapshot line, site='008', category TESTERS*, qty>0.
  // tester_item_number = that line's item_number. Each line is its own row (no collapse by item_id).
  // qty, hk_cost, last_received, price_10 come directly from the snapshot line.
  const lines = (await c.query<{
    item_number: string; item_id: string | null;
    qty_008: number; hk_cost_cents: number | null;
    last_received_date: string | null; aging_days: number | null;
    price_10_cents: number | null;
  }>(
    `SELECT item_number, item_id::text,
            qty::int AS qty_008,
            avg_cost_cents::int AS hk_cost_cents,
            last_received_date::text, aging_days,
            price_10_cents::int
       FROM perfume.inventory_snapshot_lines
      WHERE snapshot_id = $1::uuid AND site = '008'
        AND (category = 'TESTERS' OR category LIKE 'TESTERS(%')
        AND qty > 0
      ORDER BY item_number`, [snap.id])).rows;

  if (!lines.length) return { rows: [], snapshot_as_of: snap.as_of, total_testers: 0, linked: 0, unlinked: 0 };

  const rawItemIds = [...new Set(lines.map((l) => l.item_id).filter((id): id is string => id != null))];

  // L.165 (verifier RUN2 N3): Price 10 = this 008 line's, else any line of the same item in the current report — the same rule as the
  // app and the all-reports workbook (L.148/L.149). CK One Summer tester 39776 has none; its 104113/103103/41032 carry $18/$15/$15.
  const itemP10 = new Map((rawItemIds.length ? (await c.query<{ item_id: string; p10: number }>(
    `SELECT item_id::text, COALESCE(min(price_10_cents) FILTER (WHERE site = '008' AND qty > 0), min(price_10_cents))::int AS p10
       FROM perfume.inventory_snapshot_lines
      WHERE snapshot_id = $1::uuid AND item_id = ANY($2::uuid[]) AND price_10_cents > 0
      GROUP BY item_id`, [snap.id, rawItemIds])).rows : []).map((r) => [r.item_id, r.p10]));

  // Resolve merge chains: a snapshot line may point to an item that was merged into a survivor.
  // A recursive CTE follows merged_into_id until a live (non-merged) item is reached (R102.2e).
  const resolveQ = rawItemIds.length ? (await c.query<{ id: string; live_id: string }>(
    `WITH RECURSIVE chain AS (
       SELECT id, id AS live_id, merged_into_id FROM perfume.items WHERE id = ANY($1::uuid[])
       UNION ALL
       SELECT chain.id, nxt.id AS live_id, nxt.merged_into_id
         FROM chain JOIN perfume.items nxt ON nxt.id = chain.merged_into_id
        WHERE chain.merged_into_id IS NOT NULL
     )
     SELECT id::text, live_id::text FROM chain WHERE merged_into_id IS NULL`,
    [rawItemIds])).rows : [];
  // effectiveId: original item_id from the snapshot line → live (non-merged) item_id
  const effectiveId = new Map<string, string>(rawItemIds.map((id) => [id, id]));
  for (const r of resolveQ) effectiveId.set(r.id, r.live_id);

  // All pricing queries use the live item IDs
  const itemIds = [...new Set([...effectiveId.values()])];

  const itemQ = itemIds.length ? (await c.query<{
    id: string; brand: string; name: string; size_ml: number | null; conc: string; gender: string;
    flags: string[]; display_name: string; regular_item_id: string | null; regular_name: string | null;
    tester_pct_override: number | null;
  }>(
    `SELECT i.id::text, i.brand, i.name, i.size_ml::float8 AS size_ml, i.conc, i.gender, i.flags, i.display_name,
            i.regular_item_id::text, ri.display_name AS regular_name, i.tester_pct_override::float8 AS tester_pct_override
       FROM perfume.items i
       LEFT JOIN perfume.items ri ON ri.id = i.regular_item_id AND ri.merged_into_id IS NULL
      WHERE i.id = ANY($1::uuid[]) AND i.merged_into_id IS NULL`, [itemIds])).rows : [];
  const itemMap = new Map(itemQ.map((r) => [r.id, r]));

  const upcQ = itemIds.length ? (await c.query<{ item_id: string; upcs: string[] }>(
    `SELECT item_id::text, array_agg(upc ORDER BY upc) AS upcs FROM perfume.item_upcs WHERE item_id = ANY($1::uuid[]) GROUP BY item_id`, [itemIds])).rows : [];
  const upcMap = new Map(upcQ.map((r) => [r.item_id, r.upcs]));

  const hkQ = itemIds.length ? (await c.query<{ item_id: string; codes: string[] }>(
    `SELECT a.item_id::text, array_agg(DISTINCT a.sku) AS codes
       FROM perfume.item_aliases a JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
      WHERE a.item_id = ANY($1::uuid[]) AND a.sku IS NOT NULL GROUP BY a.item_id`, [itemIds])).rows : [];
  const hkMap = new Map(hkQ.map((r) => [r.item_id, r.codes]));

  // Sales: hk_sales_lines (CC-2) when available, else item_sales_periods fallback
  type SalesRow = { sold_cents: number | null; sold_qty: number | null; sold_date: string | null; sales_low_cents: number | null; sales_last_cents: number | null };
  let salesMap = new Map<string, SalesRow>();

  const hklExists = (await c.query<{ ex: boolean }>(
    `SELECT to_regclass('perfume.hk_sales_lines') IS NOT NULL AS ex`)).rows[0]?.ex ?? false;
  if (!hklExists) void "hk_sales_lines_unavailable"; // CLS: intentional fallback to item_sales_periods until migration 202617720600 applies

  if (hklExists && itemIds.length) {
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
        GROUP BY item_id`, [itemIds])).rows;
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
        ORDER BY item_id, ship_date DESC, unit_price_cents ASC`, [itemIds])).rows;
    const lastMap = new Map(lastQ.map((r) => [r.item_id, r]));
    for (const r of aggQ) {
      const last = lastMap.get(r.item_id) ?? null;
      const sold_cents = last?.sold_cents ?? (r.only_no_charge && r.total_lines > 0 ? 1 : null);
      salesMap.set(r.item_id, {
        sold_cents,
        sold_qty: last?.sold_qty ?? null,
        sold_date: last?.sold_date ?? null,
        sales_low_cents: r.sales_low_cents,
        sales_last_cents: last?.sold_cents ?? null,
      });
    }
  } else if (itemIds.length) {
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
        ORDER BY a.item_id, sp.period_to DESC`, [snap.id, itemIds])).rows;
    const seen = new Set<string>();
    for (const r of slQ) {
      if (!seen.has(r.item_id)) {
        salesMap.set(r.item_id, { sold_cents: r.sold_cents, sold_qty: r.sold_qty, sold_date: r.sold_date, sales_low_cents: r.sold_cents, sales_last_cents: r.sold_cents });
        seen.add(r.item_id);
      }
    }
  }

  // B6 (109.3): select exw_country so EXW vendors use the landed price (same as all-reports.service.ts L.120).
  const vendorQ = itemIds.length ? (await c.query<{ item_id: string; price_cents: number; vendor_name: string; exw_country: string | null }>(
    `SELECT DISTINCT ON (r.item_id, l.vendor_id) r.item_id::text, r.price_cents::int, v.name AS vendor_name, v.exw_country
       FROM perfume.price_list_rows r
       JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
       JOIN perfume.vendors v ON v.id = l.vendor_id AND ('purchase' = ANY(v.roles) OR v.kind IN ('buy', 'both'))
      WHERE r.item_id = ANY($1::uuid[]) AND r.price_cents > 0
      ORDER BY r.item_id, l.vendor_id, r.price_cents ASC`, [itemIds])).rows : [];
  // Sort by landed per item, pick the cheapest landed.
  const vendorByItem = new Map<string, { price_cents: number; landed_cents: number; name: string }>();
  for (const r of vendorQ) {
    const lc = landedCents(r.price_cents, r.exw_country);
    const ex = vendorByItem.get(r.item_id);
    if (!ex || lc < ex.landed_cents) vendorByItem.set(r.item_id, { price_cents: r.price_cents, landed_cents: lc, name: r.vendor_name });
  }
  const vendorMap = vendorByItem;

  const regIds = [...new Set(itemQ.map((r) => r.regular_item_id).filter((id): id is string => id != null))];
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

  // L.138: MY list price for the tester itself (its own row on my current offer list, e.g. "GOOD GIRL … TESTER" $66.50).
  const myListMap = new Map<string, number>();
  if (itemIds.length) {
    const mlQ = (await c.query<{ item_id: string; price_cents: number }>(
      `SELECT DISTINCT ON (r.item_id) r.item_id::text, r.price_cents::int
         FROM perfume.price_list_rows r
         JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
         JOIN perfume.vendors v ON v.id = l.vendor_id AND v.kind = 'offer'
        WHERE r.item_id = ANY($1::uuid[]) AND r.price_cents > 0
        ORDER BY r.item_id, r.price_cents ASC`, [itemIds])).rows;
    for (const r of mlQ) myListMap.set(r.item_id, r.price_cents);
  }

  const allLookupIds = [...new Set([...itemIds, ...regIds])];
  const compVendors = (await c.query<{ id: string; name: string }>(
    `SELECT DISTINCT v.id::text, v.name FROM perfume.vendors v
      WHERE v.kind = 'sell' AND 'wholesale' = ANY(v.roles) AND v.archived_at IS NULL
      ORDER BY v.name`)).rows;
  const compVendorIds = compVendors.map((v) => v.id);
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

  const rows: TesterRow[] = lines.map((ln) => {
    // Use the live (resolved) item_id for all pricing lookups (R102.2e: merged item → survivor)
    const eid = ln.item_id ? (effectiveId.get(ln.item_id) ?? ln.item_id) : null;
    const it = eid ? itemMap.get(eid) : null;
    const sales_ = eid ? salesMap.get(eid) : null;
    const vendor_ = eid ? vendorMap.get(eid) : null;
    const regOffer = it?.regular_item_id ? (regOfferMap.get(it.regular_item_id) ?? null) : null;
    const pctOverride = it?.tester_pct_override ?? null;
    const pctUsed = pctOverride ?? DEFAULT_TESTER_PCT;
    const testerPctResult = regOffer != null ? Math.round((regOffer * pctUsed) / 100) : null;

    const comp: Record<string, number | null> = {};
    for (const v of compVendors) {
      comp[v.name] = (eid ? compPriceMap.get(eid)?.get(v.id) : undefined)
        ?? (it?.regular_item_id ? compPriceMap.get(it.regular_item_id!)?.get(v.id) : undefined)
        ?? null;
    }

    const inputs: MarketInputs = {
      avg_cost_cents: ln.hk_cost_cents,
      my_list_cents: eid ? (myListMap.get(eid) ?? null) : null,
      // L.139: comp is keyed by the full vendor name — resolve each store by name (was exact "Esperanza"/"Broadway" → always null).
      laredo: LAREDO_FOR_ENGINE.map((n) => ({ store: n, cents: Object.entries(comp).find(([name]) => laredoStoreOf(name) === n)?.[1] ?? null })),
      sales_low_cents: sales_?.sales_low_cents ?? null,
      sales_last_cents: sales_?.sales_last_cents ?? null,
      price10_cents: (ln.price_10_cents ?? 0) > 0 ? ln.price_10_cents : (ln.item_id ? (itemP10.get(ln.item_id) ?? null) : null),
      vendor_low_cents: vendor_?.landed_cents ?? null,  // B6: landed price for EXW vendors (L.120)
      is_tester: true,
      regular_list_cents: regOffer ?? null,
      tester_pct: pctUsed,
    };
    const eng = suggestPrice(inputs);

    return {
      tester_item_number: ln.item_number,
      item_id: eid ?? '',  // effective (live) item_id — pricing lookups in testers-pricing.service use this
      display_name: it?.display_name ?? ln.item_number,
      brand: it?.brand ?? '',
      name: it?.name ?? '',
      size_ml: it?.size_ml ?? null,
      conc: it?.conc ?? '',
      gender: it?.gender ?? '',
      flags: it?.flags ?? [],
      upcs: (eid ? upcMap.get(eid) : undefined) ?? [],
      hk_codes: (eid ? hkMap.get(eid) : undefined) ?? [],
      regular_item_id: it?.regular_item_id ?? null,
      regular_name: it?.regular_name ?? null,
      qty_008: ln.qty_008,
      hk_cost_cents: ln.hk_cost_cents,
      last_received_date: ln.last_received_date,
      aging_days: ln.aging_days,
      sold_cents: sales_?.sold_cents ?? null,
      sold_qty: sales_?.sold_qty ?? null,
      sold_date: sales_?.sold_date ?? null,
      sales_low_cents: sales_?.sales_low_cents ?? null,
      sales_last_cents: sales_?.sales_last_cents ?? null,
      vendor_min_cents: vendor_?.price_cents ?? null,
      vendor_min_name: vendor_?.name ?? null,
      regular_offer_cents: regOffer,
      tester_pct_override: pctOverride,
      tester_pct_used: pctUsed,
      tester_pct_result_cents: testerPctResult,
      my_list_cents: eid ? (myListMap.get(eid) ?? null) : null,
      comp,
      recommended_cents: eng.cash_cents,
      rule: eng.rule,
      suggested_credit_cents: eng.credit_cents,
      suggested_reason: eng.reason,
      suggested_confidence: eng.confidence,
      engine_flags: eng.flags,
      over_pct: eng.flags.some((f) => f.startsWith("LAREDO HIGHER")),
    };
  });

  const linked = rows.filter((r) => r.item_id !== '').length;
  return { rows, snapshot_as_of: snap.as_of, total_testers: rows.length, linked, unlinked: rows.length - linked };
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
