/**
 * ALL-REPORTS WORKBOOK (ROUND 100.1 AMENDED — 2026-12-10)
 * GET /api/v1/perfume/reports/all-reports/export.xlsx
 * 9 tabs: Summary, Perfumes & body, Accessories & other, Nov vs Dec 008 Laredo, Nov vs Dec summary,
 *         Inventory status, Price book, Vendor tiers, Families
 * Read-only. No writes. Every number from live engines + current HK snapshot.
 */
import type pg from "pg";
import ExcelJS from "exceljs";
import { MIN_COST_CENTS } from "./accounts.service.js";
import { familyReport, inventoryStatus, priceBook, reportFilter, tierQuery, vendorPriceTiers } from "./reports.service.js";
import { priceFromCost } from "./pricing.js";

export const WHOLESALE_LEVEL_ID = "12d3f375-7fcc-4907-9d4c-f99c5003e4ff";

const MONEY = '"$"#,##0.00';
const PCT = "0.0%";
const dollars = (c: number | null | undefined) => (c == null ? null : Number(c) / 100);
const margin = (price: number | null | undefined, cost: number | null | undefined): number | null => {
  if (!price || !cost || price <= 0) return null;
  return (price - cost) / price;
};

// ── header band fill colours ──────────────────────────────────────────────────
const FILL = {
  qty:    { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFBDD7EE" } },
  cost:   { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFCE4D6" } },
  price:  { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFFFFEB9C" } },
  margin: { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFE2EFDA" } },
  laredo: { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFC6EFCE" } },
  vendor: { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFD9D9D9" } },
  green:  { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFC6EFCE" } },
  red:    { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFFC7CE" } },
};

// ── kind classification ──────────────────────────────────────────────────────

export type ItemKind =
  | "Perfume Men" | "Perfume Women" | "Unisex"
  | "Tester Men" | "Tester Women" | "Tester Unisex"
  | "Sets" | "Body spray" | "Body lotion" | "Mini" | "Other body";

const KIND_ORDER: ItemKind[] = [
  "Perfume Men", "Perfume Women", "Unisex",
  "Tester Men", "Tester Women", "Tester Unisex",
  "Sets", "Body spray", "Body lotion", "Mini", "Other body",
];

// AMENDED 2 (10:48 CT): margin RIGHT AFTER each price; vendor = price, margin, name
export const TAB2_COLS = [
  "Kind", "Brand", "Description", "HK item #", "UPC", "Size", "Type", "Gender",
  "Qty all", "Qty 008", "On order",
  "Last received", "Last cost", "Avg cost",
  "Original list", "Margin orig",
  "Price 10", "Margin P10",
  "New list", "Margin new",
  "Suggested", "Margin sug",
  "Laredo Esperanza", "Laredo Sonia", "Laredo Broadway",
  "Lowest Laredo", "Lowest Laredo is", "Margin match", "Best price",
  "Lowest price", "Margin low", "Lowest vendor",
  "2nd price", "Margin 2nd", "2nd vendor",
  "# vendors", "App item",
] as const;

function itemKind(flags: string[] | null, gender: string | null, displayName: string): { tab: "frag" | "acc"; kind: ItemKind | "GWP/Various" } {
  const f = new Set(flags ?? []);
  if (f.has("VARIOUS")) return { tab: "acc", kind: "GWP/Various" };
  const g = (gender ?? "").toUpperCase();
  const name = (displayName ?? "").toUpperCase();
  if (f.has("TESTER")) {
    const k: ItemKind = g === "M" ? "Tester Men" : g === "W" ? "Tester Women" : "Tester Unisex";
    return { tab: "frag", kind: k };
  }
  if (f.has("SET")) return { tab: "frag", kind: "Sets" };
  if (f.has("MINI")) return { tab: "frag", kind: "Mini" };
  if (f.has("BODY")) {
    if (/LOTION|CREAM|MOISTUR/.test(name)) return { tab: "frag", kind: "Body lotion" };
    if (/SPRAY|MIST/.test(name)) return { tab: "frag", kind: "Body spray" };
    return { tab: "frag", kind: "Other body" };
  }
  const pk: ItemKind = g === "M" ? "Perfume Men" : g === "W" ? "Perfume Women" : "Unisex";
  return { tab: "frag", kind: pk };
}

// ── own price (mirrors wholesaleList logic) ──────────────────────────────────

type LevelRec = { method: "markup" | "margin"; pct: string | null; cost_basis: "avg" | "best_vendor"; tester_pct: string };

function ownPriceCents(level: LevelRec, breaks: Array<{ min_qty: number; price_cents: number }> | null, avgCost: string | null, bestVendor: string | null, atQty = 1): number | null {
  const br = (breaks ?? []).map((b) => ({ min_qty: Number(b.min_qty), price_cents: Number(b.price_cents) }));
  const fixed = br.filter((b) => b.min_qty <= atQty).pop();
  if (fixed) return fixed.price_cents;
  if (level.pct == null) return null;
  const cost = level.cost_basis === "avg"
    ? (avgCost != null ? Math.round(Number(avgCost)) : bestVendor != null ? Number(bestVendor) : null)
    : (bestVendor != null ? Number(bestVendor) : null);
  if (cost == null || cost <= 0) return null;
  return priceFromCost(cost, Number(level.pct), level.method);
}

// ── main data type ───────────────────────────────────────────────────────────

export type AllReportsRow = {
  item_id: string | null; item_number: string; display_name: string; brand: string;
  gender: string | null; size_ml: number | null; conc: string | null; upc: string | null;
  flags: string[] | null; category: string | null;
  qty_all: number; qty_008: number; on_order: number;
  last_received: Date | null;
  last_cost_cents: number | null; avg_cost_cents: number | null;
  original_list_cents: number | null; price_10_cents: number | null;
  offer_price_cents: number | null;
  suggested_price_cents: number | null;
  laredo_esp: number | null; laredo_son: number | null; laredo_bwy: number | null;
  buy_low1: number | null; buy_low1_vendor: string | null;
  buy_low2: number | null; buy_low2_vendor: string | null;
  buy_vendor_count: number;
  kind: ItemKind | "GWP/Various"; tab: "frag" | "acc";
};

const LAREDO_ESP = "La Esperanza Fragrances (Clasica / Versailles - Vikram)";
const LAREDO_SON = "Sonia";
const LAREDO_BWY = "Broadway (wholesale competition)";

export async function allReportsRows(c: pg.PoolClient): Promise<AllReportsRow[]> {
  // 1. Load level config
  const level = (await c.query<LevelRec & { id: string }>(
    `SELECT id, method, pct::text, cost_basis, tester_pct::text FROM perfume.price_levels WHERE id = $1`,
    [WHOLESALE_LEVEL_ID])).rows[0];
  if (!level) throw new Error("Wholesale level not found: " + WHOLESALE_LEVEL_ID);

  // 2. Main items from current HK snapshot — one row per item, all sites aggregated
  const snapItems = (await c.query<{
    item_id: string | null; item_number: string; product_name: string;
    brand: string | null; qty_all: number; qty_008: number; on_order: number;
    last_received: Date | null; purchase_price_cents: number | null;
    avg_cost_cents_snap: number | null;
  }>(`
    WITH snap AS (
      SELECT id FROM perfume.inventory_snapshots WHERE is_current AND voided_at IS NULL LIMIT 1)
    SELECT
      sl.item_id::text,
      sl.item_number,
      sl.product_name,
      MAX(sl.brand) AS brand,
      SUM(sl.qty)::float8 AS qty_all,
      COALESCE(SUM(sl.qty) FILTER (WHERE sl.site = '008'), 0)::float8 AS qty_008,
      COALESCE(MAX(sl.on_order_qty), 0)::float8 AS on_order,
      GREATEST(
        MAX(sl.last_received_date),
        (SELECT MAX(sm.moved_at)::date FROM perfume.stock_moves sm WHERE sm.item_id = sl.item_id AND sm.kind = 'receipt')
      ) AS last_received,
      MAX(sl.purchase_price_cents)::bigint AS purchase_price_cents,
      MAX(sl.avg_cost_cents)::bigint AS avg_cost_cents_snap
    FROM perfume.inventory_snapshot_lines sl
    JOIN snap ON sl.snapshot_id = snap.id
    GROUP BY sl.item_id, sl.item_number, sl.product_name
    HAVING SUM(sl.qty) > 0`)).rows;

  if (!snapItems.length) return [];

  const itemIds = snapItems.map((r) => r.item_id).filter((id): id is string => id != null);

  // 3. App item details
  const appItems = itemIds.length ? (await c.query<{
    id: string; display_name: string; brand: string; gender: string | null;
    size_ml: number | null; conc: string | null; flags: string[] | null; category: string | null;
  }>(`SELECT id::text, display_name, brand, gender, size_ml::float8 AS size_ml, conc, flags, category
       FROM perfume.items WHERE id = ANY($1::uuid[])`, [itemIds])).rows : [];
  const appMap = new Map(appItems.map((r) => [r.id, r]));

  // 4. Item costs (avg cost from app engine)
  const costs = itemIds.length ? (await c.query<{ item_id: string; avg_cost_cents: number }>(
    `SELECT item_id::text, avg_cost_cents FROM perfume.item_costs WHERE item_id = ANY($1::uuid[]) AND avg_cost_cents >= ${MIN_COST_CENTS}`,
    [itemIds])).rows : [];
  const costMap = new Map(costs.map((r) => [r.item_id, r.avg_cost_cents]));

  // 5. UPCs
  const upcs = itemIds.length ? (await c.query<{ item_id: string; upc: string }>(
    `SELECT item_id::text, min(upc) AS upc FROM perfume.item_upcs WHERE item_id = ANY($1::uuid[]) GROUP BY item_id`,
    [itemIds])).rows : [];
  const upcMap = new Map(upcs.map((r) => [r.item_id, r.upc]));

  // 6. Wholesale level price breaks (for suggested price)
  const brks = itemIds.length ? (await c.query<{ item_id: string; breaks: Array<{ min_qty: number; price_cents: number }> | null }>(
    `SELECT item_id::text, json_agg(json_build_object('min_qty', min_qty, 'price_cents', price_cents) ORDER BY min_qty) AS breaks
       FROM perfume.price_level_items WHERE level_id = $1 AND item_id = ANY($2::uuid[]) AND archived_at IS NULL GROUP BY item_id`,
    [WHOLESALE_LEVEL_ID, itemIds])).rows : [];
  const brkMap = new Map(brks.map((r) => [r.item_id, r.breaks]));

  // Best vendor price (for wholesale rule)
  const bvend = itemIds.length ? (await c.query<{ item_id: string; best_vendor: string }>(
    `SELECT r.item_id::text, min(r.price_cents)::text AS best_vendor
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL AND r.price_cents >= ${MIN_COST_CENTS}
        AND v.kind IN ('buy','both') AND v.archived_at IS NULL GROUP BY r.item_id`,
    [itemIds])).rows : [];
  const bvendMap = new Map(bvend.map((r) => [r.item_id, r.best_vendor]));

  // Tester regular-item links (for suggested price tester rule)
  const testers = itemIds.length ? (await c.query<{ id: string; regular_item_id: string | null; is_tester: boolean }>(
    `SELECT id::text, regular_item_id::text, ('TESTER' = ANY(coalesce(flags, '{}'))) AS is_tester FROM perfume.items WHERE id = ANY($1::uuid[])`,
    [itemIds])).rows : [];
  const testerMap = new Map(testers.map((r) => [r.id, r]));

  // 7. Offer list prices (New list price — kind='offer' current list)
  const offerPrices = itemIds.length ? (await c.query<{ item_id: string; price_cents: number }>(
    `SELECT DISTINCT ON (r.item_id) r.item_id::text, r.price_cents
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL AND v.kind = 'offer' AND v.archived_at IS NULL
      ORDER BY r.item_id, r.price_cents DESC`,
    [itemIds])).rows : [];
  const offerMap = new Map(offerPrices.map((r) => [r.item_id, r.price_cents]));

  // 8. Laredo competitor prices (by exact vendor name)
  const laredoPrices = itemIds.length ? (await c.query<{ item_id: string; vendor_name: string; price_cents: number }>(
    `SELECT DISTINCT ON (r.item_id, v.name) r.item_id::text, v.name AS vendor_name, r.price_cents
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL AND v.kind = 'sell'
        AND v.name IN ($2, $3, $4) AND v.archived_at IS NULL AND r.price_cents > 0
      ORDER BY r.item_id, v.name, r.price_cents ASC`,
    [itemIds, LAREDO_ESP, LAREDO_SON, LAREDO_BWY])).rows : [];
  const laredoEspMap = new Map<string, number>();
  const laredoSonMap = new Map<string, number>();
  const laredoBwyMap = new Map<string, number>();
  for (const r of laredoPrices) {
    if (r.vendor_name === LAREDO_ESP) laredoEspMap.set(r.item_id, r.price_cents);
    else if (r.vendor_name === LAREDO_SON) laredoSonMap.set(r.item_id, r.price_cents);
    else if (r.vendor_name === LAREDO_BWY) laredoBwyMap.set(r.item_id, r.price_cents);
  }

  // 9. Buy vendor prices — lowest 2 per item + vendor count
  const buyRows = itemIds.length ? (await c.query<{ item_id: string; price_cents: number; vendor_name: string }>(
    `SELECT DISTINCT ON (r.item_id, l.vendor_id) r.item_id::text, r.price_cents::int, v.name AS vendor_name
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL
        AND v.kind IN ('buy','both') AND v.archived_at IS NULL AND r.price_cents >= ${MIN_COST_CENTS}
      ORDER BY r.item_id, l.vendor_id, r.price_cents ASC`,
    [itemIds])).rows : [];
  const buyMap = new Map<string, Array<{ price_cents: number; vendor_name: string }>>();
  for (const r of buyRows) {
    if (!buyMap.has(r.item_id)) buyMap.set(r.item_id, []);
    buyMap.get(r.item_id)!.push({ price_cents: r.price_cents, vendor_name: r.vendor_name });
  }
  for (const v of buyMap.values()) v.sort((a, b) => a.price_cents - b.price_cents);

  // 10. Build rows
  return snapItems.map((snap) => {
    const app = snap.item_id ? appMap.get(snap.item_id) : undefined;
    const avg_cost_cents = snap.item_id ? (costMap.get(snap.item_id) ?? snap.avg_cost_cents_snap) : snap.avg_cost_cents_snap;

    // Suggested price (wholesale level engine)
    let suggestedCents: number | null = null;
    if (snap.item_id) {
      const t = testerMap.get(snap.item_id);
      const bk = brkMap.get(snap.item_id) ?? null;
      const bv = bvendMap.get(snap.item_id) ?? null;
      const ac = avg_cost_cents != null ? String(avg_cost_cents) : null;
      const ownFixed = (bk ?? []).some((b) => Number(b.min_qty) <= 1);
      if (t?.is_tester && t.regular_item_id && !ownFixed) {
        const regBk = brkMap.get(t.regular_item_id) ?? null;
        const regBv = bvendMap.get(t.regular_item_id) ?? null;
        const regAc = costMap.get(t.regular_item_id);
        const reg = ownPriceCents(level, regBk, regAc != null ? String(regAc) : null, regBv, 1);
        if (reg) suggestedCents = Math.round((reg * Number(level.tester_pct)) / 100);
      }
      if (suggestedCents == null) suggestedCents = ownPriceCents(level, bk, ac, bv, 1);
    }

    const buy = snap.item_id ? (buyMap.get(snap.item_id) ?? []) : [];
    const { tab, kind } = itemKind(app?.flags ?? null, app?.gender ?? null, app?.display_name ?? snap.product_name);

    return {
      item_id: snap.item_id,
      item_number: snap.item_number,
      display_name: app?.display_name ?? snap.product_name,
      brand: app?.brand ?? snap.brand ?? "",
      gender: app?.gender ?? null,
      size_ml: app?.size_ml ?? null,
      conc: app?.conc ?? null,
      upc: snap.item_id ? (upcMap.get(snap.item_id) ?? null) : null,
      flags: app?.flags ?? null,
      category: app?.category ?? null,
      qty_all: snap.qty_all, qty_008: snap.qty_008, on_order: snap.on_order,
      last_received: snap.last_received,
      last_cost_cents: snap.purchase_price_cents,
      avg_cost_cents,
      original_list_cents: null, // sales_price_cents not in items; from snapshot if available
      price_10_cents: null,       // price_10_cents not in items; from snapshot if available
      offer_price_cents: snap.item_id ? (offerMap.get(snap.item_id) ?? null) : null,
      suggested_price_cents: suggestedCents,
      laredo_esp: snap.item_id ? (laredoEspMap.get(snap.item_id) ?? null) : null,
      laredo_son: snap.item_id ? (laredoSonMap.get(snap.item_id) ?? null) : null,
      laredo_bwy: snap.item_id ? (laredoBwyMap.get(snap.item_id) ?? null) : null,
      buy_low1: buy[0]?.price_cents ?? null, buy_low1_vendor: buy[0]?.vendor_name ?? null,
      buy_low2: buy[1]?.price_cents ?? null, buy_low2_vendor: buy[1]?.vendor_name ?? null,
      buy_vendor_count: buy.length,
      kind, tab,
    };
  });
}

// Also get sales_price_cents and price_10_cents from snapshot for a richer join
export async function allReportsRowsFull(c: pg.PoolClient): Promise<AllReportsRow[]> {
  const level = (await c.query<LevelRec & { id: string }>(
    `SELECT id, method, pct::text, cost_basis, tester_pct::text FROM perfume.price_levels WHERE id = $1`,
    [WHOLESALE_LEVEL_ID])).rows[0];
  if (!level) throw new Error("Wholesale level not found: " + WHOLESALE_LEVEL_ID);

  const snapItems = (await c.query<{
    item_id: string | null; item_number: string; product_name: string; brand: string | null;
    qty_all: number; qty_008: number; on_order: number; last_received: Date | null;
    purchase_price_cents: number | null; avg_cost_cents_snap: number | null;
    sales_price_cents: number | null; price_10_cents: number | null;
  }>(`
    WITH snap AS (
      SELECT id FROM perfume.inventory_snapshots WHERE is_current AND voided_at IS NULL LIMIT 1)
    SELECT
      sl.item_id::text,
      sl.item_number,
      sl.product_name,
      MAX(sl.brand) AS brand,
      SUM(sl.qty)::float8 AS qty_all,
      COALESCE(SUM(sl.qty) FILTER (WHERE sl.site = '008'), 0)::float8 AS qty_008,
      COALESCE(MAX(sl.on_order_qty), 0)::float8 AS on_order,
      GREATEST(
        MAX(sl.last_received_date),
        (SELECT MAX(sm.moved_at)::date FROM perfume.stock_moves sm WHERE sm.item_id = sl.item_id AND sm.kind = 'receipt')
      ) AS last_received,
      MAX(sl.purchase_price_cents)::bigint AS purchase_price_cents,
      MAX(sl.avg_cost_cents)::bigint AS avg_cost_cents_snap,
      MAX(sl.sales_price_cents)::bigint AS sales_price_cents,
      MAX(sl.price_10_cents)::bigint AS price_10_cents
    FROM perfume.inventory_snapshot_lines sl
    JOIN snap ON sl.snapshot_id = snap.id
    GROUP BY sl.item_id, sl.item_number, sl.product_name
    HAVING SUM(sl.qty) > 0`)).rows;

  if (!snapItems.length) return [];

  const itemIds = snapItems.map((r) => r.item_id).filter((id): id is string => id != null);
  const appItems = itemIds.length ? (await c.query<{
    id: string; display_name: string; brand: string; gender: string | null;
    size_ml: number | null; conc: string | null; flags: string[] | null; category: string | null;
  }>(`SELECT id::text, display_name, brand, gender, size_ml::float8 AS size_ml, conc, flags, category
       FROM perfume.items WHERE id = ANY($1::uuid[])`, [itemIds])).rows : [];
  const appMap = new Map(appItems.map((r) => [r.id, r]));

  const costs = itemIds.length ? (await c.query<{ item_id: string; avg_cost_cents: number }>(
    `SELECT item_id::text, avg_cost_cents FROM perfume.item_costs WHERE item_id = ANY($1::uuid[]) AND avg_cost_cents >= ${MIN_COST_CENTS}`,
    [itemIds])).rows : [];
  const costMap = new Map(costs.map((r) => [r.item_id, r.avg_cost_cents]));

  const upcs = itemIds.length ? (await c.query<{ item_id: string; upc: string }>(
    `SELECT item_id::text, min(upc) AS upc FROM perfume.item_upcs WHERE item_id = ANY($1::uuid[]) GROUP BY item_id`,
    [itemIds])).rows : [];
  const upcMap = new Map(upcs.map((r) => [r.item_id, r.upc]));

  const brks = itemIds.length ? (await c.query<{ item_id: string; breaks: Array<{ min_qty: number; price_cents: number }> | null }>(
    `SELECT item_id::text, json_agg(json_build_object('min_qty', min_qty, 'price_cents', price_cents) ORDER BY min_qty) AS breaks
       FROM perfume.price_level_items WHERE level_id = $1 AND item_id = ANY($2::uuid[]) AND archived_at IS NULL GROUP BY item_id`,
    [WHOLESALE_LEVEL_ID, itemIds])).rows : [];
  const brkMap = new Map(brks.map((r) => [r.item_id, r.breaks]));

  const bvend = itemIds.length ? (await c.query<{ item_id: string; best_vendor: string }>(
    `SELECT r.item_id::text, min(r.price_cents)::text AS best_vendor
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL AND r.price_cents >= ${MIN_COST_CENTS}
        AND v.kind IN ('buy','both') AND v.archived_at IS NULL GROUP BY r.item_id`,
    [itemIds])).rows : [];
  const bvendMap = new Map(bvend.map((r) => [r.item_id, r.best_vendor]));

  const testers = itemIds.length ? (await c.query<{ id: string; regular_item_id: string | null; is_tester: boolean }>(
    `SELECT id::text, regular_item_id::text, ('TESTER' = ANY(coalesce(flags, '{}'))) AS is_tester FROM perfume.items WHERE id = ANY($1::uuid[])`,
    [itemIds])).rows : [];
  const testerMap = new Map(testers.map((r) => [r.id, r]));

  const offerPrices = itemIds.length ? (await c.query<{ item_id: string; price_cents: number }>(
    `SELECT DISTINCT ON (r.item_id) r.item_id::text, r.price_cents
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL AND v.kind = 'offer' AND v.archived_at IS NULL
      ORDER BY r.item_id, r.price_cents DESC`,
    [itemIds])).rows : [];
  const offerMap = new Map(offerPrices.map((r) => [r.item_id, r.price_cents]));

  const laredoPrices = itemIds.length ? (await c.query<{ item_id: string; vendor_name: string; price_cents: number }>(
    `SELECT DISTINCT ON (r.item_id, v.name) r.item_id::text, v.name AS vendor_name, r.price_cents
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL AND v.kind = 'sell'
        AND v.name IN ($2, $3, $4) AND v.archived_at IS NULL AND r.price_cents > 0
      ORDER BY r.item_id, v.name, r.price_cents ASC`,
    [itemIds, LAREDO_ESP, LAREDO_SON, LAREDO_BWY])).rows : [];
  const laredoEspMap = new Map<string, number>();
  const laredoSonMap = new Map<string, number>();
  const laredoBwyMap = new Map<string, number>();
  for (const r of laredoPrices) {
    if (r.vendor_name === LAREDO_ESP) laredoEspMap.set(r.item_id, r.price_cents);
    else if (r.vendor_name === LAREDO_SON) laredoSonMap.set(r.item_id, r.price_cents);
    else if (r.vendor_name === LAREDO_BWY) laredoBwyMap.set(r.item_id, r.price_cents);
  }

  const buyRows = itemIds.length ? (await c.query<{ item_id: string; price_cents: number; vendor_name: string }>(
    `SELECT DISTINCT ON (r.item_id, l.vendor_id) r.item_id::text, r.price_cents::int, v.name AS vendor_name
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL
        AND v.kind IN ('buy','both') AND v.archived_at IS NULL AND r.price_cents >= ${MIN_COST_CENTS}
      ORDER BY r.item_id, l.vendor_id, r.price_cents ASC`,
    [itemIds])).rows : [];
  const buyMap = new Map<string, Array<{ price_cents: number; vendor_name: string }>>();
  for (const r of buyRows) {
    if (!buyMap.has(r.item_id)) buyMap.set(r.item_id, []);
    buyMap.get(r.item_id)!.push({ price_cents: r.price_cents, vendor_name: r.vendor_name });
  }
  for (const v of buyMap.values()) v.sort((a, b) => a.price_cents - b.price_cents);

  return snapItems.map((snap) => {
    const app = snap.item_id ? appMap.get(snap.item_id) : undefined;
    const avg_cost_cents = snap.item_id ? (costMap.get(snap.item_id) ?? snap.avg_cost_cents_snap) : snap.avg_cost_cents_snap;

    let suggestedCents: number | null = null;
    if (snap.item_id) {
      const t = testerMap.get(snap.item_id);
      const bk = brkMap.get(snap.item_id) ?? null;
      const bv = bvendMap.get(snap.item_id) ?? null;
      const ac = avg_cost_cents != null ? String(avg_cost_cents) : null;
      const ownFixed = (bk ?? []).some((b) => Number(b.min_qty) <= 1);
      if (t?.is_tester && t.regular_item_id && !ownFixed) {
        const regBk = brkMap.get(t.regular_item_id) ?? null;
        const regBv = bvendMap.get(t.regular_item_id) ?? null;
        const regAc = costMap.get(t.regular_item_id);
        const reg = ownPriceCents(level, regBk, regAc != null ? String(regAc) : null, regBv, 1);
        if (reg) suggestedCents = Math.round((reg * Number(level.tester_pct)) / 100);
      }
      if (suggestedCents == null) suggestedCents = ownPriceCents(level, bk, ac, bv, 1);
    }

    const buy = snap.item_id ? (buyMap.get(snap.item_id) ?? []) : [];
    const { tab, kind } = itemKind(app?.flags ?? null, app?.gender ?? null, app?.display_name ?? snap.product_name);

    return {
      item_id: snap.item_id,
      item_number: snap.item_number,
      display_name: app?.display_name ?? snap.product_name,
      brand: app?.brand ?? snap.brand ?? "",
      gender: app?.gender ?? null,
      size_ml: app?.size_ml ?? null,
      conc: app?.conc ?? null,
      upc: snap.item_id ? (upcMap.get(snap.item_id) ?? null) : null,
      flags: app?.flags ?? null,
      category: app?.category ?? null,
      qty_all: snap.qty_all, qty_008: snap.qty_008, on_order: snap.on_order,
      last_received: snap.last_received,
      last_cost_cents: snap.purchase_price_cents,
      avg_cost_cents,
      original_list_cents: snap.sales_price_cents,
      price_10_cents: snap.price_10_cents,
      offer_price_cents: snap.item_id ? (offerMap.get(snap.item_id) ?? null) : null,
      suggested_price_cents: suggestedCents,
      laredo_esp: snap.item_id ? (laredoEspMap.get(snap.item_id) ?? null) : null,
      laredo_son: snap.item_id ? (laredoSonMap.get(snap.item_id) ?? null) : null,
      laredo_bwy: snap.item_id ? (laredoBwyMap.get(snap.item_id) ?? null) : null,
      buy_low1: buy[0]?.price_cents ?? null, buy_low1_vendor: buy[0]?.vendor_name ?? null,
      buy_low2: buy[1]?.price_cents ?? null, buy_low2_vendor: buy[1]?.vendor_name ?? null,
      buy_vendor_count: buy.length,
      kind, tab,
    };
  });
}

// ── workbook builder ─────────────────────────────────────────────────────────

export const TAB_NAMES = [
  "Summary",
  "Perfumes & body",
  "Accessories & other",
  "Nov vs Dec 008 Laredo",
  "Nov vs Dec summary",
  "Inventory status",
  "Price book",
  "Vendor tiers",
  "Families",
] as const;

function addItemSheet(wb: ExcelJS.Workbook, name: string, tabRows: AllReportsRow[]) {
  const ws = wb.addWorksheet(name);

  // Header row  — 38 cols (AMENDED 2: margin right after each price)
  const hdr = ws.addRow([...TAB2_COLS]);
  hdr.font = { bold: true };
  // Band header fills by group: qty 9-11 | cost 12-14 | price+margin 15-22 | laredo 23-29 | vendor 30-38
  const bandOf = (col: number) => {
    if (col >= 9 && col <= 11) return FILL.qty;
    if (col >= 12 && col <= 14) return FILL.cost;
    if (col >= 15 && col <= 22) return FILL.price;  // price+margin interleaved
    if (col >= 23 && col <= 29) return FILL.laredo;
    if (col >= 30 && col <= 38) return FILL.vendor;
    return null;
  };
  for (let c = 1; c <= TAB2_COLS.length; c++) {
    const f = bandOf(c); if (f) hdr.getCell(c).fill = f;
  }

  // Sort: Kind order then brand then item
  const sorted = [...tabRows].sort((a, b) => {
    const ko = KIND_ORDER.indexOf(a.kind as ItemKind) - KIND_ORDER.indexOf(b.kind as ItemKind);
    if (ko !== 0) return ko;
    return (a.brand ?? "").localeCompare(b.brand ?? "") || (a.display_name ?? "").localeCompare(b.display_name ?? "");
  });

  for (const r of sorted) {
    const lowestLaredo = Math.min(...[r.laredo_esp, r.laredo_son, r.laredo_bwy].filter((x): x is number => x != null));
    const lowestLaredoIs = lowestLaredo === Infinity ? null
      : lowestLaredo === r.laredo_esp ? LAREDO_ESP : lowestLaredo === r.laredo_son ? LAREDO_SON : LAREDO_BWY;
    const lowestLaredoCents = lowestLaredo === Infinity ? null : lowestLaredo;
    const bestPrice = lowestLaredoCents != null && r.offer_price_cents != null
      ? Math.min(r.offer_price_cents, lowestLaredoCents)
      : (r.offer_price_cents ?? lowestLaredoCents);

    // margin at match = (new list − avg cost) / new list when we match the Laredo price
    const marginAtMatch = lowestLaredoCents != null && r.avg_cost_cents != null
      ? margin(lowestLaredoCents, r.avg_cost_cents) : null;
    const row = ws.addRow([
      r.kind,                                           // 1
      r.brand,                                          // 2
      r.display_name,                                   // 3
      r.item_number,                                    // 4
      r.upc ?? "",                                      // 5
      r.size_ml,                                        // 6
      r.conc ?? "",                                     // 7
      r.gender ?? "",                                   // 8
      r.qty_all,                                        // 9
      r.qty_008 || null,                                // 10
      r.on_order || null,                               // 11
      r.last_received,                                  // 12
      dollars(r.last_cost_cents),                       // 13
      dollars(r.avg_cost_cents),                        // 14
      dollars(r.original_list_cents),                   // 15
      margin(r.original_list_cents, r.avg_cost_cents),  // 16
      dollars(r.price_10_cents),                        // 17
      margin(r.price_10_cents, r.avg_cost_cents),       // 18
      dollars(r.offer_price_cents),                     // 19
      margin(r.offer_price_cents, r.avg_cost_cents),    // 20
      dollars(r.suggested_price_cents),                 // 21
      margin(r.suggested_price_cents, r.avg_cost_cents),// 22
      dollars(r.laredo_esp),                            // 23
      dollars(r.laredo_son),                            // 24
      dollars(r.laredo_bwy),                            // 25
      dollars(lowestLaredoCents),                       // 26
      lowestLaredoIs ?? "",                             // 27
      marginAtMatch,                                    // 28
      dollars(bestPrice),                               // 29
      dollars(r.buy_low1),                              // 30
      margin(r.buy_low1, r.avg_cost_cents),             // 31
      r.buy_low1_vendor ?? "",                          // 32
      dollars(r.buy_low2),                              // 33
      margin(r.buy_low2, r.avg_cost_cents),             // 34
      r.buy_low2_vendor ?? "",                          // 35
      r.buy_vendor_count || null,                       // 36
      r.item_id ?? "",                                  // 37
    ]);

    // Colour cells: green = cheapest of Esp/Son/Bwy/our new list; red = our new list when any Laredo cheaper
    // Cols: 23=Esp, 24=Son, 25=Bwy, 19=new list
    const priceComps: Array<{ col: number; cents: number | null }> = [
      { col: 23, cents: r.laredo_esp },
      { col: 24, cents: r.laredo_son },
      { col: 25, cents: r.laredo_bwy },
      { col: 19, cents: r.offer_price_cents },
    ];
    const filled = priceComps.filter((p) => p.cents != null);
    if (filled.length > 0) {
      const minCents = Math.min(...filled.map((p) => p.cents!));
      for (const p of priceComps) {
        if (p.cents != null && p.cents === minCents) row.getCell(p.col).fill = FILL.green;
      }
      if (r.offer_price_cents != null && lowestLaredoCents != null && lowestLaredoCents < r.offer_price_cents) {
        row.getCell(19).fill = FILL.red;
      }
    }
    // Red text on margin cells below 0
    for (const mc of [16, 18, 20, 22, 28, 31, 34]) {
      const v = row.getCell(mc).value;
      if (typeof v === "number" && v < 0) row.getCell(mc).font = { color: { argb: "FFFF0000" } };
    }
  }

  // Money columns (13-17, 19, 21, 23-26, 29-30, 33)
  for (const c of [13, 14, 15, 17, 19, 21, 23, 24, 25, 26, 29, 30, 33]) ws.getColumn(c).numFmt = MONEY;
  // Percent columns (16, 18, 20, 22, 28, 31, 34)
  for (const c of [16, 18, 20, 22, 28, 31, 34]) ws.getColumn(c).numFmt = PCT;
  // Date column (12)
  ws.getColumn(12).numFmt = "mm/dd/yyyy";

  // Column widths
  const widths: Record<number, number> = { 1: 18, 2: 16, 3: 46, 4: 14, 5: 14, 7: 7, 8: 7, 32: 28, 35: 28, 37: 38 };
  for (const [col, w] of Object.entries(widths)) ws.getColumn(Number(col)).width = w;

  ws.autoFilter = { from: "A1", to: { row: 1, column: TAB2_COLS.length } };
  ws.views = [{ state: "frozen", xSplit: 3, ySplit: 1 }]; // freeze at D2
}

export async function buildAllReportsWorkbook(c: pg.PoolClient): Promise<Buffer> {
  const [rows, invStatus, priceBk, tiers, fams] = await Promise.all([
    allReportsRowsFull(c),
    inventoryStatus(c, reportFilter.parse({})),
    priceBook(c, { level_id: WHOLESALE_LEVEL_ID, zero: false, active_only: true }),
    vendorPriceTiers(c, tierQuery.parse({})),
    familyReport(c, { active_only: true }),
  ]);

  const wb = new ExcelJS.Workbook();

  // ── Tab 1: Summary ──────────────────────────────────────────────────────────
  const sumWs = wb.addWorksheet("Summary");
  sumWs.getRow(1).values = ["TIO Perfumes — items on hand", "", "", "", "", "", new Date().toISOString().slice(0, 10)];
  sumWs.getRow(1).font = { bold: true, size: 13 };
  sumWs.addRow([]);
  const sumHdr = sumWs.addRow(["Kind", "Tab", "Items", "Units (all)", "Units 008", "Value at avg cost", "New list", "Suggested", "With Laredo", "2+ vendors"]);
  sumHdr.font = { bold: true };

  const fragRows = rows.filter((r) => r.tab === "frag");
  const accRows = rows.filter((r) => r.tab === "acc");

  for (const [tabName, tabRows] of [["Perfumes & body", fragRows], ["Accessories & other", accRows]] as const) {
    const byKind = new Map<string, typeof rows>();
    for (const r of tabRows) {
      const k = r.kind as string;
      if (!byKind.has(k)) byKind.set(k, []);
      byKind.get(k)!.push(r);
    }
    const orderedKinds: string[] = KIND_ORDER.filter((k) => byKind.has(k));
    if (byKind.has("GWP/Various")) orderedKinds.push("GWP/Various");

    for (const kind of orderedKinds) {
      const kr = byKind.get(kind) ?? [];
      const valCents = kr.reduce((s, r) => s + r.qty_all * (r.avg_cost_cents ?? 0), 0);
      sumWs.addRow([
        kind, tabName, kr.length, kr.reduce((s, r) => s + r.qty_all, 0), kr.reduce((s, r) => s + r.qty_008, 0),
        dollars(valCents), kr.filter((r) => r.offer_price_cents != null).length,
        kr.filter((r) => r.suggested_price_cents != null).length,
        kr.filter((r) => r.laredo_esp != null || r.laredo_son != null || r.laredo_bwy != null).length,
        kr.filter((r) => r.buy_vendor_count >= 2).length,
      ]);
    }
    const totRow = sumWs.addRow([
      "TOTAL", tabName, tabRows.length,
      tabRows.reduce((s, r) => s + r.qty_all, 0), tabRows.reduce((s, r) => s + r.qty_008, 0),
      dollars(tabRows.reduce((s, r) => s + r.qty_all * (r.avg_cost_cents ?? 0), 0)),
    ]);
    totRow.font = { bold: true };
  }

  sumWs.getColumn(1).width = 24; sumWs.getColumn(2).width = 22;
  for (let i = 3; i <= 10; i++) sumWs.getColumn(i).width = 13;
  sumWs.getColumn(6).numFmt = MONEY;

  // ── Tabs 2 & 3: Perfumes & body / Accessories & other ──────────────────────
  addItemSheet(wb, "Perfumes & body", fragRows);
  addItemSheet(wb, "Accessories & other", accRows);

  // ── Tab 4: Nov vs Dec 008 Laredo ────────────────────────────────────────────
  const ndWs = wb.addWorksheet("Nov vs Dec 008 Laredo");
  ndWs.addRow(["Item #", "Description", "Brand", "Nov qty 008", "Dec qty 008", "Status"]);
  ndWs.getRow(1).font = { bold: true };

  const prevSnap = (await c.query<{ id: string; as_of: string; label: string }>(
    `SELECT id, as_of::text, label FROM perfume.inventory_snapshots
      WHERE voided_at IS NULL AND NOT is_current
      ORDER BY as_of DESC LIMIT 1`)).rows[0];

  if (prevSnap) {
    const decLines = (await c.query<{ item_number: string; product_name: string; brand: string | null; qty_008: number }>(
      `WITH snap AS (SELECT id FROM perfume.inventory_snapshots WHERE is_current AND voided_at IS NULL LIMIT 1)
       SELECT sl.item_number, sl.product_name, MAX(sl.brand) AS brand,
              COALESCE(SUM(sl.qty) FILTER (WHERE sl.site = '008'), 0)::float8 AS qty_008
         FROM perfume.inventory_snapshot_lines sl JOIN snap ON sl.snapshot_id = snap.id
        GROUP BY sl.item_number, sl.product_name`)).rows;
    const novLines = (await c.query<{ item_number: string; qty_008: number }>(
      `SELECT sl.item_number, COALESCE(SUM(sl.qty) FILTER (WHERE sl.site = '008'), 0)::float8 AS qty_008
         FROM perfume.inventory_snapshot_lines sl WHERE sl.snapshot_id = $1
        GROUP BY sl.item_number`, [prevSnap.id])).rows;
    const novMap = new Map(novLines.map((r) => [r.item_number, r.qty_008]));
    const decMap = new Map(decLines.map((r) => [r.item_number, r]));
    const allNums = new Set([...novMap.keys(), ...decMap.keys()]);
    for (const num of allNums) {
      const dec = decMap.get(num);
      const novQty = novMap.get(num) ?? 0;
      const decQty = dec?.qty_008 ?? 0;
      const status = !novMap.has(num) ? `Not on ${prevSnap.as_of} list`
        : !decMap.has(num) ? `Not on current list`
        : "On both";
      ndWs.addRow([num, dec?.product_name ?? "", dec?.brand ?? "", novQty || null, decQty || null, status]);
    }
    ndWs.addRow([`Nov (${prevSnap.as_of}) vs Dec (current) — ${allNums.size.toLocaleString()} items`]);
    (ndWs.lastRow!).font = { bold: true };
  } else {
    ndWs.addRow(["No previous snapshot found"]);
  }
  ndWs.getColumn(2).width = 46; ndWs.getColumn(1).width = 14; ndWs.getColumn(6).width = 28;
  ndWs.views = [{ state: "frozen", ySplit: 1 }];

  // ── Tab 5: Nov vs Dec summary ───────────────────────────────────────────────
  const ndSumWs = wb.addWorksheet("Nov vs Dec summary");
  ndSumWs.addRow(["Status", "Items", "Nov units 008", "Dec units 008"]);
  ndSumWs.getRow(1).font = { bold: true };

  if (prevSnap) {
    const ndData = ndWs.getRows(2, ndWs.lastRow!.number - 2) ?? [];
    const counts = new Map<string, { items: number; nov: number; dec: number }>();
    for (const row of ndData) {
      const status = row.getCell(6).value as string;
      const nov = Number(row.getCell(4).value ?? 0);
      const dec = Number(row.getCell(5).value ?? 0);
      if (!status || !status.includes(" ")) continue;
      if (!counts.has(status)) counts.set(status, { items: 0, nov: 0, dec: 0 });
      const e = counts.get(status)!;
      e.items++; e.nov += nov; e.dec += dec;
    }
    for (const [s, v] of counts) ndSumWs.addRow([s, v.items, v.nov || null, v.dec || null]);
    ndSumWs.addRow([`Owner rule: an item on only one list = "Not on the [date] list" — never sold.`]);
    (ndSumWs.lastRow!).font = { italic: true };
  } else {
    ndSumWs.addRow(["No previous snapshot"]);
  }
  ndSumWs.getColumn(1).width = 36; ndSumWs.views = [{ state: "frozen", ySplit: 1 }];

  // ── Tab 6: Inventory status ─────────────────────────────────────────────────
  const invWs = wb.addWorksheet("Inventory status");
  invWs.addRow(["TIO code", "POS code", "Item", "Family", "On hand", "Avg cost", "Value"]);
  invWs.getRow(1).font = { bold: true };
  for (const r of invStatus.rows) {
    invWs.addRow([r.tio_code ?? "", r.pos_code ?? "", r.display_name, r.family ?? "", r.on_hand, dollars(r.avg_cost_cents), dollars(r.value_cents)]);
  }
  const invTot = invWs.addRow(["", "", `Total — ${invStatus.total.items.toLocaleString()} items`, "", invStatus.total.on_hand, "", dollars(invStatus.total.value_cents)]);
  invTot.font = { bold: true };
  invWs.getColumn(6).numFmt = MONEY; invWs.getColumn(7).numFmt = MONEY;
  invWs.getColumn(3).width = 56; invWs.getColumn(4).width = 24;
  invWs.views = [{ state: "frozen", ySplit: 1 }];

  // ── Tab 7: Price book ───────────────────────────────────────────────────────
  const pbWs = wb.addWorksheet("Price book");
  pbWs.addRow(["TIO code", "POS code", "UPC", "Item", "Family", "On hand", `${priceBk.level.name} price`, "Special price", "Minimum price"]);
  pbWs.getRow(1).font = { bold: true };
  for (const r of priceBk.rows) {
    pbWs.addRow([r.tio_code ?? "", r.pos_code ?? "", r.upc ?? "", r.display_name, r.family ?? "", r.on_hand, dollars(r.price_cents), dollars(r.special_price_cents), dollars(r.min_price_cents)]);
  }
  const pbTot = pbWs.addRow(["", "", "", `Total — ${priceBk.total.items.toLocaleString()} items, ${priceBk.total.priced.toLocaleString()} priced`]);
  pbTot.font = { bold: true };
  pbWs.getColumn(7).numFmt = MONEY; pbWs.getColumn(8).numFmt = MONEY; pbWs.getColumn(9).numFmt = MONEY;
  pbWs.getColumn(4).width = 56; pbWs.getColumn(5).width = 24;
  pbWs.views = [{ state: "frozen", ySplit: 1 }];

  // ── Tab 8: Vendor tiers ─────────────────────────────────────────────────────
  const vtWs = wb.addWorksheet("Vendor tiers");
  vtWs.addRow(["Vendor", "Tier", "Price index % (100=median)", "Items compared", "Cheapest on %", "Most expensive on %"]);
  vtWs.getRow(1).font = { bold: true };
  for (const r of tiers.rows) {
    vtWs.addRow([r.vendor, r.tier, r.index_pct ?? "", r.items_compared, r.cheapest_pct ?? "", r.priciest_pct ?? ""]);
  }
  const vtTot = vtWs.addRow([`Total — ${tiers.total.vendors} vendors: ${tiers.total.low} low, ${tiers.total.medium} medium, ${tiers.total.high} high`]);
  vtTot.font = { bold: true };
  vtWs.getColumn(1).width = 46; vtWs.views = [{ state: "frozen", ySplit: 1 }];

  // ── Tab 9: Families ─────────────────────────────────────────────────────────
  const famWs = wb.addWorksheet("Families");
  famWs.addRow(["Family", "Brand", "Items", "Items on hand", "Units on hand", "Value"]);
  famWs.getRow(1).font = { bold: true };
  for (const r of fams.rows) {
    famWs.addRow([r.family, r.brand ?? "", r.items, r.items_on_hand, r.on_hand, dollars(r.value_cents)]);
  }
  const famTot = famWs.addRow([`Total — ${fams.total.families.toLocaleString()} families`, "", fams.total.items, fams.total.items_on_hand, fams.total.on_hand, dollars(fams.total.value_cents)]);
  famTot.font = { bold: true };
  famWs.getColumn(6).numFmt = MONEY;
  famWs.getColumn(1).width = 34; famWs.getColumn(2).width = 22;
  famWs.views = [{ state: "frozen", ySplit: 1 }];

  return Buffer.from(await wb.xlsx.writeBuffer());
}
