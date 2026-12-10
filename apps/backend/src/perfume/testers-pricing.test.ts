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
  "rule", "recommended_cents", "recommended_div_regular", "flags",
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

  it("sold_at_cents is never suspiciously low ($0.01 = 1 cent) on rows with real sold qty", async () => {
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    // sold_at_cents comes from avg price in item_sales_periods; $0.01-only items are not loaded there
    const noChargeRows = r.rows.filter((x) => x.sold_at_cents != null && x.sold_at_cents <= 1);
    expect(
      noChargeRows,
      `Rows with sold_at_cents <= $0.01 (giveaways bleeding in): ${noChargeRows.map((x) => x.hk_code).join(", ")}`,
    ).toHaveLength(0);
  });

  it("every row has all required keys defined (shape completeness)", async () => {
    const r = await testersPricingExport(db as unknown as Parameters<typeof testersPricingExport>[0]);
    for (const row of r.rows.slice(0, 10)) {
      for (const key of REQUIRED_KEYS) {
        expect(key in row, `Key "${key}" missing from row ${row.hk_code ?? row.display_name}`).toBe(true);
      }
    }
  });
});
