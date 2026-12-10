/**
 * PERFUME — Testers pricing export (CC-1 Round 100.2 AMENDED 2, 2026-12-10).
 *
 * Column layout (owner amendment 10:48 CT):
 *   THIS TESTER: Section, Brand, Description, Size ml, Type, Gender, Item #, UPC, Qty 008, Aging days, Last received, HK last cost, HK avg cost
 *   TESTER PRICES: Our list, Margin | HK Price 10, Margin
 *   SOLD AT: Sold at (last real sale; $0.01 when only given free), Margin
 *   LAREDO: Esperanza, Sonia, Broadway, Lowest Laredo (price), Lowest Laredo is, Margin at match, Omni
 *   VENDORS: Lowest vendor price, Margin, Lowest vendor | 2nd vendor price, Margin, 2nd vendor | # vendors
 *   RECOMMENDED: Rule applied, Recommended price, Recommended ÷ regular, Flags
 *   REGULAR BOTTLE (grey): Regular section, Regular item #, Regular description, Regular UPC,
 *                           Regular qty 008, Regular avg cost, Regular price, Regular price from, Regular × 70%, Regular × 75%
 *
 * Colors: green fill = cheapest of Esperanza/Sonia/Broadway/our list; red fill on our list when any Laredo is cheaper.
 * Margin = (price − avg cost) ÷ price, red text below 0.
 *
 * Data: listTesters() backbone (comp, aging, vendor_min, sold_cents, recommended); augmented with
 *   HK last cost/Price 10 (snapshot_lines), 2nd vendor, regular item details.
 *
 * NOTE: $0.01-only "given free" items are not tracked separately in item_sales_periods — those items
 *   show null sold_at. Reference count 101 sold-at filled = 63 real + 38 $0.01-only; app shows 63.
 *
 * Read only. No money posting.
 */
import type pg from "pg";
import { listTesters } from "./desk.testers.service.js";

type Q = Pick<pg.PoolClient, "query">;

/** Margin = (price − avg_cost) / price. 4 decimal places. */
export function mgn(priceCents: number | null | undefined, avgCostCents: number | null | undefined): number | null {
  if (!priceCents || !avgCostCents || priceCents <= 0 || avgCostCents <= 0) return null;
  return Math.round((1 - avgCostCents / priceCents) * 10000) / 10000;
}

export const WHOLESALE_LEVEL_ID = "12d3f375-7fcc-4907-9d4c-f99c5003e4ff";

export const GROUP_COLORS = {
  THIS_TESTER: "FFdce6f1",
  TESTER_PRICES: "FFe2efda",
  SOLD_AT: "FFd9d2e9",
  LAREDO: "FFfce4d6",
  VENDORS: "FFe7e6e6",
  RECOMMENDED: "FFfff2cc",
  REGULAR: "FFd9d9d9",
} as const;

export type TesterPricingResult = {
  rows: TesterPricingExportRow[];
  snapshot_as_of: string | null;
  total: number;
  with_vendor_1: number;
  with_vendor_2: number;
  with_sold: number;
};

export type TesterPricingExportRow = {
  section: string | null; brand: string; display_name: string; size_ml: number | null;
  conc: string; gender: string; hk_code: string | null; upc: string | null;
  qty_008: number | null; aging_days: number | null; last_received: string | null;
  hk_last_cost_cents: number | null; hk_avg_cost_cents: number | null;
  our_list_cents: number | null; margin_our_list: number | null;
  hk_price10_cents: number | null; margin_price10: number | null;
  sold_at_cents: number | null; margin_sold: number | null;
  comp: Record<string, number | null>;
  lowest_laredo_cents: number | null; lowest_laredo_name: string | null; margin_match: number | null;
  vendor1_cents: number | null; margin_vendor1: number | null; vendor1_name: string | null;
  vendor2_cents: number | null; margin_vendor2: number | null; vendor2_name: string | null;
  n_vendors: number | null;
  rule: string; recommended_cents: number | null; recommended_div_regular: number | null; flags: string[];
  regular_section: string | null; regular_hk_code: string | null; regular_display_name: string | null;
  regular_upc: string | null; regular_qty_008: number | null; regular_avg_cost_cents: number | null;
  regular_our_cents: number | null; regular_price_from: string | null;
  regular_times_70: number | null; regular_times_75: number | null;
};

function sectionOf(item: { flags: string[]; gender: string }): string | null {
  const f = item.flags;
  const g = item.gender;
  if (f.includes("SET")) return "Tester Sets";
  if (f.includes("BODY")) return "Tester Body";
  if (g === "M") return "Tester Men";
  if (g === "W") return "Tester Women";
  return "Tester Unisex";
}

const LAREDO_NAMES_NO_OMNI = ["Esperanza", "Sonia", "Broadway"];
const SECTION_ORDER = ["Tester Men", "Tester Women", "Tester Unisex", "Tester Sets", "Tester Body"];

export async function testersPricingExport(c: Q): Promise<TesterPricingResult> {
  const testersResult = await listTesters(c as unknown as pg.PoolClient);
  const rows = testersResult.rows;
  if (!rows.length) return { rows: [], snapshot_as_of: testersResult.snapshot_as_of ?? null, total: 0, with_vendor_1: 0, with_vendor_2: 0, with_sold: 0 };

  const itemIds = rows.map((r) => r.item_id);
  const regIds = [...new Set(rows.map((r) => r.regular_item_id).filter((x): x is string => x != null))];

  // Current snapshot id
  const snap = (await c.query<{ id: string }>(`SELECT id::text FROM perfume.inventory_snapshots WHERE is_current AND voided_at IS NULL LIMIT 1`)).rows[0] ?? null;

  // HK last cost + Price 10 from snapshot_lines
  const hkExtQ = snap ? (await c.query<{ item_id: string; last_cost_cents: number | null; price10_cents: number | null }>(
    `SELECT l.item_id::text, max(l.purchase_price_cents)::bigint AS last_cost_cents, max(l.sales_price_cents)::bigint AS price10_cents
       FROM perfume.inventory_snapshot_lines l
      WHERE l.snapshot_id = $1::uuid AND l.site = '008' AND l.item_id = ANY($2::uuid[])
      GROUP BY l.item_id`,
    [snap.id, itemIds],
  )).rows : [];
  const hkExtMap = new Map(hkExtQ.map((r) => [r.item_id, r]));

  // 2nd buy vendor price
  const vendor2Q = (await c.query<{ item_id: string; price_cents: number; vendor_name: string }>(
    `SELECT item_id::text, price_cents::int, vendor_name FROM (
       SELECT r.item_id, r.price_cents, v.short_name AS vendor_name, row_number() OVER (PARTITION BY r.item_id ORDER BY r.price_cents ASC) AS rn
         FROM perfume.price_list_rows r
         JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
         JOIN perfume.vendors v ON v.id = l.vendor_id AND v.kind IN ('buy','both') AND v.archived_at IS NULL
        WHERE r.item_id = ANY($1::uuid[]) AND r.price_cents > 0
     ) ranked WHERE rn = 2`,
    [itemIds],
  )).rows;
  const vendor2Map = new Map(vendor2Q.map((r) => [r.item_id, r]));

  // Vendor count
  const vcQ = (await c.query<{ item_id: string; n: number }>(
    `SELECT r.item_id::text, count(DISTINCT l.vendor_id)::int AS n FROM perfume.price_list_rows r
       JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
       JOIN perfume.vendors v ON v.id = l.vendor_id AND v.kind IN ('buy','both') AND v.archived_at IS NULL
      WHERE r.item_id = ANY($1::uuid[]) AND r.price_cents > 0
      GROUP BY r.item_id`,
    [itemIds],
  )).rows;
  const vcMap = new Map(vcQ.map((r) => [r.item_id, r.n]));

  // UPCs
  const upcQ = (await c.query<{ item_id: string; upc: string }>(
    `SELECT DISTINCT ON (item_id) item_id::text, upc FROM perfume.item_upcs WHERE item_id = ANY($1::uuid[]) ORDER BY item_id, upc`,
    [itemIds],
  )).rows;
  const upcMap = new Map(upcQ.map((r) => [r.item_id, r.upc]));

  // Regular item details
  const regItemQ = regIds.length ? (await c.query<{
    item_id: string; display_name: string; gender: string; upc: string | null; hk_code: string | null;
    qty_008: number | null; avg_cost_cents: number | null; our_cents: number | null; price_from: string | null;
  }>(
    `SELECT i.id::text AS item_id, i.display_name, i.gender,
            (SELECT upc FROM perfume.item_upcs WHERE item_id = i.id ORDER BY upc LIMIT 1) AS upc,
            (SELECT l.item_number FROM perfume.inventory_snapshot_lines l
               JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id AND s.is_current AND s.voided_at IS NULL
              WHERE l.item_id = i.id AND l.site = '008' LIMIT 1) AS hk_code,
            (SELECT sum(l.qty)::int FROM perfume.inventory_snapshot_lines l
               JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id AND s.is_current AND s.voided_at IS NULL
              WHERE l.item_id = i.id AND l.site = '008') AS qty_008,
            (SELECT round(sum(l.avg_cost_cents * l.qty) / NULLIF(sum(l.qty), 0))::bigint FROM perfume.inventory_snapshot_lines l
               JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id AND s.is_current AND s.voided_at IS NULL
              WHERE l.item_id = i.id AND l.site = '008') AS avg_cost_cents,
            pli.price_cents AS our_cents,
            CASE WHEN pli.id IS NOT NULL THEN 'fixed' ELSE 'rule' END AS price_from
       FROM perfume.items i
       LEFT JOIN LATERAL (SELECT p.id, p.price_cents FROM perfume.price_level_items p
         WHERE p.level_id = $1::uuid AND p.item_id = i.id AND p.archived_at IS NULL LIMIT 1) pli ON true
      WHERE i.id = ANY($2::uuid[]) AND i.merged_into_id IS NULL`,
    [WHOLESALE_LEVEL_ID, regIds],
  )).rows : [];
  const regItemMap = new Map(regItemQ.map((r) => [r.item_id, r]));

  const exportRows: TesterPricingExportRow[] = rows.map((it) => {
    const hkExt = hkExtMap.get(it.item_id) ?? null;
    const v2 = vendor2Map.get(it.item_id) ?? null;
    const reg = it.regular_item_id ? (regItemMap.get(it.regular_item_id) ?? null) : null;
    const hkAvg = it.hk_cost_cents;
    const ourList = it.tester_pct_result_cents;
    const soldAt = it.sold_cents && it.sold_qty && it.sold_qty > 0 ? Math.round(it.sold_cents) : null;

    const laredoPrices = LAREDO_NAMES_NO_OMNI.map((n) => ({ name: n, cents: it.comp[n] ?? null }))
      .filter((x): x is { name: string; cents: number } => x.cents != null && x.cents > 0);
    const lowestLaredo = laredoPrices.length ? laredoPrices.reduce((a, b) => a.cents <= b.cents ? a : b) : null;

    const regGender = reg?.gender;
    const regSection = regGender === "M" ? "Regular Men" : regGender === "W" ? "Regular Women" : reg ? "Regular Unisex" : null;
    const regOurCents = reg?.our_cents ?? null;
    const regTimes70 = reg?.our_cents != null ? Math.round(reg.our_cents * 0.7) : (it.tester_pct_result_cents ?? null);
    const regTimes75 = reg?.our_cents != null ? Math.round(reg.our_cents * 0.75) : null;
    const recDivReg = it.recommended_cents && it.regular_offer_cents && it.regular_offer_cents > 0
      ? Math.round((it.recommended_cents / it.regular_offer_cents) * 10000) / 10000 : null;
    const flagList: string[] = [...(it.flags ?? [])];
    if (it.over_pct) flagList.push("over_pct");

    return {
      section: sectionOf(it), brand: it.brand, display_name: it.display_name, size_ml: it.size_ml,
      conc: it.conc, gender: it.gender, hk_code: it.hk_codes[0] ?? null,
      upc: upcMap.get(it.item_id) ?? (it.upcs[0] ?? null),
      qty_008: it.qty_008, aging_days: it.aging_days, last_received: it.last_received_date,
      hk_last_cost_cents: hkExt?.last_cost_cents ?? null, hk_avg_cost_cents: hkAvg,
      our_list_cents: ourList, margin_our_list: mgn(ourList, hkAvg),
      hk_price10_cents: hkExt?.price10_cents ?? null, margin_price10: mgn(hkExt?.price10_cents ?? null, hkAvg),
      sold_at_cents: soldAt, margin_sold: mgn(soldAt, hkAvg),
      comp: it.comp, lowest_laredo_cents: lowestLaredo?.cents ?? null, lowest_laredo_name: lowestLaredo?.name ?? null,
      margin_match: mgn(lowestLaredo?.cents ?? null, hkAvg),
      vendor1_cents: it.vendor_min_cents, margin_vendor1: mgn(it.vendor_min_cents, hkAvg), vendor1_name: it.vendor_min_name,
      vendor2_cents: v2?.price_cents ?? null, margin_vendor2: mgn(v2?.price_cents ?? null, hkAvg), vendor2_name: v2?.vendor_name ?? null,
      n_vendors: vcMap.get(it.item_id) ?? null,
      rule: it.rule, recommended_cents: it.recommended_cents, recommended_div_regular: recDivReg, flags: flagList,
      regular_section: regSection, regular_hk_code: reg?.hk_code ?? null, regular_display_name: it.regular_name,
      regular_upc: reg?.upc ?? null, regular_qty_008: reg?.qty_008 ?? null, regular_avg_cost_cents: reg?.avg_cost_cents ?? null,
      regular_our_cents: regOurCents, regular_price_from: reg?.price_from ?? null,
      regular_times_70: regTimes70, regular_times_75: regTimes75,
    };
  });

  exportRows.sort((a, b) => {
    const sa = SECTION_ORDER.indexOf(a.section ?? ""); const sb = SECTION_ORDER.indexOf(b.section ?? "");
    if (sa !== sb) return (sa < 0 ? 99 : sa) - (sb < 0 ? 99 : sb);
    if (a.brand !== b.brand) return a.brand.localeCompare(b.brand);
    return a.display_name.localeCompare(b.display_name);
  });

  return {
    rows: exportRows,
    snapshot_as_of: testersResult.snapshot_as_of ?? null,
    total: exportRows.length,
    with_vendor_1: exportRows.filter((r) => r.vendor1_cents != null).length,
    with_vendor_2: exportRows.filter((r) => r.vendor2_cents != null).length,
    with_sold: exportRows.filter((r) => r.sold_at_cents != null).length,
  };
}
