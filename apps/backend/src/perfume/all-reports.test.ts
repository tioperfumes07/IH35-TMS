/**
 * ALL-REPORTS WORKBOOK GUARD (R100.1 + R102.1 — 2026-12-10)
 * Asserts: 9 tab names, tab-2 headers, frag/acc exclusive, qty-0 excluded,
 *          cost from HK Cost col-5, tabs 6/7/9 non-empty when source has ≥ 2 items.
 * Real Postgres, one transaction rolled back; test rows only (ZZR…), never prod data.
 */
import pg from "pg";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createItem } from "./items.service.js";
import { buildAllReportsWorkbook, TAB_NAMES, TAB2_COLS, WHOLESALE_LEVEL_ID, allReportsRowsFull, mergeByItem } from "./all-reports.service.js";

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
      ON CONFLICT DO NOTHING`, [WHOLESALE_LEVEL_ID]);

    // Create a test snapshot with on-hand data
    const snap = (await db.query<{ id: string }>(`
      INSERT INTO perfume.inventory_snapshots (as_of, label, is_current)
      VALUES ('2026-12-07', 'ZZR Test Dec', true) RETURNING id`)).rows[0]!;
    snapId = snap.id;
  }, 30000);

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("workbook has exactly 12 tabs with correct names (L.135 adds 3 sales tabs)", async () => {
    const a = (await createItem(db as never, U, { brand: "ZZR", name: "ALPHA TEST", size_ml: 100, conc: "EDP", gender: "M", tio_code: "ZZR-AR001" })).id;
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents)
      VALUES ($1, $2, 'ZZR-AR001', 'ALPHA TEST', '008', 2, 2000)`, [snapId, a]);

    const buf = await buildAllReportsWorkbook(db as never);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);

    expect(wb.worksheets.map((ws) => ws.name)).toEqual([...TAB_NAMES]);
  });

  it("L.135 sales tabs total HK invoiced lines as LINE totals (net − cost)", async () => {
    const imp = (await db.query<{ id: string }>(`INSERT INTO perfume.hk_sales_line_imports (imported_by, ship_date_min, ship_date_max, row_count)
      VALUES ($1, '2026-10-02', '2026-10-02', 1) RETURNING id`, [U])).rows[0]!.id;
    await db.query(`INSERT INTO perfume.hk_sales_lines (import_id, sales_order, ship_date, site, warehouse, item_number, description, category, unit_price_cents, qty, net_cents, cost_cents)
      VALUES ($1, 'ZZR-SO1', '2026-10-02', '008', '008', 'ZZR-S1', 'ZZR SALES TEST', 'EDT', 2100, 19, 39900, 29450)`, [imp]);
    const buf = await buildAllReportsWorkbook(db as never);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.getWorksheet("Sales by item")!;
    let found: ExcelJS.Row | null = null;
    ws.eachRow((r) => { if (r.getCell(1).value === "ZZR-S1") found = r; });
    expect(found).not.toBeNull();
    expect(found!.getCell(5).value).toBe(19);
    expect(found!.getCell(6).value).toBe(399);
    expect(found!.getCell(7).value).toBe(294.5);
    expect(found!.getCell(8).value).toBeCloseTo(104.5, 2);
    expect(wb.getWorksheet("Sales by month")).toBeTruthy();
    expect(wb.getWorksheet("Sales by warehouse")).toBeTruthy();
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
      VALUES ($1, $2, 'ZZR-AR003', 'GAMMA Men EDP', '008', 3, 3600)`, [snapId, a]);

    // VARIOUS item → tab acc
    const b = (await createItem(db as never, U, { brand: "ZZR", name: "BAG VARIOUS", tio_code: "ZZR-AR004" })).id;
    await db.query(`UPDATE perfume.items SET flags = ARRAY['VARIOUS'] WHERE id = $1`, [b]);
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents)
      VALUES ($1, $2, 'ZZR-AR004', 'BAG VARIOUS', '008', 5, 1500)`, [snapId, b]);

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

  // (a) Defect 1 guard: item with SUM(qty)=0 across all sites produces no row
  it("(a) item with qty 0 at all sites is excluded; item with qty>0 at a non-008 site is included", async () => {
    const z = (await createItem(db as never, U, { brand: "ZZR", name: "ZERO STOCK EDP", size_ml: 100, conc: "EDP", gender: "M", tio_code: "ZZR-AR010" })).id;
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents)
      VALUES ($1, $2, 'ZZR-AR010', 'ZERO STOCK EDP', '008', 0, 0)`, [snapId, z]);
    const rows = await allReportsRowsFull(db as never);
    expect(rows.some((r) => r.item_id === z)).toBe(false);
  });

  // (b) Defect 2 guard: avg_cost = HK Cost (avg_cost_cents col 5 of snapshot), null cost ≠ FREE GOODS
  it("(b) avg_cost equals HK Cost; null HK Cost does not produce FREE GOODS flag", async () => {
    const c1 = (await createItem(db as never, U, { brand: "ZZR", name: "COST ITEM EDP", size_ml: 100, conc: "EDP", gender: "M", tio_code: "ZZR-AR011" })).id;
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents, avg_cost_cents)
      VALUES ($1, $2, 'ZZR-AR011', 'COST ITEM EDP', '008', 2, 3290, 1645)`, [snapId, c1]);

    const c2 = (await createItem(db as never, U, { brand: "ZZR", name: "NULL COST EDP", size_ml: 50, conc: "EDP", gender: "W", tio_code: "ZZR-AR012" })).id;
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents, avg_cost_cents)
      VALUES ($1, $2, 'ZZR-AR012', 'NULL COST EDP', '008', 1, 0, NULL)`, [snapId, c2]);

    const rows = await allReportsRowsFull(db as never);
    const r1 = rows.find((r) => r.item_id === c1);
    const r2 = rows.find((r) => r.item_id === c2);

    expect(r1?.avg_cost_cents).toBe(1645);
    expect(r2?.avg_cost_cents).toBeNull();
    // null cost must not produce FREE GOODS label
    expect(r2?.sug_flags.some((f) => f.includes("FREE GOODS"))).toBe(false);
  });

  // R102.1f guard (e): GWP + no size_ml → Accessories (bag/pouch with no ml)
  it("(e) GWP HK category no size_ml lands in Accessories", async () => {
    const g1 = (await createItem(db as never, U, { brand: "ZZR", name: "GWP BAG SET", tio_code: "ZZR-AR020" })).id;
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents, category)
      VALUES ($1, $2, 'ZZR-AR020', 'GWP BAG SET', '008', 2, 400, 'GIFT WITH PURCHASE')`, [snapId, g1]);
    const rows = await allReportsRowsFull(db as never);
    const r = rows.find((row) => row.item_id === g1);
    expect(r?.tab).toBe("acc");
  });

  // R102.1f guard (f): GWP + size_ml > 0 → Perfumes (body lotion 50ml, shower gel 100ml etc.)
  it("(f) GWP HK category with size_ml lands in Perfumes", async () => {
    const g2 = (await createItem(db as never, U, { brand: "ZZR", name: "GWP BODY LOTION", size_ml: 50, tio_code: "ZZR-AR021" })).id;
    await db.query(`UPDATE perfume.items SET flags = ARRAY['VARIOUS'] WHERE id = $1`, [g2]);
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents, category)
      VALUES ($1, $2, 'ZZR-AR021', 'GWP BODY LOTION', '008', 1, 500, 'GIFT WITH PURCHASE')`, [snapId, g2]);
    const rows = await allReportsRowsFull(db as never);
    const r = rows.find((row) => row.item_id === g2);
    expect(r?.tab).toBe("frag");
  });

  // R102.1f guard (h): GWP + EDP conc but no size_ml → Accessories (pouch typed as EDP, no ml)
  it("(h) GWP HK category EDP conc but no size_ml lands in Accessories", async () => {
    const g4 = (await createItem(db as never, U, { brand: "ZZR", name: "GWP POUCH EDP", conc: "EDP", gender: "W", tio_code: "ZZR-AR023" })).id;
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents, category)
      VALUES ($1, $2, 'ZZR-AR023', 'GWP POUCH EDP', '008', 1, 100, 'GIFT WITH PURCHASE')`, [snapId, g4]);
    const rows = await allReportsRowsFull(db as never);
    const r = rows.find((row) => row.item_id === g4);
    expect(r?.tab).toBe("acc");
  });

  // R102.1e guard (c): HK category "SETS" + VARIOUS desk flag → Perfumes & body
  it("(g) SETS HK category VARIOUS-flagged item lands in Perfumes", async () => {
    const g3 = (await createItem(db as never, U, { brand: "ZZR", name: "SETS GIFT VARIOUS", tio_code: "ZZR-AR022" })).id;
    await db.query(`UPDATE perfume.items SET flags = ARRAY['VARIOUS'] WHERE id = $1`, [g3]);
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents, category)
      VALUES ($1, $2, 'ZZR-AR022', 'SETS GIFT VARIOUS', '008', 3, 900, 'SETS')`, [snapId, g3]);
    const rows = await allReportsRowsFull(db as never);
    const r = rows.find((row) => row.item_id === g3);
    expect(r?.tab).toBe("frag");
  });

  // (d) Latest-snapshot guard: item on hand only in an older snapshot does not appear
  it("(d) item on hand only in an older snapshot does not appear when a newer snapshot exists", async () => {
    // Create a newer empty snapshot (is_current stays false — simulates import that flip failed)
    await db.query(`INSERT INTO perfume.inventory_snapshots (as_of, label) VALUES ('2026-12-10', 'ZZR Test Dec New')`);
    const z = (await createItem(db as never, U, { brand: "ZZR", name: "OLD SNAP EDP", size_ml: 100, conc: "EDP", gender: "M", tio_code: "ZZR-AR015" })).id;
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents)
      VALUES ($1, $2, 'ZZR-AR015', 'OLD SNAP EDP', '008', 5, 1000)`, [snapId, z]);
    const rows = await allReportsRowsFull(db as never);
    expect(rows.some((r) => r.item_id === z)).toBe(false);
  });

  // (c) Defect 3 guard: tabs 6/7/9 have ≥ 2 data rows when source has ≥ 2 on-hand items
  it("(c) Inventory status / Price book / Families tabs each have ≥ 2 data rows when ≥ 2 on-hand items exist", async () => {
    // Insert 2 more items with offer prices to satisfy price book.
    // Use a fresh snapshot with as_of=2026-12-12 (newer than any created by earlier tests) so the
    // allReportsRowsFull CTE (ORDER BY as_of DESC LIMIT 1) picks this snapshot, not the empty 2026-12-10 one from test (d).
    const snap2Id = (await db.query<{ id: string }>(`INSERT INTO perfume.inventory_snapshots (as_of, label) VALUES ('2026-12-12', 'ZZR Test Dec C') RETURNING id`)).rows[0]!.id;
    const p1 = (await createItem(db as never, U, { brand: "ZZR", name: "PRICED ALPHA EDP", size_ml: 100, conc: "EDP", gender: "M", tio_code: "ZZR-AR013" })).id;
    const p2 = (await createItem(db as never, U, { brand: "ZZR2", name: "PRICED BETA EDP", size_ml: 50, conc: "EDP", gender: "W", tio_code: "ZZR-AR014" })).id;
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents, avg_cost_cents)
      VALUES ($1, $2, 'ZZR-AR013', 'PRICED ALPHA EDP', '008', 3, 4500, 1500)`, [snap2Id, p1]);
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents, avg_cost_cents)
      VALUES ($1, $2, 'ZZR-AR014', 'PRICED BETA EDP', '008', 2, 2800, 1400)`, [snap2Id, p2]);
    // Add offer price list rows so price book tab picks them up
    const vendor = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ('ZZR Offer', 'offer') RETURNING id`)).rows[0]!;
    const list = (await db.query<{ id: string }>(`INSERT INTO perfume.price_lists (vendor_id, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents, is_current) VALUES ($1, '2026-12-01', 'zzr-offer.xlsx', 'xlsx', 1, 1, 0, 0, 0, true) RETURNING id`, [vendor.id])).rows[0]!;
    await db.query(`INSERT INTO perfume.price_list_rows (list_id, row_no, raw, description, identity_key, loose_key, item_id, price_cents, match_status) VALUES ($1, 1, '{}', 'PRICED ALPHA EDP', 'ZZR|PRICED ALPHA EDP|100|EDP|M|', 'PRICED ALPHA EDP|100|EDP|M|', $2, 2500, 'matched'), ($1, 2, '{}', 'PRICED BETA EDP', 'ZZR2|PRICED BETA EDP|50|EDP|W|', 'PRICED BETA EDP|50|EDP|W|', $3, 1800, 'matched')`, [list.id, p1, p2]);

    const buf = await buildAllReportsWorkbook(db as never);
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(buf);

    const invWs = wb2.getWorksheet("Inventory status")!;
    const pbWs = wb2.getWorksheet("Price book")!;
    const famWs = wb2.getWorksheet("Families")!;

    // Data rows = all rows except header (row 1) and total (last row)
    const dataRows = (ws: ExcelJS.Worksheet) => ws.rowCount - 2; // header + total
    expect(dataRows(invWs)).toBeGreaterThanOrEqual(2);
    expect(dataRows(pbWs)).toBeGreaterThanOrEqual(2);
    expect(dataRows(famWs)).toBeGreaterThanOrEqual(2);
  });

  // B5 guard (L.109.1): one app item with two HK numbers → no item_id appears twice in Perfumes & body / Inventory status / Price book
  it("(B5) one app item linked to two HK numbers appears exactly once in Perfumes & body, Inventory status, and Price book", async () => {
    const snap3Id = (await db.query<{ id: string }>(`INSERT INTO perfume.inventory_snapshots (as_of, label) VALUES ('2026-12-13', 'ZZR Test Dec B5') RETURNING id`)).rows[0]!.id;
    const dual = (await createItem(db as never, U, { brand: "ZZR", name: "DUAL HK EDP", size_ml: 100, conc: "EDP", gender: "M", tio_code: "ZZR-B5A" })).id;
    // Two HK numbers linked to the SAME app item
    await db.query(`INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_id, item_number, product_name, site, qty, value_cents, avg_cost_cents)
      VALUES ($1, $2, 'ZZR-B5A', 'DUAL HK EDP', '008', 10, 15000, 1500),
             ($1, $2, 'ZZR-B5B', 'DUAL HK EDP VARIANT', '008', 5, 7000, 1400)`, [snap3Id, dual]);
    const vendor2 = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ('ZZR B5 Offer', 'offer') RETURNING id`)).rows[0]!;
    const list2 = (await db.query<{ id: string }>(`INSERT INTO perfume.price_lists (vendor_id, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents, is_current) VALUES ($1, '2026-12-01', 'zzr-b5.xlsx', 'xlsx', 1, 1, 0, 0, 0, true) RETURNING id`, [vendor2.id])).rows[0]!;
    await db.query(`INSERT INTO perfume.price_list_rows (list_id, row_no, raw, description, identity_key, loose_key, item_id, price_cents, match_status) VALUES ($1, 1, '{}', 'DUAL HK EDP', 'ZZR|DUAL HK EDP|100|EDP|M|', 'DUAL HK EDP|100|EDP|M|', $2, 2500, 'matched')`, [list2.id, dual]);

    const buf = await buildAllReportsWorkbook(db as never);
    const wb3 = new ExcelJS.Workbook();
    await wb3.xlsx.load(buf);

    // Count rows whose item_number (col 1) starts with ZZR-B5 — should be 1 merged row in each tab
    const countB5Rows = (ws: ExcelJS.Worksheet) => {
      let count = 0;
      ws.eachRow((r, i) => {
        if (i > 1 && typeof r.getCell(1).value === "string" && (r.getCell(1).value as string).startsWith("ZZR-B5")) count++;
      });
      return count;
    };
    expect(countB5Rows(wb3.getWorksheet("Perfumes & body")!)).toBe(1);
    expect(countB5Rows(wb3.getWorksheet("Inventory status")!)).toBe(1);
    expect(countB5Rows(wb3.getWorksheet("Price book")!)).toBe(1);
  });

  // mergeByItem unit test (pure, no DB)
  it("mergeByItem: two rows same item_id → one row; HK numbers joined; qty summed; avg_cost weighted", () => {
    const base = { display_name: "TEST", brand: "ZZR", gender: null, size_ml: null, conc: null, upc: null, flags: null,
      category: null, hk_category: null, on_order: 0, last_received: null, last_cost_cents: null,
      original_list_cents: null, price_10_cents: null, offer_price_cents: null,
      sug_cash_cents: null, sug_credit_cents: null, sug_rule: "", sug_reason: "", sug_confidence: "", sug_flags: [],
      laredo_esp: null, laredo_son: null, laredo_bwy: null, laredo_omn: null, aging_days_008: null,
      buy_low1: null, buy_low1_vendor: null, buy_low1_exw: null, buy_low1_landed: null,
      buy_low2: null, buy_low2_vendor: null, buy_low2_exw: null, buy_low2_landed: null,
      buy_vendor_count: 0, kind: "Perfume Men" as const, tab: "frag" as const };
    const r1 = { ...base, item_id: "aaa", item_number: "HK-A", qty_all: 10, qty_008: 10, avg_cost_cents: 1000 };
    const r2 = { ...base, item_id: "aaa", item_number: "HK-B", qty_all: 5, qty_008: 5, avg_cost_cents: 2000 };
    const r3 = { ...base, item_id: "bbb", item_number: "HK-C", qty_all: 3, qty_008: 3, avg_cost_cents: 500 };
    const result = mergeByItem([r1, r2, r3]);
    expect(result).toHaveLength(2);
    const merged = result.find((r) => r.item_id === "aaa")!;
    expect(merged.qty_all).toBe(15);
    expect(merged.qty_008).toBe(15);
    // weighted avg: (1000×10 + 2000×5) / 15 = 20000/15 ≈ 1333
    expect(merged.avg_cost_cents).toBe(1333);
    // HK numbers: HK-A first (qty 10 > 5)
    expect(merged.item_number).toBe("HK-A / HK-B");
    expect(result.find((r) => r.item_id === "bbb")).toBeTruthy();
  });
});
