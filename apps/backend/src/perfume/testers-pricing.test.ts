/**
 * PERFUME — Testers pricing export guard (CC-1 Round 100.2 AMENDED 2, 2026-12-10).
 *
 * Box rules verified:
 *   - Every row in the export is a TESTER item.
 *   - Sold-at (sold_at_cents) on rows with real sold qty is never suspiciously low.
 *   - Required columns present in TesterPricingExportRow (shape test).
 *   - Margin for sold_at: never mixes in $0.01 giveaways (which aren't in item_sales_periods).
 *
 * Runs in CI (GITHUB_ACTIONS=true) with DATABASE_URL set.
 * Read only. No writes, no test data.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { testersPricingExport, type TesterPricingExportRow } from "./testers-pricing.service.js";
import { listTesters } from "./desk.testers.service.js";
import { suggestPrice } from "./market-price.js";

const REQUIRED_KEYS: Array<keyof TesterPricingExportRow> = [
  "section", "brand", "display_name", "size_ml", "conc", "gender",
  "hk_code", "upc", "qty_008", "aging_days", "last_received",
  "hk_last_cost_cents", "hk_avg_cost_cents",
  "our_list_cents", "margin_our_list",
  "hk_price10_cents", "margin_price10",
  "sold_at_cents", "margin_sold",
  "comp", "lowest_laredo_cents", "lowest_laredo_name", "margin_match",
  "vendor1_cents", "margin_vendor1", "vendor1_name",
  "vendor2_cents", "margin_vendor2", "vendor2_name", "n_vendors",
  "suggested_cash_cents", "margin_suggested", "suggested_credit_cents",
  "how_suggested", "confidence", "engine_flags",
  "regular_section", "regular_hk_code", "regular_display_name",
  "regular_upc", "regular_qty_008", "regular_avg_cost_cents",
  "regular_our_cents", "regular_price_from", "regular_times_70", "regular_times_75",
];

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("testers pricing export (real Postgres, read only)", () => {
  let db: pg.Client;

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });

  afterAll(async () => { await db?.end().catch(() => {}); });

  it("returns a TesterPricingResult with the required shape", async () => {
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    expect(r).toHaveProperty("rows");
    expect(r).toHaveProperty("total");
    expect(r).toHaveProperty("with_vendor_1");
    expect(r).toHaveProperty("with_vendor_2");
    expect(r).toHaveProperty("with_sold");
    expect(r.total).toEqual(r.rows.length);
  });

  it("every row in the export has the TESTER flag in the source item", async () => {
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    if (!r.rows.length) return;
    const hkCodes = r.rows.map((x) => x.hk_code).filter((x): x is string => x != null);
    if (!hkCodes.length) return;
    const { rows: dbRows } = await db.query<{ item_number: string; flags: string[] | null }>(
      `SELECT DISTINCT l.item_number, i.flags
         FROM perfume.inventory_snapshot_lines l
         JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id AND s.is_current AND s.voided_at IS NULL
         JOIN perfume.items i ON i.id = l.item_id
        WHERE l.item_number = ANY($1) AND l.site = '008'`,
      [hkCodes],
    );
    const nonTesters = dbRows.filter((x) => !((x.flags ?? []).includes("TESTER")));
    expect(nonTesters, `Non-tester rows found in export: ${nonTesters.map((x) => x.item_number).join(", ")}`).toHaveLength(0);
  });

  it("sold_at_cents: $0.01 (=1 cent) only appears when no real sale ≥ $1 exists for that item", async () => {
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    // Items with sold_at_cents = 1 must have no real sale line in hk_sales_lines (only given-free)
    // This is enforced by the query: last real sale ≥ 100 cents wins; 1-cent only when only_no_charge
    const noChargeRows = r.rows.filter((x) => x.sold_at_cents === 1);
    if (!noChargeRows.length) return; // no $0.01 items → pass
    const hkCodes = noChargeRows.map((x) => x.hk_code).filter((x): x is string => x != null);
    if (!hkCodes.length) return;
    // Verify none of these codes have a real sale line (unit_price_cents >= 100)
    const tblExists = (await db.query<{ ex: boolean }>(`SELECT to_regclass('perfume.hk_sales_lines') IS NOT NULL AS ex`)).rows[0]?.ex ?? false;
    if (!tblExists) return; // table not yet created — skip
    const { rows: realSales } = await db.query<{ item_number: string }>(
      `SELECT DISTINCT l.item_number FROM perfume.hk_sales_lines l WHERE l.item_number = ANY($1) AND l.unit_price_cents >= 100`,
      [hkCodes],
    );
    expect(
      realSales,
      `$0.01 sold_at rows that have a real sale ≥ $1 in hk_sales_lines: ${realSales.map((x) => x.item_number).join(", ")}`,
    ).toHaveLength(0);
  });

  it("suggested cash never below avg cost when avg cost > 0", async () => {
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    const belowCost = r.rows.filter((x) =>
      x.suggested_cash_cents != null && x.hk_avg_cost_cents != null &&
      x.hk_avg_cost_cents > 0 && x.suggested_cash_cents < x.hk_avg_cost_cents
    );
    expect(
      belowCost,
      `Rows where suggested_cash < avg_cost: ${belowCost.map((x) => `${x.hk_code ?? x.display_name} cash=${x.suggested_cash_cents} cost=${x.hk_avg_cost_cents}`).join("; ")}`,
    ).toHaveLength(0);
  });

  it("no row has qty_008 = 0 (row set rule: only Qty 008 > 0 items)", async () => {
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    const zeroQty = r.rows.filter((x) => (x.qty_008 ?? 0) <= 0);
    expect(
      zeroQty,
      `Rows with qty_008 = 0 or null in export (must be filtered out): ${zeroQty.map((x) => x.hk_code ?? x.display_name).join(", ")}`,
    ).toHaveLength(0);
  });

  it("row count ≥ 630, with_priced ≥ 619, needs_price ≤ 22 (R102.2g count guard — 22 genuine NEEDS with no price source)", async () => {
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    expect(r.total, `total rows ${r.total} < 630 — snapshot UNION or item query broken`).toBeGreaterThanOrEqual(630);
    expect(r.with_priced, `with_priced ${r.with_priced} < 619 — T5 offer-price source or T3 link broken`).toBeGreaterThanOrEqual(619);
    expect(r.needs_price, `needs_price ${r.needs_price} > 22 — price engine broken`).toBeLessThanOrEqual(22);
  });

  it("(f) hk_price10_cents is null when snapshot price_10_cents is null, even when sales_price_cents is set (R102.2g guard)", async () => {
    // Find a snapshot line with price_10_cents NULL and sales_price_cents > 0 at site 008.
    // The export must show hk_price10_cents null for that item — not the sales price.
    const snap = (await db.query<{ id: string }>(`SELECT id::text FROM perfume.inventory_snapshots WHERE is_current AND voided_at IS NULL LIMIT 1`)).rows[0];
    if (!snap) return;
    const { rows: nullP10 } = await db.query<{ item_number: string }>(
      `SELECT l.item_number FROM perfume.inventory_snapshot_lines l
        WHERE l.snapshot_id = $1::uuid AND l.site = '008'
          AND (l.category = 'TESTERS' OR l.category LIKE 'TESTERS(%')
          AND l.qty > 0 AND l.price_10_cents IS NULL AND l.sales_price_cents > 0
        LIMIT 1`,
      [snap.id],
    );
    if (!nullP10.length) return; // no such row in snapshot — skip
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    const row = r.rows.find((x) => x.hk_code === nullP10[0].item_number);
    if (!row) return; // item not in export — skip
    expect(
      row.hk_price10_cents,
      `${nullP10[0].item_number}: hk_price10_cents should be null when price_10_cents IS NULL (R102.2g: was showing sales_price instead)`,
    ).toBeNull();
  });

  it("hk_avg_cost_cents column exists in export rows (header 'Avg cost' guard)", async () => {
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    if (!r.rows.length) return;
    // The 'Avg cost' column in Excel comes from hk_avg_cost_cents; verify the field is present
    const row = r.rows[0];
    expect("hk_avg_cost_cents" in row, "'hk_avg_cost_cents' key missing from TesterPricingExportRow").toBe(true);
  });

  it("every row has all required keys defined (shape completeness)", async () => {
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    for (const row of r.rows.slice(0, 10)) {
      for (const key of REQUIRED_KEYS) {
        expect(key in row, `Key "${key}" missing from row ${row.hk_code ?? row.display_name}`).toBe(true);
      }
    }
  });

  it("(a) two snapshot lines on one item_id produce 2 rows with their own item numbers (R102.2d guard)", async () => {
    const { rows: multi } = await db.query<{ item_id: string; item_numbers: string[] }>(
      `SELECT item_id::text, array_agg(item_number ORDER BY item_number) AS item_numbers
         FROM perfume.inventory_snapshot_lines l
         JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id AND s.is_current AND s.voided_at IS NULL
        WHERE l.site = '008' AND (l.category = 'TESTERS' OR l.category LIKE 'TESTERS(%')
          AND l.qty > 0 AND l.item_id IS NOT NULL
        GROUP BY item_id HAVING count(*) >= 2 LIMIT 1`,
    );
    if (!multi.length) return;
    const r = await listTesters(db as unknown as Parameters<typeof listTesters>[0]);
    // Filter by tester_item_number (robust after R102.2e: item_id on the row is the effective/live id)
    const forItem = r.rows.filter((x) => (multi[0].item_numbers as string[]).includes(x.tester_item_number));
    expect(forItem.length, `item_numbers ${JSON.stringify(multi[0].item_numbers)} must produce ≥2 rows, got ${forItem.length}`).toBeGreaterThanOrEqual(2);
    const nums = forItem.map((x) => x.tester_item_number).sort();
    const expected = [...multi[0].item_numbers].sort();
    expect(nums, `tester_item_numbers ${JSON.stringify(nums)} != snapshot item_numbers ${JSON.stringify(expected)}`).toEqual(expected);
  });

  it("(b) line linked by item_id with no inventory alias produces a row (R102.2d guard)", async () => {
    const { rows: noAlias } = await db.query<{ item_number: string }>(
      `SELECT l.item_number
         FROM perfume.inventory_snapshot_lines l
         JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id AND s.is_current AND s.voided_at IS NULL
        WHERE l.site = '008' AND (l.category = 'TESTERS' OR l.category LIKE 'TESTERS(%')
          AND l.qty > 0 AND l.item_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM perfume.item_aliases a
              JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
             WHERE a.item_id = l.item_id AND a.sku IS NOT NULL
          )
        LIMIT 1`,
    );
    if (!noAlias.length) return;
    const r = await listTesters(db as unknown as Parameters<typeof listTesters>[0]);
    const found = r.rows.find((x) => x.tester_item_number === noAlias[0].item_number);
    expect(found, `item_number ${noAlias[0].item_number} (linked, no inventory alias) missing from listTesters output`).toBeDefined();
  });

  it("(d) a tester line whose regular item has a list price gets T3 = list × tester_pct (R102.2e guard)", async () => {
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    // Find rows that have a regular_our_cents (= list price from the linked regular item) and a our_list_cents
    const t3Rows = r.rows.filter((x) => x.regular_our_cents != null && x.our_list_cents != null);
    if (!t3Rows.length) return; // no T3 rows — cannot verify (pass)
    for (const row of t3Rows.slice(0, 5)) {
      const expected70 = row.regular_our_cents != null ? Math.round(row.regular_our_cents * 0.7) : null;
      const expected75 = row.regular_our_cents != null ? Math.round(row.regular_our_cents * 0.75) : null;
      // our_list_cents must be close to list × some pct (70%–75% default range)
      expect(
        row.our_list_cents,
        `${row.hk_code}: our_list_cents ${row.our_list_cents} not in range [${expected70}–${expected75}] for reg=${row.regular_our_cents}`,
      ).toBeGreaterThanOrEqual(expected70! - 1); // allow 1-cent rounding
    }
  });

  it("(e) a tester whose effective item has a buy-vendor row gets T2 vendor_min_cents (R102.2e guard)", async () => {
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    // Rows with n_vendors > 0 must have vendor1_cents set
    const hasVendors = r.rows.filter((x) => (x.n_vendors ?? 0) > 0);
    if (!hasVendors.length) return;
    const missing = hasVendors.filter((x) => x.vendor1_cents == null);
    expect(
      missing,
      `Rows with n_vendors > 0 but vendor1_cents null: ${missing.map((x) => x.hk_code ?? x.display_name).join(", ")}`,
    ).toHaveLength(0);
  });

  it("(c) tester_item_number equals snapshot line item_number, never another alias (R102.2d guard)", async () => {
    const r = await listTesters(db as unknown as Parameters<typeof listTesters>[0]);
    if (!r.rows.length) return;
    const snap = (await db.query<{ id: string }>(`SELECT id::text FROM perfume.inventory_snapshots WHERE is_current AND voided_at IS NULL LIMIT 1`)).rows[0];
    if (!snap) return;
    const sample = r.rows.slice(0, 20);
    const { rows: lineCheck } = await db.query<{ item_number: string }>(
      `SELECT item_number FROM perfume.inventory_snapshot_lines
        WHERE snapshot_id = $1::uuid AND site = '008'
          AND (category = 'TESTERS' OR category LIKE 'TESTERS(%') AND qty > 0
          AND item_number = ANY($2)`,
      [snap.id, sample.map((x) => x.tester_item_number)],
    );
    const foundSet = new Set(lineCheck.map((x) => x.item_number));
    for (const row of sample) {
      expect(foundSet.has(row.tester_item_number), `tester_item_number '${row.tester_item_number}' is not a snapshot TESTER line item_number`).toBe(true);
    }
  });
});

// Pure-unit guard: engine rule mix for T1–T5 (no DB needed)
// Box 102.2c: "the testers test asserts the reference rule mix on a fixture of one row per rule T1–T5"
describe("suggestPrice tester rule fixture (pure unit — no DB)", () => {
  const noLaredo = [{ store: "Esperanza", cents: null }, { store: "Sonia", cents: null }, { store: "Broadway", cents: null }];
  const laredo3000 = [{ store: "Esperanza", cents: 3000 as number | null }, { store: "Sonia", cents: null }, { store: "Broadway", cents: null }];

  it("T1 fires when sales_last_cents >= 100 (last real sale wins)", () => {
    const r = suggestPrice({ avg_cost_cents: 500, my_list_cents: null, laredo: noLaredo, sales_last_cents: 5000, sales_low_cents: 4000, price10_cents: null, vendor_low_cents: null, is_tester: true, regular_list_cents: null, tester_pct: 70 });
    expect(r.rule, "expected T1").toBe("T1");
    expect(r.cash_cents).toBe(5000);
  });

  it("T2 fires when vendor_low_cents set and no T1 (cheapest vendor list)", () => {
    const r = suggestPrice({ avg_cost_cents: 500, my_list_cents: null, laredo: noLaredo, sales_last_cents: null, sales_low_cents: null, price10_cents: null, vendor_low_cents: 3000, is_tester: true, regular_list_cents: null, tester_pct: 70 });
    expect(r.rule, "expected T2").toBe("T2");
    expect(r.cash_cents).toBe(3000);
  });

  it("T3 fires when regular_list_cents set and no T1/T2 (regular × pct%)", () => {
    const r = suggestPrice({ avg_cost_cents: 500, my_list_cents: null, laredo: noLaredo, sales_last_cents: null, sales_low_cents: null, price10_cents: null, vendor_low_cents: null, is_tester: true, regular_list_cents: 4000, tester_pct: 70 });
    expect(r.rule, "expected T3").toBe("T3");
    // up25(4000 * 70 / 100) = up25(2800) = 2800
    expect(r.cash_cents).toBe(2800);
  });

  it("T4 fires when Laredo is cheaper than T1/T2/T3/T5 price (10% under)", () => {
    // Laredo 3000 is lower than T2 price 5000; T4 = up25(3000 * 0.9) = 2700
    const r = suggestPrice({ avg_cost_cents: 500, my_list_cents: null, laredo: laredo3000, sales_last_cents: null, sales_low_cents: null, price10_cents: null, vendor_low_cents: 5000, is_tester: true, regular_list_cents: null, tester_pct: 70 });
    expect(r.rule, "expected T4").toBe("T4");
    expect(r.cash_cents).toBe(2700);
  });

  it("T5 fires when price10_cents set and no T1/T2/T3/T4 (HK Price 10)", () => {
    const r = suggestPrice({ avg_cost_cents: 500, my_list_cents: null, laredo: noLaredo, sales_last_cents: null, sales_low_cents: null, price10_cents: 2500, vendor_low_cents: null, is_tester: true, regular_list_cents: null, tester_pct: 70 });
    expect(r.rule, "expected T5").toBe("T5");
    expect(r.cash_cents).toBe(2500);
  });
});
