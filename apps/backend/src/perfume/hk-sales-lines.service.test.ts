/**
 * L.109.2 — hk-sales-lines: source_row_ordinal assigned correctly; no ON CONFLICT DO NOTHING.
 * Root cause: the old UNIQUE (sales_order, item_number, ship_date, unit_price_cents, qty) dropped
 * 54 real lines per import when the same item appeared twice at the same price from a different warehouse.
 * Fix: source_row_ordinal (1-based row in source file) + migration 202617760100 swaps the unique key
 * to (import_id, source_row_ordinal). Service sends source_row_ordinal in every INSERT.
 */
import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parseHkSalesXlsx } from "./hk-sales-lines.service.js";

async function buildXlsx(dataRows: Array<[string, string, string, string, string, string, string, string, number, number, number, number]>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Invoiced Lines");
  ws.addRow(["Sales order", "Ship date", "Site", "Warehouse", "Item number", "Item description", "Category", "Main category", "Sales price", "Invoiced qty", "Invoiced net", "Invoiced cost"]);
  for (const r of dataRows) ws.addRow(r);
  const buf = Buffer.from(await wb.xlsx.writeBuffer() as ArrayBuffer);
  return buf;
}

describe("L.109.2 hk-sales-lines source_row_ordinal", () => {
  it("assigns 1-based ordinals starting from 1 for the first data row", async () => {
    const rows: Array<[string, string, string, string, string, string, string, string, number, number, number, number]> = [
      ["SO-001", "2026-11-01", "008", "229", "105909", "VERSACE EROS TESTER 100ML", "Testers", "F&B", 28.00, 1, 28.00, 15.00],
      ["SO-001", "2026-11-01", "008", "231", "105909", "VERSACE EROS TESTER 100ML", "Testers", "F&B", 20.00, 1, 20.00, 15.00],
      ["SO-002", "2026-11-02", "008", "229", "55697", "CK BE TESTER 100ML", "Testers", "F&B", 8.95, 1, 8.95, 4.00],
    ];
    const buf = await buildXlsx(rows);
    const lines = await parseHkSalesXlsx(buf);
    expect(lines).toHaveLength(3);
    expect(lines[0]!.source_row_ordinal).toBe(1);
    expect(lines[1]!.source_row_ordinal).toBe(2);
    expect(lines[2]!.source_row_ordinal).toBe(3);
  });

  it("two rows with same (sales_order, item_number, ship_date, price, qty) but different warehouse get distinct ordinals", async () => {
    const rows: Array<[string, string, string, string, string, string, string, string, number, number, number, number]> = [
      ["SO-001", "2026-11-01", "008", "229", "105909", "VERSACE EROS TESTER", "Testers", "F&B", 28.00, 1, 28.00, 15.00],
      ["SO-001", "2026-11-01", "008", "231", "105909", "VERSACE EROS TESTER", "Testers", "F&B", 28.00, 1, 28.00, 15.00],
    ];
    const buf = await buildXlsx(rows);
    const lines = await parseHkSalesXlsx(buf);
    expect(lines).toHaveLength(2);
    expect(lines[0]!.source_row_ordinal).toBe(1);
    expect(lines[1]!.source_row_ordinal).toBe(2);
    // Both are preserved — the old constraint would have dropped one
    expect(lines[0]!.unit_price_cents).toBe(2800);
    expect(lines[1]!.unit_price_cents).toBe(2800);
    expect(lines[0]!.warehouse).toBe("229");
    expect(lines[1]!.warehouse).toBe("231");
  });

  it("net cents total is preserved across all rows (no rows dropped)", async () => {
    // Source: 7,356 lines / $1,445,100.95 — here we test that the parser doesn't drop any rows
    const rows: Array<[string, string, string, string, string, string, string, string, number, number, number, number]> = [
      ["SO-001", "2026-11-01", "008", "229", "105909", "VERSACE EROS TESTER", "Testers", "F&B", 28.00, 1, 28.00, 15.00],
      ["SO-001", "2026-11-01", "008", "231", "105909", "VERSACE EROS TESTER", "Testers", "F&B", 20.00, 1, 20.00, 15.00],
      ["SO-002", "2026-11-02", "008", "229", "55697", "CK BE TESTER", "Testers", "F&B", 8.95, 1, 8.95, 4.00],
    ];
    const buf = await buildXlsx(rows);
    const lines = await parseHkSalesXlsx(buf);
    expect(lines).toHaveLength(3); // all 3 rows preserved
    const totalNet = lines.reduce((s, l) => s + l.net_cents, 0);
    expect(totalNet).toBe(2800 + 2000 + 895); // 5695 cents = $56.95
  });
});
