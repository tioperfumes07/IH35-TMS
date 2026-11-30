import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { sheetWithTotals } from "./sales-tax-reports.routes.js";

// Owner law: every Excel export carries live formulas, not pasted values.
describe("sales-tax report Excel", () => {
  it("totals are live SUM formulas over the data rows; a row formula stays a formula", async () => {
    const buf = await sheetWithTotals("Sales tax by store",
      [{ header: "Store", width: 20 }, { header: "Tax", width: 10, money: true, sum: true }, { header: "Refunded", width: 10, money: true, sum: true }, { header: "Due", width: 10, money: true, sum: true }],
      [["011 Laredo", 8.25, 8.25, { formula: "B2-C2" }], ["005 Hidalgo", 16.5, 0, { formula: "B3-C3" }]],
      "Total");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    const ws = wb.worksheets[0]!;
    expect(ws.getCell("A4").value).toBe("Total");
    expect((ws.getCell("B4").value as { formula: string }).formula).toBe("SUM(B2:B3)");
    expect((ws.getCell("D4").value as { formula: string }).formula).toBe("SUM(D2:D3)");
    expect((ws.getCell("D2").value as { formula: string }).formula).toBe("B2-C2");
    expect(ws.getColumn(2).numFmt).toContain("$");
  });
  it("an empty period writes 0 totals, not a broken SUM", async () => {
    const buf = await sheetWithTotals("x", [{ header: "Store", width: 20 }, { header: "Tax", width: 10, sum: true }], [], "Total");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    expect(wb.worksheets[0]!.getCell("B2").value).toBe(0);
  });
});
