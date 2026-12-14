/**
 * ALL-REPORTS WORKBOOK (R100.1 AMENDED 2 + R101.3 — 2026-12-10)
 * GET /api/v1/perfume/reports/all-reports/export.xlsx
 * 9 tabs: Summary, Perfumes & body, Accessories & other, Nov vs Dec 008 Laredo, Nov vs Dec summary,
 *         Inventory status, Price book, Vendor tiers, Families
 * Read-only. No writes. Suggested price from market-price engine (suggestPrice).
 * L.132: sales_low / sales_last come from perfume.hk_sales_lines by HK item number.
 */
import { isFragranceLine } from "./inventory-home.service.js";
import type pg from "pg";
import ExcelJS from "exceljs";
import { MIN_COST_CENTS } from "./accounts.service.js";
import { tierQuery, vendorPriceTiers } from "./reports.service.js";
import { exwLabel, exwTariffCents, isLaredoOutlier, isListNameExpired, landedCents, suggestPrice, type MarketInputs } from "./market-price.js";
import { addDeskReportTabs, DESK_REPORT_TABS } from "./desk-report-tabs.js";
import { addMyListTabs } from "./all-reports-mylist-tabs.js";
import { addConditionsSheet, ALL_REPORT_TABS, hasItemConditions, hkNumberFacts, keepItem, NO_CONDITIONS, wantTab, type AllReportsOptions } from "./all-reports-conditions.js";

export const WHOLESALE_LEVEL_ID = "12d3f375-7fcc-4907-9d4c-f99c5003e4ff";

const MONEY = '"$"#,##0.00';
const PCT = "0.0%";
const dollars = (c: number | null | undefined) => (c == null ? null : Number(c) / 100);
const margin = (price: number | null | undefined, cost: number | null | undefined): number | null => {
  if (!price || !cost || price <= 0) return null;
  return (price - cost) / price;
};

// ── fills ─────────────────────────────────────────────────────────────────────
const FILL = {
  qty:     { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFBDD7EE" } },
  cost:    { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFCE4D6" } },
  price:   { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFFEB9C" } },
  engine:  { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFE8D5F5" } }, // suggested block
  laredo:  { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFC6EFCE" } },
  vendor:  { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFD9D9D9" } },
  green:   { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FF92D050" } },
  redFill: { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFFC7CE" } },
  orange:  { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFFC000" } }, // STOPPED AT COST
  yellow:  { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFFFF00" } }, // LAREDO HIGHER
  grey:    { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFD9D9D9" } }, // VENDOR BELOW
  needsPrice: { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFF0000" } }, // NEEDS PRICE
  exw:     { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFF8CBAD" } }, // L.120 vendor outside the US (EXW)
};
/** L.120: "<vendor> · EXW <COUNTRY>" for a vendor outside the US, the vendor name alone for a US vendor. */
const vendorCell = (name: string | null, exw: string | null): string => (name ? (exw ? `${name} · ${exwLabel(exw)}` : name) : "");

// ── kind classification ───────────────────────────────────────────────────────
export type ItemKind =
  | "Perfume Men" | "Perfume Women" | "Unisex"
  | "Tester Men" | "Tester Women" | "Tester Unisex"
  | "Sets" | "Body spray" | "Body lotion" | "Mini" | "Other body";

const KIND_ORDER: ItemKind[] = [
  "Perfume Men", "Perfume Women", "Unisex",
  "Tester Men", "Tester Women", "Tester Unisex",
  "Sets", "Body spray", "Body lotion", "Mini", "Other body",
];

// R101.3: replace "Suggested"+"Margin sug" with 6 engine cols (41 total)
export const TAB2_COLS = [
  "Kind", "Brand", "Description", "HK item #", "UPC", "Size", "Type", "Gender",   // 1-8
  "Qty all", "Qty 008", "On order",                                                  // 9-11
  "Last received", "Last cost", "Avg cost",                                          // 12-14
  "Original list", "Margin orig",                                                    // 15-16
  "Price 10", "Margin P10",                                                          // 17-18
  "New list", "Margin new",                                                          // 19-20
  "Sug cash", "Margin sug", "Sug credit", "How suggested", "Confidence", "Flags",   // 21-26 (engine)
  "Laredo Esperanza", "Laredo Sonia", "Laredo Broadway",                             // 27-29
  "Lowest Laredo", "Lowest Laredo is", "Margin match", "Best price",                // 30-33
  // L.120 (owner 12-11 11:45 CT): an EXW vendor's offer as listed, then +10% tariff, then est. landed (+$1 freight, up to $0.25);
  // vendors rank by landed price, the vendor cell reads "<vendor> · EXW <COUNTRY>" and the EXW cells are highlighted.
  "Lowest price", "Tariff 10%", "Est. landed", "Margin low", "Lowest vendor",       // 34-38
  "2nd price", "Tariff 10% (2nd)", "Est. landed (2nd)", "Margin 2nd", "2nd vendor", // 39-43
  "# vendors", "App item",                                                           // 44-45
] as const;

function itemKind(
  flags: string[] | null,
  gender: string | null,
  displayName: string,
  hkCategory: string | null,
  conc: string | null,
  sizeMl: number | null,
): { tab: "frag" | "acc"; kind: ItemKind | "GWP/Various" } {
  const f = new Set(flags ?? []);
  const cat = (hkCategory ?? "").toUpperCase().trim();

  // R102.1f: GWP/GWPS + has size in ml (size_ml > 0) → Perfumes; GWP + no size → Accessories
  // Replaces R102.1e conc-based split (444/445 tested on live export; 1 exception logged in OUTBOX).
  const catIsGwp = cat.startsWith("GIFT WITH PURCHASE") || cat === "GWPS" || cat.startsWith("GWPS ");
  if (catIsGwp && !(sizeMl != null && sizeMl > 0)) return { tab: "acc", kind: "GWP/Various" };

  // KIDS/SETS/SKIN CARE SETS (and GWP+frag) must stay in Perfumes even if desk has VARIOUS flag
  const catForceFrag = catIsGwp || cat.startsWith("KIDS") || cat.startsWith("SETS") || cat === "SKIN CARE SETS";
  if (f.has("VARIOUS") && !catForceFrag) return { tab: "acc", kind: "GWP/Various" };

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

// ── row type ──────────────────────────────────────────────────────────────────
export type AllReportsRow = {
  item_id: string | null; item_number: string; display_name: string; brand: string;
  gender: string | null; size_ml: number | null; conc: string | null; upc: string | null;
  flags: string[] | null; category: string | null; hk_category: string | null;
  qty_all: number; qty_008: number; on_order: number;
  last_received: Date | null;
  last_cost_cents: number | null; avg_cost_cents: number | null;
  original_list_cents: number | null; price_10_cents: number | null;
  offer_price_cents: number | null;
  // engine output (R101.3)
  sug_cash_cents: number | null; sug_credit_cents: number | null;
  sug_rule: string; sug_reason: string; sug_confidence: string; sug_flags: string[];
  laredo_esp: number | null; laredo_son: number | null; laredo_bwy: number | null; laredo_omn: number | null;
  // B1/B9 109.3: fromRegular = Laredo price came from regular bottle (tester fallback); checkLink = outlier warning.
  laredo_esp_regular: boolean; laredo_son_regular: boolean; laredo_bwy_regular: boolean; laredo_omn_regular: boolean;
  laredo_esp_check_link: string | null; laredo_son_check_link: string | null; laredo_bwy_check_link: string | null; laredo_omn_check_link: string | null;
  aging_days_008: number | null;
  buy_low1: number | null; buy_low1_vendor: string | null; buy_low1_exw: string | null; buy_low1_landed: number | null;
  buy_low2: number | null; buy_low2_vendor: string | null; buy_low2_exw: string | null; buy_low2_landed: number | null;
  buy_vendor_count: number;
  kind: ItemKind | "GWP/Various"; tab: "frag" | "acc";
  // L.165: exact value at HK average cost (sum of each HK line's units × its cost) when several HK numbers are one item.
  value_cents?: number;
  // L.165: the engine inputs this row was priced with — re-run once for the whole item when its HK lines are combined.
  inputs?: MarketInputs;
};

/** L.165 (independent verifier RUN2 N1–N3): one item carried under 2+ HK numbers is ONE row with
 *  - value = Σ(units × that line's HK avg cost) exactly (HK treats a blank cost as $0, so the value ties to HK to the cent);
 *  - avg cost = value ÷ all units (no line left out of the units, rounded only for display);
 *  - my list = the lowest of the item's offer rows (same rule as pricing/suggested and the testers file);
 *  - the engine re-run once with that cost, list, the lowest sale and the item's Price 10 — so the price is never under the item's cost.
 *  `weight` picks the units the row reports (all warehouses, or 008 for the Laredo tab). */
export function combineItemLines(lines: AllReportsRow[], weight: (l: AllReportsRow) => number): AllReportsRow {
  const byW = [...lines].sort((a, b) => weight(b) - weight(a));
  const main = byW[0]!;
  const units = lines.reduce((t, l) => t + weight(l), 0);
  const anyCost = lines.some((l) => l.avg_cost_cents != null);
  const value = lines.reduce((t, l) => t + weight(l) * (l.avg_cost_cents ?? 0), 0);
  const avg = anyCost && units > 0 ? Math.round(value / units) : anyCost ? main.avg_cost_cents : null;
  const offers = lines.map((l) => l.offer_price_cents).filter((n): n is number => n != null);
  const offer = offers.length ? Math.min(...offers) : null;
  const rec = lines.map((l) => l.last_received).filter((d): d is Date => d != null).sort((a, b) => +b - +a)[0] ?? null;
  const recLine = lines.find((l) => l.last_received != null && rec != null && +l.last_received === +rec);
  const ages = lines.map((l) => l.aging_days_008).filter((n): n is number => n != null);
  const out: AllReportsRow = { ...main, item_number: byW.map((l) => l.item_number).join(" / "),
    avg_cost_cents: avg, value_cents: value, offer_price_cents: offer,
    last_cost_cents: recLine?.last_cost_cents ?? main.last_cost_cents,
    last_received: rec, aging_days_008: ages.length ? Math.min(...ages) : null,
    price_10_cents: main.price_10_cents ?? lines.map((l) => l.price_10_cents).find((n) => n != null) ?? null,
    upc: lines.map((l) => l.upc).find((u) => u) ?? null };
  if (main.inputs) {
    const lows = lines.map((l) => l.inputs?.sales_low_cents).filter((n): n is number => n != null);
    const inputs: MarketInputs = { ...main.inputs, avg_cost_cents: avg, my_list_cents: offer,
      sales_low_cents: lows.length ? Math.min(...lows) : null,
      price10_cents: main.inputs.price10_cents ?? lines.map((l) => l.inputs?.price10_cents).find((n) => n != null) ?? null };
    const sug = suggestPrice(inputs);
    Object.assign(out, { inputs, sug_cash_cents: sug.cash_cents, sug_credit_cents: sug.credit_cents, sug_rule: sug.rule,
      sug_reason: sug.reason, sug_confidence: sug.confidence, sug_flags: sug.flags });
  }
  return out;
}

/** Value at HK average cost of a report row (exact for combined rows). */
export const rowValueCents = (r: AllReportsRow, units = r.qty_all) => r.value_cents ?? units * (r.avg_cost_cents ?? 0);

const LAREDO_ESP = "La Esperanza Fragrances (Clasica / Versailles - Vikram)";
const LAREDO_SON = "Sonia";
const LAREDO_BWY = "Broadway (wholesale competition)";
// L.155 (owner 12-12 14:04 CT: "the competition in laredo, esperanza, broadway, omni, sonia").
const LAREDO_OMN = "Omni (wholesale competition)";

export async function allReportsRows(c: pg.PoolClient): Promise<AllReportsRow[]> {
  // 1. Current snapshot — all items on hand, one row per item
  const snapItems = (await c.query<{
    item_id: string | null; item_number: string; product_name: string; brand: string | null;
    qty_all: number; qty_008: number; on_order: number; last_received: Date | null;
    purchase_price_cents: number | null; avg_cost_cents_snap: number | null;
    sales_price_cents: number | null; price_10_cents: number | null;
    hk_category: string | null; aging_days_008: number | null;
  }>(`
    WITH snap AS (
      SELECT id FROM perfume.inventory_snapshots WHERE voided_at IS NULL ORDER BY as_of DESC, imported_at DESC LIMIT 1)
    SELECT
      sl.item_id::text,
      sl.item_number,
      sl.product_name,
      MAX(sl.brand) AS brand,
      SUM(sl.qty)::float8 AS qty_all,
      COALESCE(SUM(sl.qty) FILTER (WHERE sl.site = '008'), 0)::float8 AS qty_008,
      COALESCE(MAX(sl.on_order_qty), 0)::float8 AS on_order,
      GREATEST(
        MAX(sl.last_received_date) FILTER (WHERE sl.site = '008'),
        (SELECT MAX(sm.moved_at)::date FROM perfume.stock_moves sm WHERE sm.item_id = sl.item_id AND sm.kind = 'receipt')
      ) AS last_received,
      MAX(sl.purchase_price_cents)::int AS purchase_price_cents,
      MAX(sl.avg_cost_cents)::int AS avg_cost_cents_snap,
      MAX(sl.sales_price_cents)::int AS sales_price_cents,
      MAX(sl.price_10_cents)::int AS price_10_cents,
      MAX(sl.category) AS hk_category,
      MAX(sl.aging_days) FILTER (WHERE sl.site = '008')::int AS aging_days_008
    FROM perfume.inventory_snapshot_lines sl
    JOIN snap ON sl.snapshot_id = snap.id
    WHERE ${isFragranceLine("sl")}
    GROUP BY sl.item_id, sl.item_number, sl.product_name
    HAVING SUM(sl.qty) > 0`)).rows;

  if (!snapItems.length) return [];
  const itemIds = snapItems.map((r) => r.item_id).filter((id): id is string => id != null);

  // 2. App items
  const appItems = itemIds.length ? (await c.query<{
    id: string; display_name: string; brand: string; gender: string | null;
    size_ml: number | null; conc: string | null; flags: string[] | null; category: string | null;
    regular_item_id: string | null;
  }>(`SELECT id::text, display_name, brand, gender, size_ml::float8, conc, flags, category, regular_item_id::text
       FROM perfume.items WHERE id = ANY($1::uuid[])`, [itemIds])).rows : [];
  const appMap = new Map(appItems.map((r) => [r.id, r]));

  // 3. UPCs
  const upcs = itemIds.length ? (await c.query<{ item_id: string; upc: string }>(
    `SELECT item_id::text, min(upc) AS upc FROM perfume.item_upcs WHERE item_id = ANY($1::uuid[]) GROUP BY item_id`,
    [itemIds])).rows : [];
  const upcMap = new Map(upcs.map((r) => [r.item_id, r.upc]));

  // 4. Offer list prices (New list / my_list)
  // L.147: one rule for "my list" across every reader — the LOWEST price on my offer list (loader, desk, testers file all read ASC;
  // this export alone read DESC). Measured 12-12: 10 items carry two offer rows at two prices (e.g. Malul Ocean Noir $52 / $39).
  // The export is one row per HK line, so the offer row whose SKU is that HK number wins first (111198 → $52, 109560 → $39).
  const offerRows = itemIds.length ? (await c.query<{ item_id: string; sku: string | null; price_cents: number }>(
    `SELECT r.item_id::text, NULLIF(btrim(r.sku), '') AS sku, r.price_cents
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL AND v.kind = 'offer' AND v.archived_at IS NULL
        AND r.price_cents > 0`,
    [itemIds])).rows : [];
  // L.149: the item's Price 10 (same rule as the app, L.148: 008 with stock first, else any line of the item) — used by the engine when
  // this HK line carries none (e.g. CK One Summer tester HK 39776, the line at 008: file said NEEDS, app $15.00). The Price 10 column
  // still shows the line's own value.
  const itemP10 = itemIds.length ? (await c.query<{ item_id: string; price10: number }>(
    `SELECT l.item_id::text,
            COALESCE(min(l.price_10_cents) FILTER (WHERE l.site = '008' AND l.qty > 0), min(l.price_10_cents))::int AS price10
       FROM perfume.inventory_snapshot_lines l
       JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id AND s.is_current AND s.voided_at IS NULL
      WHERE l.item_id = ANY($1::uuid[]) AND l.price_10_cents > 0
      GROUP BY l.item_id`,
    [itemIds])).rows : [];
  const itemP10Map = new Map(itemP10.map((r) => [r.item_id, r.price10]));
  const offerMap = new Map<string, number>();
  const offerBySku = new Map<string, number>();
  for (const r of offerRows) {
    const cur = offerMap.get(r.item_id); if (cur == null || r.price_cents < cur) offerMap.set(r.item_id, r.price_cents);
    if (r.sku) { const k = `${r.item_id}|${r.sku}`; const cs = offerBySku.get(k); if (cs == null || r.price_cents < cs) offerBySku.set(k, r.price_cents); }
  }

  // 4b. Regular item offer prices (for tester T3 rule)
  const regularIds = [...new Set(appItems.map((r) => r.regular_item_id).filter((id): id is string => id != null))];
  const regularOffers = regularIds.length ? (await c.query<{ item_id: string; price_cents: number }>(
    `SELECT DISTINCT ON (r.item_id) r.item_id::text, r.price_cents
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL AND v.kind = 'offer' AND v.archived_at IS NULL
      ORDER BY r.item_id, r.price_cents ASC`,
    [regularIds])).rows : [];
  const regularOfferMap = new Map(regularOffers.map((r) => [r.item_id, r.price_cents]));

  // 5. Laredo competitor prices; B7: also fetch l.label to detect expired lists (thru/until/valid to <date>).
  const laredoPrices = itemIds.length ? (await c.query<{ item_id: string; vendor_name: string; price_cents: number; list_label: string | null }>(
    `SELECT DISTINCT ON (r.item_id, v.name) r.item_id::text, v.name AS vendor_name, r.price_cents, l.label AS list_label
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL AND v.kind = 'sell'
        AND v.name IN ($2, $3, $4, $5) AND v.archived_at IS NULL AND r.price_cents > 0
      ORDER BY r.item_id, v.name, r.price_cents ASC`,
    [[...new Set([...itemIds, ...regularIds])], LAREDO_ESP, LAREDO_SON, LAREDO_BWY, LAREDO_OMN])).rows : [];
  const laredoEspMap = new Map<string, number>();
  const laredoSonMap = new Map<string, number>();
  const laredoBwyMap = new Map<string, number>();
  const laredoOmnMap = new Map<string, number>();
  for (const r of laredoPrices) {
    // B7: skip prices from an expired list (vendor name or label contains "thru <date>" / "until <date>").
    if (isListNameExpired(r.vendor_name) || isListNameExpired(r.list_label ?? "")) continue;
    if (r.vendor_name === LAREDO_ESP) laredoEspMap.set(r.item_id, r.price_cents);
    else if (r.vendor_name === LAREDO_SON) laredoSonMap.set(r.item_id, r.price_cents);
    else if (r.vendor_name === LAREDO_BWY) laredoBwyMap.set(r.item_id, r.price_cents);
    else if (r.vendor_name === LAREDO_OMN) laredoOmnMap.set(r.item_id, r.price_cents);
  }

  // 6. Buy vendor prices (lowest 2)
  const buyRows = itemIds.length ? (await c.query<{ item_id: string; price_cents: number; vendor_name: string; exw_country: string | null }>(
    `SELECT DISTINCT ON (r.item_id, l.vendor_id) r.item_id::text, r.price_cents::int, v.name AS vendor_name, v.exw_country
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL
        AND v.kind IN ('buy','both') AND v.archived_at IS NULL AND r.price_cents >= ${MIN_COST_CENTS}
      ORDER BY r.item_id, l.vendor_id, r.price_cents ASC`,
    [itemIds])).rows : [];
  const buyMap = new Map<string, Array<{ price_cents: number; vendor_name: string; exw_country: string | null; landed_cents: number }>>();
  for (const r of buyRows) {
    if (!buyMap.has(r.item_id)) buyMap.set(r.item_id, []);
    buyMap.get(r.item_id)!.push({ price_cents: r.price_cents, vendor_name: r.vendor_name, exw_country: r.exw_country ?? null,
      landed_cents: landedCents(r.price_cents, r.exw_country) });
  }
  // L.120: the cheapest vendor is the cheapest LANDED in Laredo — an EXW list is never cheapest on its ex-works price.
  for (const v of buyMap.values()) v.sort((a, b) => a.landed_cents - b.landed_cents || a.price_cents - b.price_cents);

  // L.132: own sales from Ricardo's HK invoiced lines (perfume.hk_sales_lines), keyed by the HK item number of the line.
  // Rule M3 (cheapest real sale ≥ $1) and T1 need them; they were hard-coded null ("loader not landed").
  const salesRows = (await c.query<{ item_number: string; sales_low: number | null; sales_last: number | null }>(
    `SELECT item_number,
            min(unit_price_cents) FILTER (WHERE unit_price_cents >= 100)::int AS sales_low,
            (array_agg(unit_price_cents ORDER BY ship_date DESC, unit_price_cents) FILTER (WHERE unit_price_cents >= 100))[1]::int AS sales_last
       FROM perfume.hk_sales_lines GROUP BY item_number`)).rows;
  const salesByNumber = new Map(salesRows.map((r) => [r.item_number, r]));

  // L.141 (owner 12-12 11:49 CT "yes"): a tester the Laredo store does not list is compared with the store's price for its REGULAR
  // bottle — the same rule the testers file uses (desk.testers.service.ts).
  // B1 (109.3): "(regular)" label when the tester fell back to the regular bottle's price.
  const larOf = (m: Map<string, number>, id: string | null, isTester: boolean, regularId: string | null): { cents: number | null; fromRegular: boolean } => {
    const direct = id ? (m.get(id) ?? null) : null;
    if (direct != null) return { cents: direct, fromRegular: false };
    if (isTester && regularId) {
      const reg = m.get(regularId) ?? null;
      if (reg != null) return { cents: reg, fromRegular: true };
    }
    return { cents: null, fromRegular: false };
  };

  // 7. Build rows
  return snapItems.map((snap) => {
    const app = snap.item_id ? appMap.get(snap.item_id) : undefined;
    // Avg cost = HK Cost (column 5 of snapshot line) — null stays null, never coerce to 0 (R102.1 D2)
    const avg_cost_cents = snap.avg_cost_cents_snap ?? null;
    const offer = snap.item_id ? (offerBySku.get(`${snap.item_id}|${snap.item_number}`) ?? offerMap.get(snap.item_id) ?? null) : null;
    const buy = snap.item_id ? (buyMap.get(snap.item_id) ?? []) : [];
    const { tab, kind } = itemKind(app?.flags ?? null, app?.gender ?? null, app?.display_name ?? snap.product_name, snap.hk_category ?? null, app?.conc ?? null, app?.size_ml ?? null);
    const isTester = (app?.flags ?? []).includes("TESTER");
    const regularId = app?.regular_item_id ?? null;

    // Resolve each Laredo price once; track fromRegular for the "(regular)" label (B9 / 109.3 label task).
    const lEsp = larOf(laredoEspMap, snap.item_id, isTester, regularId);
    const lSon = larOf(laredoSonMap, snap.item_id, isTester, regularId);
    const lBwy = larOf(laredoBwyMap, snap.item_id, isTester, regularId);
    const lOmn = larOf(laredoOmnMap, snap.item_id, isTester, regularId);

    // B1 (109.3): a competitor price < 50% of avg cost or < 50% of median of others is an outlier — flag it, don't use for matching.
    const laredoRaw = [lEsp, lSon, lBwy, lOmn];
    const laredoCheck = laredoRaw.map(({ cents }, i) => {
      if (cents == null) return null;
      const others = laredoRaw.filter((_, j) => j !== i && laredoRaw[j]!.cents != null).map((o) => o.cents!);
      if (!isLaredoOutlier(cents, avg_cost_cents, others)) return null;
      const store = i === 0 ? "Esperanza" : i === 1 ? "Sonia" : i === 2 ? "Broadway" : "Omni";
      return `check link: ${store} $${(cents / 100).toFixed(2)} looks like another product`;
    });

    // Build market inputs (L.132: sales from HK invoiced lines)
    const inputs: MarketInputs = {
      avg_cost_cents: avg_cost_cents ?? null,
      my_list_cents: offer,
      laredo: [
        { store: "Esperanza", cents: lEsp.cents, checkLink: laredoCheck[0] ?? undefined },
        { store: "Sonia",     cents: lSon.cents, checkLink: laredoCheck[1] ?? undefined },
        { store: "Broadway",  cents: lBwy.cents, checkLink: laredoCheck[2] ?? undefined },
        { store: "Omni",      cents: lOmn.cents, checkLink: laredoCheck[3] ?? undefined },
      ],
      sales_low_cents: salesByNumber.get(snap.item_number)?.sales_low ?? null,
      sales_last_cents: salesByNumber.get(snap.item_number)?.sales_last ?? null,
      price10_cents: snap.price_10_cents ?? (snap.item_id ? (itemP10Map.get(snap.item_id) ?? null) : null),
      vendor_low_cents: buy[0]?.landed_cents ?? null,
      is_tester: isTester,
      regular_list_cents: regularId ? (regularOfferMap.get(regularId) ?? null) : null,
      tester_pct: 70,
    };
    const sug = suggestPrice(inputs);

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
      hk_category: snap.hk_category ?? null,
      qty_all: snap.qty_all, qty_008: snap.qty_008, on_order: snap.on_order,
      last_received: snap.last_received,
      last_cost_cents: snap.purchase_price_cents,
      avg_cost_cents,
      original_list_cents: snap.sales_price_cents,
      price_10_cents: snap.price_10_cents,
      offer_price_cents: offer,
      sug_cash_cents: sug.cash_cents,
      sug_credit_cents: sug.credit_cents,
      sug_rule: sug.rule,
      sug_reason: sug.reason,
      sug_confidence: sug.confidence,
      sug_flags: sug.flags,
      laredo_esp: lEsp.cents, laredo_son: lSon.cents, laredo_bwy: lBwy.cents, laredo_omn: lOmn.cents,
      laredo_esp_regular: lEsp.fromRegular, laredo_son_regular: lSon.fromRegular,
      laredo_bwy_regular: lBwy.fromRegular, laredo_omn_regular: lOmn.fromRegular,
      laredo_esp_check_link: laredoCheck[0] ?? null, laredo_son_check_link: laredoCheck[1] ?? null,
      laredo_bwy_check_link: laredoCheck[2] ?? null, laredo_omn_check_link: laredoCheck[3] ?? null,
      aging_days_008: snap.aging_days_008 ?? null,
      buy_low1: buy[0]?.price_cents ?? null, buy_low1_vendor: buy[0]?.vendor_name ?? null,
      buy_low1_exw: buy[0]?.exw_country ?? null, buy_low1_landed: buy[0]?.landed_cents ?? null,
      buy_low2: buy[1]?.price_cents ?? null, buy_low2_vendor: buy[1]?.vendor_name ?? null,
      buy_low2_exw: buy[1]?.exw_country ?? null, buy_low2_landed: buy[1]?.landed_cents ?? null,
      buy_vendor_count: buy.length,
      kind, tab, inputs,
    };
  });
}

// Legacy alias for test compatibility
export const allReportsRowsFull = allReportsRows;

// ── workbook tabs ─────────────────────────────────────────────────────────────
export const LAREDO_TAB = "Laredo 008 stock";
export const TAB_NAMES = [
  "Conditions",
  LAREDO_TAB,
  ...DESK_REPORT_TABS.map(([, n]) => n),
  "My list",
  "On hand change",
  "Aging over 90 Nov vs now",
  "Summary",
  "Perfumes & body",
  "Accessories & other",
  "Nov vs Dec 008 Laredo",
  "Nov vs Dec summary",
  "Inventory status",
  "Price book",
  "Vendor tiers",
  "Families",
  "Sales by item",
  "Sales by month",
  "Sales by warehouse",
] as const;

function addItemSheet(wb: ExcelJS.Workbook, name: string, tabRows: AllReportsRow[]) {
  const ws = wb.addWorksheet(name);

  // Header row — 41 cols (R101.3: 6 engine cols replace old 2 suggested cols)
  const hdr = ws.addRow([...TAB2_COLS]);
  hdr.font = { bold: true };
  // Band fills: qty 9-11 | cost 12-14 | price+margin 15-20 | engine 21-26 | laredo 27-33 | vendor 34-41
  const bandOf = (col: number) => {
    if (col >= 9 && col <= 11) return FILL.qty;
    if (col >= 12 && col <= 14) return FILL.cost;
    if (col >= 15 && col <= 20) return FILL.price;
    if (col >= 21 && col <= 26) return FILL.engine;
    if (col >= 27 && col <= 33) return FILL.laredo;
    if (col >= 34 && col <= 45) return FILL.vendor;
    return null;
  };
  for (let c = 1; c <= TAB2_COLS.length; c++) {
    const f = bandOf(c); if (f) hdr.getCell(c).fill = f;
  }
  // L.120: the EXW columns (tariff, est. landed) carry the EXW colour in the header.
  for (const c of [35, 36, 40, 41]) hdr.getCell(c).fill = FILL.exw;

  // Sort: Kind order then brand then item
  const sorted = [...tabRows].sort((a, b) => {
    const ko = KIND_ORDER.indexOf(a.kind as ItemKind) - KIND_ORDER.indexOf(b.kind as ItemKind);
    if (ko !== 0) return ko;
    return (a.brand ?? "").localeCompare(b.brand ?? "") || (a.display_name ?? "").localeCompare(b.display_name ?? "");
  });

  for (const r of sorted) {
    // B1: exclude outlier (check_link) prices from lowest-Laredo calc — they may not be the same product.
    const lowestLaredoCents = (() => {
      const vals = [
        r.laredo_esp_check_link ? null : r.laredo_esp,
        r.laredo_son_check_link ? null : r.laredo_son,
        r.laredo_bwy_check_link ? null : r.laredo_bwy,
      ].filter((x): x is number => x != null);
      return vals.length ? Math.min(...vals) : null;
    })();
    const lowestLaredoIs = lowestLaredoCents == null ? null
      : lowestLaredoCents === r.laredo_esp ? LAREDO_ESP : lowestLaredoCents === r.laredo_son ? LAREDO_SON : LAREDO_BWY;
    const marginAtMatch = lowestLaredoCents != null && r.avg_cost_cents != null
      ? margin(lowestLaredoCents, r.avg_cost_cents) : null;
    const bestPrice = lowestLaredoCents != null && r.offer_price_cents != null
      ? Math.min(r.offer_price_cents, lowestLaredoCents)
      : (r.offer_price_cents ?? lowestLaredoCents);

    const row = ws.addRow([
      r.kind,                                            // 1
      r.brand,                                           // 2
      r.display_name,                                    // 3
      r.item_number,                                     // 4
      r.upc ?? "",                                       // 5
      r.size_ml,                                         // 6
      r.conc ?? "",                                      // 7
      r.gender ?? "",                                    // 8
      r.qty_all,                                         // 9
      r.qty_008 || null,                                 // 10
      r.on_order || null,                                // 11
      r.last_received,                                   // 12
      dollars(r.last_cost_cents),                        // 13
      dollars(r.avg_cost_cents),                         // 14
      dollars(r.original_list_cents),                    // 15
      margin(r.original_list_cents, r.avg_cost_cents),   // 16
      dollars(r.price_10_cents),                         // 17
      margin(r.price_10_cents, r.avg_cost_cents),        // 18
      dollars(r.offer_price_cents),                      // 19
      margin(r.offer_price_cents, r.avg_cost_cents),     // 20
      dollars(r.sug_cash_cents),                         // 21
      margin(r.sug_cash_cents, r.avg_cost_cents),        // 22
      dollars(r.sug_credit_cents),                       // 23
      r.sug_reason,                                      // 24
      r.sug_confidence,                                  // 25
      r.sug_flags.join("; ") || "",                      // 26
      // B1/B9 109.3: check_link = text warning (outlier); _regular = number with numFmt set below (not text).
      r.laredo_esp_check_link ?? dollars(r.laredo_esp), // 27
      r.laredo_son_check_link ?? dollars(r.laredo_son), // 28
      r.laredo_bwy_check_link ?? dollars(r.laredo_bwy), // 29
      dollars(lowestLaredoCents),                        // 30
      lowestLaredoIs ?? "",                              // 31
      marginAtMatch,                                     // 32
      dollars(bestPrice),                                // 33
      dollars(r.buy_low1),                               // 34 offer as listed
      r.buy_low1_exw && r.buy_low1 != null ? dollars(exwTariffCents(r.buy_low1)) : null, // 35
      r.buy_low1_exw ? dollars(r.buy_low1_landed) : null, // 36
      margin(r.buy_low1_landed ?? r.buy_low1, r.avg_cost_cents), // 37
      vendorCell(r.buy_low1_vendor, r.buy_low1_exw),     // 38
      dollars(r.buy_low2),                               // 39
      r.buy_low2_exw && r.buy_low2 != null ? dollars(exwTariffCents(r.buy_low2)) : null, // 40
      r.buy_low2_exw ? dollars(r.buy_low2_landed) : null, // 41
      margin(r.buy_low2_landed ?? r.buy_low2, r.avg_cost_cents), // 42
      vendorCell(r.buy_low2_vendor, r.buy_low2_exw),     // 43
      r.buy_vendor_count || null,                        // 44
      r.item_id ?? "",                                   // 45
    ]);

    // ── (regular) numFmt — number cell, label in format string so Excel can sort/sum ─────────────
    // B1 add-on (110.3): _regular cells must be NUMBER type; "(regular)" goes in numFmt, not cell value.
    const REG_FMT = '"$"#,##0.00" (regular)"';
    if (r.laredo_esp_regular && !r.laredo_esp_check_link) markRegular(row.getCell(27), REG_FMT);
    if (r.laredo_son_regular && !r.laredo_son_check_link) markRegular(row.getCell(28), REG_FMT);
    if (r.laredo_bwy_regular && !r.laredo_bwy_check_link) markRegular(row.getCell(29), REG_FMT);

    // ── cell colours ─────────────────────────────────────────────────────────
    // Green = cheapest of Esp/Son/Bwy/our new list (cols 27, 28, 29, 19); B1: skip outlier (check_link) cells.
    const priceComps: Array<{ col: number; cents: number | null }> = [
      { col: 27, cents: r.laredo_esp_check_link ? null : r.laredo_esp },
      { col: 28, cents: r.laredo_son_check_link ? null : r.laredo_son },
      { col: 29, cents: r.laredo_bwy_check_link ? null : r.laredo_bwy },
      { col: 19, cents: r.offer_price_cents },
    ];
    const filled = priceComps.filter((p) => p.cents != null);
    if (filled.length > 0) {
      const minCents = Math.min(...filled.map((p) => p.cents!));
      for (const p of priceComps) {
        if (p.cents != null && p.cents === minCents) row.getCell(p.col).fill = FILL.green;
      }
      // Red fill on our new list when any Laredo is cheaper
      if (r.offer_price_cents != null && lowestLaredoCents != null && lowestLaredoCents < r.offer_price_cents) {
        row.getCell(19).fill = FILL.redFill;
      }
    }

    // Engine flag fills on Sug cash cell (col 21)
    if (r.sug_flags.some((f) => f.startsWith("NEEDS PRICE"))) {
      row.getCell(21).fill = FILL.needsPrice;
    } else if (r.sug_flags.some((f) => f.startsWith("STOPPED AT COST"))) {
      row.getCell(21).fill = FILL.orange;
    } else if (r.sug_flags.some((f) => f.startsWith("LAREDO HIGHER"))) {
      row.getCell(21).fill = FILL.yellow;
    } else if (r.sug_flags.some((f) => f.startsWith("VENDOR BELOW"))) {
      row.getCell(21).fill = FILL.grey;
    }

    // L.120: a vendor outside the US — its price, tariff, landed and name cells are highlighted EXW.
    if (r.buy_low1_exw) for (const c of [34, 35, 36, 38]) row.getCell(c).fill = FILL.exw;
    if (r.buy_low2_exw) for (const c of [39, 40, 41, 43]) row.getCell(c).fill = FILL.exw;

    // Red text on negative margin cells
    for (const mc of [16, 18, 20, 22, 32, 37, 42]) {
      const v = row.getCell(mc).value;
      if (typeof v === "number" && v < 0) row.getCell(mc).font = { color: { argb: "FFFF0000" } };
    }
  }

  // Format columns
  for (const c of [13, 14, 15, 17, 19, 21, 23, 27, 28, 29, 30, 33, 34, 35, 36, 39, 40, 41]) ws.getColumn(c).numFmt = MONEY;
  reapplyRegularFmt(ws); // L.168: a column format overwrites every cell — the "(regular)" cells get theirs back afterwards.
  for (const c of [16, 18, 20, 22, 32, 37, 42]) ws.getColumn(c).numFmt = PCT;
  ws.getColumn(12).numFmt = "mm/dd/yyyy";

  // Column widths
  const widths: Record<number, number> = { 1: 18, 2: 16, 3: 46, 4: 14, 5: 14, 7: 7, 8: 7, 24: 36, 26: 36, 31: 28, 38: 36, 43: 36, 45: 38 };
  for (const [col, w] of Object.entries(widths)) ws.getColumn(Number(col)).width = w;

  ws.autoFilter = { from: "A1", to: { row: 1, column: TAB2_COLS.length } };
  ws.views = [{ state: "frozen", xSplit: 3, ySplit: 1 }]; // freeze at D2
}


/** L.155 (owner 12-12 14:04 CT): "in one tab all my inventory items from both lists that we have in stock in laredo. with last cost
 *  avg cost, rec date, aging, the offer price i had uploaded the price 10 if different as well all with the margins and then the
 *  competition in laredo, esperanza, broadway, omni, sonia. and the lowest price with new margins." */
export const LAREDO_COLS = [
  "Kind", "Brand", "Description", "HK item #", "UPC", "Size ml", "Type", "Gender",
  "Qty 008", "Received", "Aging days", "Last cost", "Avg cost",
  "My offer price", "Margin offer", "Price 10 (if different)", "Margin P10",
  "Esperanza", "Broadway", "Omni", "Sonia", "Lowest Laredo", "Lowest is", "Margin at lowest",
  "New price (cash)", "New margin", "New credit", "How priced", "Flags",
] as const;
function addLaredoSheet(wb: ExcelJS.Workbook, all: AllReportsRow[]) {
  const ws = wb.addWorksheet(LAREDO_TAB);
  const hdr = ws.addRow([...LAREDO_COLS]);
  hdr.font = { bold: true };
  const band = (i: number) => (i >= 9 && i <= 11 ? FILL.qty : i >= 12 && i <= 13 ? FILL.cost : i >= 14 && i <= 17 ? FILL.price
    : i >= 18 && i <= 24 ? FILL.laredo : i >= 25 && i <= 29 ? FILL.engine : null);
  for (let i = 1; i <= LAREDO_COLS.length; i++) { const f = band(i); if (f) hdr.getCell(i).fill = f; }
  // L.158 (owner 12-12 14:04 CT "nothing should be listed twice"): HK carries some bottles under two or three HK numbers (measured
  // live: 15 items, e.g. Versace Pour Homme 27675 / 27720) — one row per item here: HK numbers joined, qty summed, cost weighted by
  // qty, newest received, freshest aging; the price block is the line holding most of the stock.
  const byItem = new Map<string, AllReportsRow[]>();
  const single: AllReportsRow[] = [];
  for (const r of all.filter((x) => x.qty_008 > 0)) {
    if (!r.item_id) { single.push(r); continue; }
    const a = byItem.get(r.item_id) ?? []; a.push(r); byItem.set(r.item_id, a);
  }
  const combined: AllReportsRow[] = [...single];
  for (const lines of byItem.values()) {
    if (lines.length === 1) { combined.push(lines[0]!); continue; }
    combined.push({ ...combineItemLines(lines, (l) => l.qty_008), qty_008: lines.reduce((t, l) => t + l.qty_008, 0) });
  }
  const rows = combined.sort((a, b) =>
    (a.brand ?? "").localeCompare(b.brand ?? "") || (a.display_name ?? "").localeCompare(b.display_name ?? "") || a.item_number.localeCompare(b.item_number));
  const store: Array<[string, (r: AllReportsRow) => number | null]> = [
    ["Esperanza", (r) => r.laredo_esp_check_link ? null : r.laredo_esp],
    ["Broadway",  (r) => r.laredo_bwy_check_link ? null : r.laredo_bwy],
    ["Omni",      (r) => r.laredo_omn_check_link ? null : r.laredo_omn],
    ["Sonia",     (r) => r.laredo_son_check_link ? null : r.laredo_son]];
  for (const r of rows) {
    const comp = store.map(([n, f]) => [n, f(r)] as const).filter((x): x is readonly [string, number] => x[1] != null);
    const low = comp.length ? comp.reduce((a, b) => (b[1] < a[1] ? b : a)) : null;
    const p10 = r.price_10_cents != null && r.price_10_cents !== r.offer_price_cents ? r.price_10_cents : null;
    const row = ws.addRow([
      r.kind, r.brand, r.display_name, r.item_number, r.upc ?? "", r.size_ml, r.conc ?? "", r.gender ?? "",
      r.qty_008, r.last_received, r.aging_days_008,
      dollars(r.last_cost_cents), dollars(r.avg_cost_cents),
      dollars(r.offer_price_cents), margin(r.offer_price_cents, r.avg_cost_cents),
      dollars(p10), margin(p10, r.avg_cost_cents),
      // B1/B9: check_link = text warning; _regular = number, numFmt label applied below.
      r.laredo_esp_check_link ?? dollars(r.laredo_esp), // 18
      r.laredo_bwy_check_link ?? dollars(r.laredo_bwy), // 19
      r.laredo_omn_check_link ?? dollars(r.laredo_omn), // 20
      r.laredo_son_check_link ?? dollars(r.laredo_son), // 21
      dollars(low?.[1] ?? null), low?.[0] ?? "", margin(low?.[1] ?? null, r.avg_cost_cents),
      dollars(r.sug_cash_cents), margin(r.sug_cash_cents, r.avg_cost_cents), dollars(r.sug_credit_cents), r.sug_reason, r.sug_flags.join("; "),
    ]);
    // 110.3: (regular) label in numFmt so cells stay NUMBER type (sortable/summable).
    const REG2 = '"$"#,##0.00" (regular)"';
    if (r.laredo_esp_regular && !r.laredo_esp_check_link) markRegular(row.getCell(18), REG2);
    if (r.laredo_bwy_regular && !r.laredo_bwy_check_link) markRegular(row.getCell(19), REG2);
    if (r.laredo_omn_regular && !r.laredo_omn_check_link) markRegular(row.getCell(20), REG2);
    if (r.laredo_son_regular && !r.laredo_son_check_link) markRegular(row.getCell(21), REG2);
    if (low) for (const [i, [n]] of store.entries()) if (store[i]![1](r) === low[1] && n) row.getCell(18 + i).fill = FILL.green;
    if (r.offer_price_cents != null && low && low[1] < r.offer_price_cents) row.getCell(14).fill = FILL.redFill;
    if (r.sug_flags.some((f) => f.startsWith("NEEDS PRICE"))) row.getCell(25).fill = FILL.needsPrice;
    else if (r.sug_flags.some((f) => f.startsWith("STOPPED AT COST"))) row.getCell(25).fill = FILL.orange;
    for (const mc of [15, 17, 24, 26]) { const v = row.getCell(mc).value; if (typeof v === "number" && v < 0) row.getCell(mc).font = { color: { argb: "FFFF0000" } }; }
  }
  for (const i of [12, 13, 14, 16, 18, 19, 20, 21, 22, 25, 27]) ws.getColumn(i).numFmt = MONEY;
  reapplyRegularFmt(ws); // L.168
  for (const i of [15, 17, 24, 26]) ws.getColumn(i).numFmt = PCT;
  ws.getColumn(10).numFmt = "mm/dd/yyyy";
  const widths: Record<number, number> = { 1: 16, 2: 18, 3: 48, 4: 12, 5: 15, 23: 12, 28: 40, 29: 30 };
  for (const [i, w] of Object.entries(widths)) ws.getColumn(Number(i)).width = w;
  ws.autoFilter = { from: "A1", to: { row: 1, column: LAREDO_COLS.length } };
  ws.views = [{ state: "frozen", xSplit: 3, ySplit: 1 }];
  const t = ws.addRow([]); void t;
  const tot = ws.addRow(["TOTAL", "", `${rows.length.toLocaleString()} items at Laredo 008`, "", "", "", "", "", rows.reduce((a, r) => a + r.qty_008, 0)]);
  tot.font = { bold: true };
}

/** L.109.1: one row per app item in Perfumes & body / Accessories / Inventory status / Price book —
 * HK numbers joined (highest-qty first), qty_all and qty_008 summed, avg_cost qty-weighted,
 * remaining fields taken from the row with the most stock. */
/** L.168 (verifier RUN3 R1): tester cells priced from the store's REGULAR bottle carry "(regular)" in their number format. A later
 *  ws.getColumn(n).numFmt = MONEY rewrote every cell in the column and erased the label — so the cells are remembered and re-marked. */
const REGULAR_CELLS = new WeakMap<ExcelJS.Worksheet, Array<{ cell: ExcelJS.Cell; fmt: string }>>();
export function markRegular(cell: ExcelJS.Cell, fmt: string) {
  cell.numFmt = fmt;
  const ws = cell.worksheet; const a = REGULAR_CELLS.get(ws) ?? []; a.push({ cell, fmt }); REGULAR_CELLS.set(ws, a);
}
export function reapplyRegularFmt(ws: ExcelJS.Worksheet) { for (const { cell, fmt } of REGULAR_CELLS.get(ws) ?? []) cell.numFmt = fmt; }

export function mergeByItem(rows: AllReportsRow[]): AllReportsRow[] {
  const byItem = new Map<string, AllReportsRow[]>();
  const single: AllReportsRow[] = [];
  for (const r of rows) {
    if (!r.item_id) { single.push(r); continue; }
    const a = byItem.get(r.item_id) ?? []; a.push(r); byItem.set(r.item_id, a);
  }
  const out: AllReportsRow[] = [...single];
  for (const lines of byItem.values()) {
    if (lines.length === 1) { out.push(lines[0]!); continue; }
    out.push({ ...combineItemLines(lines, (l) => l.qty_all), qty_all: lines.reduce((t, l) => t + l.qty_all, 0),
      qty_008: lines.reduce((t, l) => t + l.qty_008, 0) });
  }
  return out;
}

export async function buildAllReportsWorkbook(c: pg.PoolClient, o: AllReportsOptions = NO_CONDITIONS): Promise<Buffer> {
  const [allRows, tiers] = await Promise.all([
    allReportsRows(c),
    vendorPriceTiers(c, tierQuery.parse({})),
  ]);
  // L.159: the owner's conditions — the desk's Kind / Gender / Brand / Size / search, and My list.
  const mineOk = (r: AllReportsRow) => !o.mine || (o.mine === "offer" ? r.offer_price_cents != null
    : o.mine === "inventory" ? r.qty_all > 0 : r.offer_price_cents != null && r.qty_008 <= 0);
  const rows = allRows.filter((r) => mineOk(r) && keepItem(o, { brand: r.brand, gender: r.gender, flags: r.flags, size_ml: r.size_ml,
    display_name: r.display_name, item_number: r.item_number, upc: r.upc }));
  const facts = hasItemConditions(o) ? await hkNumberFacts(c) : null;
  const keepNum = (n: string) => !facts || (facts.has(n) && keepItem(o, facts.get(n)!));

  const wb = new ExcelJS.Workbook();
  addConditionsSheet(wb, o, [
    `Items after conditions: ${rows.length.toLocaleString()} of ${allRows.length.toLocaleString()} HK lines on hand.`,
    "Kind / Gender / Brand / Size / Search use the price desk's own filters, so a pick means the same on screen and here.",
    "Nov vs Dec and Sales tabs: each HK number is matched to its app item; an HK number with no app item is left out when conditions are set.",
    "Purchase / Trading / Wholesale: items on my offer list or in stock; List analysis: my offer list lines.",
  ]);

  // ── L.155 Tab 1: every item in stock at Laredo 008, bottles and testers together (owner 12-12 14:04 CT) ──
  if (wantTab(o, "laredo")) addLaredoSheet(wb, rows);
  // ── L.155 the desk's reports, built by the desk's own export ──
  await addDeskReportTabs(wb, c, o);
  // ── L.158 My list / On hand change / Aging over 90 Nov vs now (owner 12-14 16:42 CT) ──
  await addMyListTabs(wb, c, o);

  // ── Tab 1: Summary ──────────────────────────────────────────────────────────
  const sumWs = wb.addWorksheet("Summary");
  sumWs.getRow(1).values = ["TIO Perfumes — items on hand", "", "", "", "", "", new Date().toISOString().slice(0, 10)];
  sumWs.getRow(1).font = { bold: true, size: 13 };
  sumWs.addRow([]);
  const sumHdr = sumWs.addRow(["Kind", "Tab", "Items", "Units (all)", "Units 008", "Value at avg cost", "Priced", "NEEDS PRICE", "With Laredo", "2+ vendors"]);
  sumHdr.font = { bold: true };

  // B5 (L.109.1): one row per app item — HK numbers joined, qty summed, cost weighted.
  const fragRows = mergeByItem(rows.filter((r) => r.tab === "frag"));
  const accRows = mergeByItem(rows.filter((r) => r.tab === "acc"));
  const mergedRows = mergeByItem(rows); // for Inventory status + Price book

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
      const valCents = kr.reduce((s, r) => s + rowValueCents(r), 0);
      const priced = kr.filter((r) => r.sug_cash_cents != null).length;
      const needsPrice = kr.filter((r) => r.sug_flags.includes("NEEDS PRICE")).length;
      sumWs.addRow([
        kind, tabName, kr.length, kr.reduce((s, r) => s + r.qty_all, 0), kr.reduce((s, r) => s + r.qty_008, 0),
        dollars(valCents), priced, needsPrice,
        kr.filter((r) => r.laredo_esp != null || r.laredo_son != null || r.laredo_bwy != null).length,
        kr.filter((r) => r.buy_vendor_count >= 2).length,
      ]);
    }
    const totRow = sumWs.addRow([
      "TOTAL", tabName, tabRows.length,
      tabRows.reduce((s, r) => s + r.qty_all, 0), tabRows.reduce((s, r) => s + r.qty_008, 0),
      dollars(tabRows.reduce((s, r) => s + rowValueCents(r), 0)),
      tabRows.filter((r) => r.sug_cash_cents != null).length,
      tabRows.filter((r) => r.sug_flags.includes("NEEDS PRICE")).length,
    ]);
    totRow.font = { bold: true };
  }

  sumWs.getColumn(1).width = 24; sumWs.getColumn(2).width = 22;
  for (let i = 3; i <= 10; i++) sumWs.getColumn(i).width = 13;
  sumWs.getColumn(6).numFmt = MONEY;

  // ── Tabs 2 & 3 ──────────────────────────────────────────────────────────────
  addItemSheet(wb, "Perfumes & body", fragRows);
  addItemSheet(wb, "Accessories & other", accRows);

  // ── Tab 4: Nov vs Dec 008 Laredo ────────────────────────────────────────────
  const ndWs = wb.addWorksheet("Nov vs Dec 008 Laredo");
  ndWs.addRow(["Item #", "Description", "Brand", "Nov qty 008", "Dec qty 008", "Status"]);
  ndWs.getRow(1).font = { bold: true };

  const prevSnap = (await c.query<{ id: string; as_of: string; label: string }>(
    // L.143: the previous report is the latest one dated BEFORE the current report — re-imports of the same date (Dec-07 ×3 on 12-12)
    // are not a previous month. "NOT is_current" picked a superseded Dec-07 import: Nov units 008 = 230,966 (Dec vs Dec).
    `WITH cur AS (SELECT as_of FROM perfume.inventory_snapshots WHERE voided_at IS NULL ORDER BY as_of DESC, imported_at DESC LIMIT 1)
     SELECT s.id, s.as_of::text, s.label FROM perfume.inventory_snapshots s, cur
      WHERE s.voided_at IS NULL AND s.as_of < cur.as_of
      ORDER BY s.as_of DESC, s.imported_at DESC LIMIT 1`)).rows[0];

  if (prevSnap) {
    const decLines = (await c.query<{ item_number: string; product_name: string; brand: string | null; qty_008: number }>(
      `WITH snap AS (SELECT id FROM perfume.inventory_snapshots WHERE voided_at IS NULL ORDER BY as_of DESC, imported_at DESC LIMIT 1)
       SELECT sl.item_number, sl.product_name, MAX(sl.brand) AS brand,
              COALESCE(SUM(sl.qty) FILTER (WHERE sl.site = '008'), 0)::float8 AS qty_008
         FROM perfume.inventory_snapshot_lines sl JOIN snap ON sl.snapshot_id = snap.id
        WHERE ${isFragranceLine("sl")}
        GROUP BY sl.item_number, sl.product_name`)).rows.filter((r) => keepNum(r.item_number));
    // L.145: compare like with like — the 11-17 report holds every HK product group (01 liquor 213,326 units at 008, 04, 02 …); the
    // December import is FRAGRANCE & BEAUTY (item group 03). Previous side = items of the current report's main item group, plus any
    // item number the current report carries.
    // L.164: both sides = HK item group 03 (Fragrance & beauty). The L.145 "main group + any current item number" rule pulled the
    // November BuzzBalls liquor (14,304 units) in because HK tags them FRAGRANCE & BEAUTY in December.
    const novLines = (await c.query<{ item_number: string; product_name: string; brand: string | null; qty_008: number }>(
      `SELECT sl.item_number, MAX(sl.product_name) AS product_name, MAX(sl.brand) AS brand,
              COALESCE(SUM(sl.qty) FILTER (WHERE sl.site = '008'), 0)::float8 AS qty_008
         FROM perfume.inventory_snapshot_lines sl
        WHERE sl.snapshot_id = $1 AND ${isFragranceLine("sl")}
        GROUP BY sl.item_number`, [prevSnap.id])).rows.filter((r) => keepNum(r.item_number));
    const novMap = new Map(novLines.map((r) => [r.item_number, r]));
    const decMap = new Map(decLines.map((r) => [r.item_number, r]));
    const allNums = new Set([...novMap.keys(), ...decMap.keys()]);
    for (const num of allNums) {
      const dec = decMap.get(num);
      const nov = novMap.get(num);
      const novQty = nov?.qty_008 ?? 0;
      const decQty = dec?.qty_008 ?? 0;
      const status = !novMap.has(num) ? `Not on ${prevSnap.as_of} list`
        : !decMap.has(num) ? `Not on current list` : "On both";
      ndWs.addRow([num, dec?.product_name ?? nov?.product_name ?? "", dec?.brand ?? nov?.brand ?? "", novQty || null, decQty || null, status]);
    }
    ndWs.addRow([`Nov (${prevSnap.as_of}) vs Dec (current) — ${allNums.size.toLocaleString()} items`]);
    ndWs.lastRow!.font = { bold: true };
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
      if (!status || typeof status !== "string" || status.includes("—")) continue;
      if (!counts.has(status)) counts.set(status, { items: 0, nov: 0, dec: 0 });
      const e = counts.get(status)!;
      e.items++; e.nov += nov; e.dec += dec;
    }
    for (const [s, v] of counts) ndSumWs.addRow([s, v.items, v.nov || null, v.dec || null]);
    ndSumWs.addRow([`Owner rule: an item on only one list = "Not on the [date] list" — never sold.`]);
    ndSumWs.lastRow!.font = { italic: true };
  } else {
    ndSumWs.addRow(["No previous snapshot"]);
  }
  ndSumWs.getColumn(1).width = 36; ndSumWs.views = [{ state: "frozen", ySplit: 1 }];

  // ── Tab 6: Inventory status (from rows — HK snapshot, R102.1 D3) ────────────
  const invWs = wb.addWorksheet("Inventory status");
  invWs.addRow(["Item #", "Brand", "Item", "On hand (all)", "On hand 008", "Avg cost", "Value"]);
  invWs.getRow(1).font = { bold: true };
  const sortedInv = [...mergedRows].sort((a, b) => (a.brand ?? "").localeCompare(b.brand ?? "") || (a.display_name ?? "").localeCompare(b.display_name ?? ""));
  for (const r of sortedInv) {
    const valueCents = rowValueCents(r);
    invWs.addRow([r.item_number, r.brand, r.display_name, r.qty_all || null, r.qty_008 || null, dollars(r.avg_cost_cents), dollars(valueCents)]);
  }
  const invTotValue = mergedRows.reduce((s, r) => s + rowValueCents(r), 0);
  const invTot = invWs.addRow(["", `Total — ${mergedRows.length.toLocaleString()} items`, "", mergedRows.reduce((s, r) => s + r.qty_all, 0), mergedRows.reduce((s, r) => s + r.qty_008, 0), "", dollars(invTotValue)]);
  invTot.font = { bold: true };
  invWs.getColumn(6).numFmt = MONEY; invWs.getColumn(7).numFmt = MONEY;
  invWs.getColumn(3).width = 56; invWs.getColumn(2).width = 18; invWs.getColumn(1).width = 14;
  invWs.views = [{ state: "frozen", ySplit: 1 }];

  // ── Tab 7: Price book (from rows — market engine price, R102.1 D3) ──────────
  const pbRows = mergedRows.filter((r) => r.offer_price_cents != null || r.sug_cash_cents != null);
  const pbWs = wb.addWorksheet("Price book");
  pbWs.addRow(["Item #", "UPC", "Brand", "Item", "On hand", "New list", "Sug cash", "Sug credit", "Avg cost"]);
  pbWs.getRow(1).font = { bold: true };
  const sortedPb = [...pbRows].sort((a, b) => (a.brand ?? "").localeCompare(b.brand ?? "") || (a.display_name ?? "").localeCompare(b.display_name ?? ""));
  for (const r of sortedPb) {
    pbWs.addRow([r.item_number, r.upc ?? "", r.brand, r.display_name, r.qty_all || null, dollars(r.offer_price_cents), dollars(r.sug_cash_cents), dollars(r.sug_credit_cents), dollars(r.avg_cost_cents)]);
  }
  const pbTot = pbWs.addRow(["", "", `Total — ${pbRows.length.toLocaleString()} priced of ${mergedRows.length.toLocaleString()} on hand`]);
  pbTot.font = { bold: true };
  for (const c of [6, 7, 8, 9]) pbWs.getColumn(c).numFmt = MONEY;
  pbWs.getColumn(4).width = 56; pbWs.getColumn(3).width = 18; pbWs.getColumn(1).width = 14;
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

  // ── Tab 9: Families (by brand from rows, R102.1 D3) ────────────────────────
  const famMap = new Map<string, { items: number; units: number; value: number }>();
  for (const r of rows) {
    const key = r.brand || "(no brand)";
    if (!famMap.has(key)) famMap.set(key, { items: 0, units: 0, value: 0 });
    const e = famMap.get(key)!;
    e.items++;
    e.units += r.qty_all;
    e.value += rowValueCents(r);
  }
  const famWs = wb.addWorksheet("Families");
  famWs.addRow(["Brand", "Items on hand", "Units on hand", "Value at avg cost"]);
  famWs.getRow(1).font = { bold: true };
  const sortedFam = [...famMap.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (const [brand, e] of sortedFam) {
    famWs.addRow([brand, e.items, e.units || null, dollars(e.value)]);
  }
  const famTot = famWs.addRow([`Total — ${famMap.size.toLocaleString()} brands`, rows.length, rows.reduce((s, r) => s + r.qty_all, 0), dollars(rows.reduce((s, r) => s + rowValueCents(r), 0))]);
  famTot.font = { bold: true };
  famWs.getColumn(4).numFmt = MONEY;
  famWs.getColumn(1).width = 34;
  famWs.views = [{ state: "frozen", ySplit: 1 }];

  // ── Tabs 10–12: Sales (L.135, owner 12-12 11:04 CT "yes") — HK invoiced sales lines (Ricardo's file, perfume.hk_sales_lines).
  // The app's own sales orders hold no rows yet; HK lines carry no customer, so there is no by-customer tab.
  // cost_cents / net_cents are LINE totals (file columns "Invoiced net" / "Invoiced cost").
  const sl = (await c.query<{ item_number: string; description: string | null; category: string | null; warehouse: string; ship_date: string;
    unit_price_cents: number; qty: number; net_cents: number; cost_cents: number | null }>(
    `SELECT item_number, description, category, warehouse, ship_date::text, unit_price_cents::int, qty::float8, net_cents::bigint::float8 AS net_cents,
            cost_cents::bigint::float8 AS cost_cents
       FROM perfume.hk_sales_lines ORDER BY ship_date, item_number`)).rows.filter((r) => keepNum(r.item_number));
  const pct = (net: number, cost: number) => (net > 0 ? (net - cost) / net : null);
  const PCT = "0.0%";
  const range = sl.length ? `${sl[0].ship_date} → ${sl[sl.length - 1].ship_date}` : "no sales loaded";

  // Tab 10: Sales by item
  const byItem = new Map<string, { desc: string; cat: string; qty: number; net: number; cost: number; low: number | null; last: number | null; lastDate: string; lines: number }>();
  for (const r of sl) {
    const e = byItem.get(r.item_number) ?? { desc: r.description ?? "", cat: r.category ?? "", qty: 0, net: 0, cost: 0, low: null, last: null, lastDate: "", lines: 0 };
    e.qty += r.qty; e.net += r.net_cents; e.cost += r.cost_cents ?? 0; e.lines++;
    if (r.unit_price_cents >= 100 && (e.low == null || r.unit_price_cents < e.low)) e.low = r.unit_price_cents;
    if (r.ship_date >= e.lastDate) { e.lastDate = r.ship_date; e.last = r.unit_price_cents; }
    byItem.set(r.item_number, e);
  }
  const siWs = wb.addWorksheet("Sales by item");
  siWs.addRow(["HK item #", "Description", "Category", "Lines", "Qty sold", "Net sales", "Cost", "Margin", "Margin %", "Lowest price (≥ $1)", "Last price", "Last sold"]);
  siWs.getRow(1).font = { bold: true };
  for (const [num, e] of [...byItem.entries()].sort((a, b) => b[1].net - a[1].net)) {
    siWs.addRow([num, e.desc, e.cat, e.lines, e.qty, dollars(e.net), dollars(e.cost), dollars(e.net - e.cost), pct(e.net, e.cost), dollars(e.low), dollars(e.last), e.lastDate]);
  }
  const tNet = sl.reduce((s, r) => s + r.net_cents, 0), tCost = sl.reduce((s, r) => s + (r.cost_cents ?? 0), 0), tQty = sl.reduce((s, r) => s + r.qty, 0);
  const siTot = siWs.addRow(["", `Total — ${byItem.size.toLocaleString()} items · ${range}`, "", sl.length, tQty, dollars(tNet), dollars(tCost), dollars(tNet - tCost), pct(tNet, tCost)]);
  siTot.font = { bold: true };
  for (const col of [6, 7, 8, 10, 11]) siWs.getColumn(col).numFmt = MONEY;
  siWs.getColumn(9).numFmt = PCT; siWs.getColumn(2).width = 52; siWs.getColumn(1).width = 14; siWs.getColumn(3).width = 18;
  siWs.views = [{ state: "frozen", ySplit: 1 }];

  // Tab 11: Sales by month (rows = month × category)
  const byMonth = new Map<string, { qty: number; net: number; cost: number; lines: number }>();
  for (const r of sl) {
    const k = `${r.ship_date.slice(0, 7)}|${r.category ?? ""}`;
    const e = byMonth.get(k) ?? { qty: 0, net: 0, cost: 0, lines: 0 };
    e.qty += r.qty; e.net += r.net_cents; e.cost += r.cost_cents ?? 0; e.lines++; byMonth.set(k, e);
  }
  const smWs = wb.addWorksheet("Sales by month");
  smWs.addRow(["Month", "Category", "Lines", "Qty sold", "Net sales", "Cost", "Margin", "Margin %"]);
  smWs.getRow(1).font = { bold: true };
  let prevMonth = "";
  const monthTot = (m: string) => {
    const rs = sl.filter((r) => r.ship_date.startsWith(m));
    const n = rs.reduce((s, r) => s + r.net_cents, 0), co = rs.reduce((s, r) => s + (r.cost_cents ?? 0), 0);
    const row = smWs.addRow([m, "Month total", rs.length, rs.reduce((s, r) => s + r.qty, 0), dollars(n), dollars(co), dollars(n - co), pct(n, co)]);
    row.font = { bold: true };
  };
  for (const [k, e] of [...byMonth.entries()].sort((a, b) => a[0].localeCompare(b[0]) || b[1].net - a[1].net)) {
    const [m, cat] = k.split("|");
    if (prevMonth && m !== prevMonth) monthTot(prevMonth);
    prevMonth = m;
    smWs.addRow([m, cat, e.lines, e.qty, dollars(e.net), dollars(e.cost), dollars(e.net - e.cost), pct(e.net, e.cost)]);
  }
  if (prevMonth) monthTot(prevMonth);
  const smTot = smWs.addRow([`Total ${range}`, "", sl.length, tQty, dollars(tNet), dollars(tCost), dollars(tNet - tCost), pct(tNet, tCost)]);
  smTot.font = { bold: true };
  for (const col of [5, 6, 7]) smWs.getColumn(col).numFmt = MONEY;
  smWs.getColumn(8).numFmt = PCT; smWs.getColumn(2).width = 28; smWs.getColumn(1).width = 26;
  smWs.views = [{ state: "frozen", ySplit: 1 }];

  // Tab 12: Sales by warehouse
  const byWh = new Map<string, { qty: number; net: number; cost: number; lines: number; items: Set<string> }>();
  for (const r of sl) {
    const e = byWh.get(r.warehouse) ?? { qty: 0, net: 0, cost: 0, lines: 0, items: new Set<string>() };
    e.qty += r.qty; e.net += r.net_cents; e.cost += r.cost_cents ?? 0; e.lines++; e.items.add(r.item_number); byWh.set(r.warehouse, e);
  }
  const swWs = wb.addWorksheet("Sales by warehouse");
  swWs.addRow(["Warehouse", "Items", "Lines", "Qty sold", "Net sales", "Cost", "Margin", "Margin %"]);
  swWs.getRow(1).font = { bold: true };
  for (const [w, e] of [...byWh.entries()].sort((a, b) => b[1].net - a[1].net)) {
    swWs.addRow([w, e.items.size, e.lines, e.qty, dollars(e.net), dollars(e.cost), dollars(e.net - e.cost), pct(e.net, e.cost)]);
  }
  const swTot = swWs.addRow([`Total ${range}`, byItem.size, sl.length, tQty, dollars(tNet), dollars(tCost), dollars(tNet - tCost), pct(tNet, tCost)]);
  swTot.font = { bold: true };
  for (const col of [5, 6, 7]) swWs.getColumn(col).numFmt = MONEY;
  swWs.getColumn(8).numFmt = PCT; swWs.getColumn(1).width = 26;
  swWs.views = [{ state: "frozen", ySplit: 1 }];

  // L.159: the tabs the owner did not pick are left out (the Conditions tab always stays first).
  const names = new Map<string, string>(ALL_REPORT_TABS.map(([k, n]) => [n, k]));
  for (const ws of [...wb.worksheets]) { const k = names.get(ws.name); if (k && !wantTab(o, k as never)) wb.removeWorksheet(ws.id); }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
