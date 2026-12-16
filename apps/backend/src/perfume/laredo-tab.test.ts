import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TAB_NAMES, LAREDO_COLS } from "./all-reports.service.js";
const src = readFileSync(fileURLToPath(new URL("./all-reports.service.ts", import.meta.url)), "utf8");
describe("L.155 workbook: Laredo 008 stock first, then the desk reports", () => {
  it("tab order", () => {
    expect(TAB_NAMES.slice(0, 6)).toEqual(["Conditions", "Laredo 008 stock", "Purchase · compare vendors", "Trading · sell to my vendors", "Wholesale · vs competition", "List analysis"]);
  });
  it("owner's columns, Omni included", () => {
    for (const c of ["Received", "Aging days", "Last cost", "Avg cost", "My offer price", "Margin offer", "Price 10 (if different)", "Margin P10",
      "Esperanza", "Broadway", "Omni", "Lowest Laredo", "Margin at lowest", "New price (cash)", "New margin"]) expect(LAREDO_COLS).toContain(c);
    expect(src).toContain("AND v.name IN ($2, $3, $4)");
    expect(LAREDO_COLS).not.toContain("Sonia"); // ROUND 179.4: Sonia was Omni
  });
  it("only items in stock at 008", () => { expect(src).toContain("all.filter((x) => x.qty_008 > 0)"); });
  it("L.158 one row per item: HK numbers joined, qty summed", () => {
    expect(src).toContain('byW.map((l) => l.item_number).join(" / ")');
    expect(src).toContain("combineItemLines(lines, (l) => l.qty_008), qty_008: lines.reduce((t, l) => t + l.qty_008, 0)");
  });
});
