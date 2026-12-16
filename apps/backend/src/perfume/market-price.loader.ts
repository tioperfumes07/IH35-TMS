/**
 * PERFUME — market-price loader (L.101.1, CC-2 2026-12-10).
 * marketInputs(c, item_ids?) → Map<item_id, MarketInputs> for each item.
 *
 * Fields:
 *  avg_cost_cents  — current HK on-hand snapshot, warehouse 008, qty-weighted (L.132)
 *  my_list_cents   — current offer-list price (vendor kind='offer', is_current, lowest)
 *  laredo          — Esperanza / Omni / Broadway current sell-list prices (kind='sell',
 *                    roles ∋ 'wholesale', names exactly those three)
 *  sales_low_cents — cheapest hk_sales_lines line >= $1 (100 cents), linked by item_aliases
 *  sales_last_cents— price on the most-recent sale >= $1
 *  price10_cents   — inventory_snapshot_lines price_10_cents from current snapshot, site='008'
 *  vendor_low_cents— lowest LANDED current buy/both vendor price >= $1 (EXW landed, L.132)
 *  is_tester       — 'TESTER' in item.flags
 *  regular_list_cents — tester: regular_item_id's offer price
 *  tester_pct      — tester_pct_override ?? null (engine defaults 70)
 */
import type { PoolClient } from "pg";
import { landedCents, laredoStoreOf, type MarketInputs, type LaredoPrice } from "./market-price.js";

// ROUND 179.4: "Sonia" was Omni's list (owner 12-16 11:53 ET); the vendor is now named Omni, so the store is Omni.
const LAREDO_NAMES = ["Esperanza", "Omni", "Broadway"] as const;

export async function marketInputs(c: PoolClient, item_ids?: string[]): Promise<Map<string, MarketInputs>> {
  // 1. Load all relevant items (tester + regular info)
  const itemsQ = item_ids?.length
    ? await c.query<{ id: string; flags: string[]; regular_item_id: string | null; tester_pct_override: number | null }>(
        `SELECT i.id::text, i.flags, i.regular_item_id::text, i.tester_pct_override::float8
           FROM perfume.items i WHERE i.id = ANY($1::uuid[]) AND i.merged_into_id IS NULL`, [item_ids])
    : await c.query<{ id: string; flags: string[]; regular_item_id: string | null; tester_pct_override: number | null }>(
        `SELECT i.id::text, i.flags, i.regular_item_id::text, i.tester_pct_override::float8
           FROM perfume.items i WHERE i.merged_into_id IS NULL`);

  const items = itemsQ.rows;
  if (!items.length) return new Map();
  const ids = items.map((r) => r.id);
  const testerRegularIds = [...new Set(items.map((r) => r.regular_item_id).filter(Boolean) as string[])];
  const allLookupIds = [...new Set([...ids, ...testerRegularIds])];

  // 2. avg_cost_cents from item_stock (HK site 008)
  // L.132: HK average cost = the current HK on-hand snapshot at warehouse 008 (same source as the exports);
  // perfume.item_stock is the app's own ledger and holds no 008 cost.
  const stockQ = (await c.query<{ item_id: string; avg_cost_cents: number }>(
    `SELECT l.item_id::text,
            round(sum(l.avg_cost_cents * l.qty) / NULLIF(sum(l.qty), 0))::int AS avg_cost_cents
       FROM perfume.inventory_snapshot_lines l
       JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id AND s.is_current AND s.voided_at IS NULL
      WHERE l.item_id = ANY($1::uuid[]) AND l.site = '008' AND l.avg_cost_cents IS NOT NULL AND l.qty > 0
      GROUP BY l.item_id`,
    [ids]
  )).rows.filter((r) => r.avg_cost_cents != null);
  const avgCostMap = new Map(stockQ.map((r) => [r.item_id, r.avg_cost_cents]));

  // 3. my_list_cents (offer list, is_current, lowest price > 0)
  const myListQ = (await c.query<{ item_id: string; price_cents: number }>(
    `SELECT DISTINCT ON (r.item_id) r.item_id::text, r.price_cents::int
       FROM perfume.price_list_rows r
       JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
       JOIN perfume.vendors v ON v.id = l.vendor_id AND v.kind = 'offer'
      WHERE r.item_id = ANY($1::uuid[]) AND r.price_cents > 0
      ORDER BY r.item_id, r.price_cents ASC`,
    [allLookupIds]
  )).rows;
  const myListMap = new Map(myListQ.map((r) => [r.item_id, r.price_cents]));

  // 4. Laredo prices (Esperanza / Omni / Broadway, kind='sell', roles ∋ 'wholesale')
  // L.139: match the store by name (vendor names are "La Esperanza Fragrances (…)", "Broadway (wholesale competition)", "Omni (wholesale competition)").
  const laredoVendors = (await c.query<{ id: string; name: string }>(
    `SELECT v.id::text, v.name FROM perfume.vendors v
      WHERE v.kind = 'sell' AND 'wholesale' = ANY(v.roles) AND v.archived_at IS NULL`
  )).rows.filter((v) => laredoStoreOf(v.name) != null);
  const laredoIdToName = new Map(laredoVendors.map((v) => [v.id, laredoStoreOf(v.name)!]));
  const laredoIds = laredoVendors.map((v) => v.id);

  const laredoQ = (await c.query<{ item_id: string; vendor_id: string; price_cents: number }>(
    `SELECT DISTINCT ON (r.item_id, l.vendor_id) r.item_id::text, l.vendor_id::text, r.price_cents::int
       FROM perfume.price_list_rows r
       JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
      WHERE r.item_id = ANY($1::uuid[]) AND l.vendor_id = ANY($2::uuid[]) AND r.price_cents > 0
      ORDER BY r.item_id, l.vendor_id, r.price_cents ASC`,
    [allLookupIds, laredoIds]
  )).rows;
  // group by item_id
  const laredoMap = new Map<string, Array<{ store: string; cents: number }>>();
  for (const r of laredoQ) {
    const name = laredoIdToName.get(r.vendor_id);
    if (!name) continue;
    if (!laredoMap.has(r.item_id)) laredoMap.set(r.item_id, []);
    laredoMap.get(r.item_id)!.push({ store: name, cents: r.price_cents });
  }
  // fill missing Laredo stores with null so the engine always sees all 3
  const fillLaredo = (item_id: string): LaredoPrice[] => {
    const present = laredoMap.get(item_id) ?? [];
    const presentNames = new Set(present.map((l) => l.store));
    const full: LaredoPrice[] = [...present];
    for (const name of LAREDO_NAMES) if (!presentNames.has(name)) full.push({ store: name, cents: null });
    return full;
  };

  // 5. sales_low / sales_last from hk_sales_lines (via item_aliases vendor kind='inventory')
  const salesQ = (await c.query<{ item_id: string; sales_low: number | null; sales_last: number | null }>(
    `SELECT a.item_id::text,
            min(sl.unit_price_cents) FILTER (WHERE sl.unit_price_cents >= 100)::int AS sales_low,
            (array_agg(sl.unit_price_cents ORDER BY sl.ship_date DESC, sl.unit_price_cents)
              FILTER (WHERE sl.unit_price_cents >= 100))[1]::int AS sales_last
       FROM perfume.item_aliases a
       JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
       JOIN perfume.hk_sales_lines sl ON sl.item_number = a.sku
      WHERE a.item_id = ANY($1::uuid[]) AND a.sku IS NOT NULL
      GROUP BY a.item_id`,
    [ids]
  )).rows;
  const salesLowMap = new Map<string, number | null>(salesQ.map((r) => [r.item_id, r.sales_low ?? null]));
  const salesLastMap = new Map<string, number | null>(salesQ.map((r) => [r.item_id, r.sales_last ?? null]));

  // 6. price10_cents from current inventory_snapshot_lines site='008'
  // L.140: Price 10 straight from the current HK snapshot lines linked to the item (as the exports read it); the alias-only join
  // missed HK numbers with no inventory alias (e.g. Burberry Men tester 16974: Price 10 $17.00 in the file, null here).
  const price10Q = (await c.query<{ item_id: string; price10: number }>(
    // L.148: Price 10 is an HK item price, not a warehouse price (identical across sites for 3,848 of 3,858 HK numbers, measured 12-12).
    // 008 with stock first; otherwise any line of the item in the current report. Measured: 2,424 items had Price 10 only off 008, e.g.
    // CK One Summer tester — 008 line HK 39776 has none; its HK 104113/103103/41032 carry $18/$15/$15 (file priced it, app said NEEDS).
    `SELECT l.item_id::text,
            COALESCE(min(l.price_10_cents) FILTER (WHERE l.site = '008' AND l.qty > 0), min(l.price_10_cents))::int AS price10
       FROM perfume.inventory_snapshot_lines l
       JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id AND s.is_current AND s.voided_at IS NULL
      WHERE l.item_id = ANY($1::uuid[]) AND l.price_10_cents > 0
      GROUP BY l.item_id`,
    [ids]
  )).rows;
  const price10Map = new Map(price10Q.map((r) => [r.item_id, r.price10]));

  // 7. vendor_low_cents (buy/both or purchase role, is_current, lowest >= $1)
  // L.132: the cheapest vendor is the cheapest LANDED in Laredo (EXW list × 1.10 + $1, up to $0.25), as in the exports.
  const vendorQ = (await c.query<{ item_id: string; price_cents: number; exw_country: string | null }>(
    `SELECT r.item_id::text, r.price_cents::int, v.exw_country
       FROM perfume.price_list_rows r
       JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
       JOIN perfume.vendors v ON v.id = l.vendor_id AND v.archived_at IS NULL
         AND ('purchase' = ANY(v.roles) OR v.kind IN ('buy', 'both'))
      WHERE r.item_id = ANY($1::uuid[]) AND r.price_cents >= 100`,
    [ids]
  )).rows;
  const vendorLowMap = new Map<string, number>();
  for (const r of vendorQ) {
    const landed = landedCents(r.price_cents, r.exw_country);
    const cur = vendorLowMap.get(r.item_id);
    if (cur == null || landed < cur) vendorLowMap.set(r.item_id, landed);
  }

  // 8. Build output map
  const result = new Map<string, MarketInputs>();
  for (const item of items) {
    const isTester = (item.flags ?? []).includes("TESTER");
    const regularListCents = item.regular_item_id ? (myListMap.get(item.regular_item_id) ?? null) : null;
    result.set(item.id, {
      avg_cost_cents:   avgCostMap.get(item.id)   ?? null,
      my_list_cents:    myListMap.get(item.id)     ?? null,
      // L.141: a tester the store does not list uses the store's price for its regular bottle (same rule as the testers file).
      laredo:           isTester && item.regular_item_id
        ? fillLaredo(item.id).map((l) => (l.cents != null ? l : { store: l.store, cents: fillLaredo(item.regular_item_id!).find((r) => r.store === l.store)?.cents ?? null }))
        : fillLaredo(item.id),
      sales_low_cents:  salesLowMap.get(item.id)  ?? null,
      sales_last_cents: salesLastMap.get(item.id) ?? null,
      price10_cents:    price10Map.get(item.id)   ?? null,
      vendor_low_cents: vendorLowMap.get(item.id) ?? null,
      is_tester:        isTester,
      regular_list_cents: regularListCents,
      tester_pct:       item.tester_pct_override ?? null,
    });
  }
  return result;
}
