/**
 * ALL-REPORTS WORKBOOK GUARD (ROUND 100.1 AMENDED — 2026-12-10)
 * Asserts: 9 tab names, tab-2 column headers, every on-hand item in exactly one of tab 2/3.
 * Real Postgres, one transaction rolled back; test rows only (ZZR…), never prod data.
 */
import pg from "pg";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createItem } from "./items.service.js";
import { buildAllReportsWorkbook, TAB_NAMES, TAB2_COLS, WHOLESALE_LEVEL_ID, allReportsRowsFull } from "./all-reports.service.js";

const U = TEST_OWNER_USER_ID;
const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("all-reports workbook (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let snapId: string;

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");

    // Ensure the wholesale level exists
    await db.query(`INSERT INTO perfume.price_levels (id, name, channel, method, pct, cost_basis, tester_pct, active)
      VALUES ($1, 'Wholesale', 'wholesale', 'margin', 22, 'avg', 70, true)
      ON CONFLICT (id) DO NOTHING`, [WHOLESALE_LEVEL_ID]);

    // Create a test snapshot with on-hand data
    const snap = (await db.query<{ id: string }>(`
      INSERT INTO perfume.inventory_snapshots (as_of, label, is_current)
      VALUES ('2026-12-07', 'ZZR Test Dec', true) RETURNING id`)).rows[0]!;
    snapId = snap.id;
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("workbook has exactly 9 tabs with correct names", async () => {
    const a = (await createItem(db as never, U, { brand: "ZZR", name: "ALPHA TEST", size_ml: 100, conc: "EDP", gender: "M", tio_code: "ZZR-AR001" })).id;
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents)
      VALUES ($1, $2, 'ZZR-AR001', 'ALPHA TEST', '001', 2, 2000)`, [snapId, a]);

    const buf = await buildAllReportsWorkbook(db as never);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);

    expect(wb.worksheets.map((ws) => ws.name)).toEqual([...TAB_NAMES]);
  });

  it("tab 2 has correct column headers", async () => {
    const buf = await buildAllReportsWorkbook(db as never);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);

    const ws = wb.getWorksheet("Perfumes & body")!;
    expect(ws).toBeTruthy();
    const headerRow = ws.getRow(1).values as (string | undefined)[];
    const headers = headerRow.slice(1).filter(Boolean);
    expect(headers).toEqual([...TAB2_COLS]);
  });

  it("every on-hand item in snapshot lands in exactly one of tab 2 or tab 3", async () => {
    // regular perfume → tab frag
    const a = (await createItem(db as never, U, { brand: "ZZR", name: "GAMMA Men EDP", size_ml: 100, conc: "EDP", gender: "M", tio_code: "ZZR-AR003" })).id;
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents)
      VALUES ($1, $2, 'ZZR-AR003', 'GAMMA Men EDP', '001', 3, 3600)`, [snapId, a]);

    // VARIOUS item → tab acc
    const b = (await createItem(db as never, U, { brand: "ZZR", name: "BAG VARIOUS", tio_code: "ZZR-AR004" })).id;
    await db.query(`UPDATE perfume.items SET flags = ARRAY['VARIOUS'] WHERE id = $1`, [b]);
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents)
      VALUES ($1, $2, 'ZZR-AR004', 'BAG VARIOUS', '001', 5, 1500)`, [snapId, b]);

    const rows = await allReportsRowsFull(db as never);
    const testIds = new Set([a, b]);
    const mine = rows.filter((r) => r.item_id != null && testIds.has(r.item_id));

    const rowA = mine.find((r) => r.item_id === a);
    const rowB = mine.find((r) => r.item_id === b);
    expect(rowA?.tab).toBe("frag");
    expect(rowB?.tab).toBe("acc");

    // No item appears in both tabs
    const fragIds = new Set(rows.filter((r) => r.tab === "frag").map((r) => r.item_id));
    const accIds = new Set(rows.filter((r) => r.tab === "acc").map((r) => r.item_id));
    for (const id of fragIds) expect(accIds.has(id)).toBe(false);
  });
});
