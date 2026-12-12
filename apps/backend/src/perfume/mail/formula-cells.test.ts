// L.125 guard: formula cells without a cached result must not read as text labels (Classic Wholesale held daily).
import { describe, it, expect } from "vitest";
import { excelCellValue, findHeaderRow, guessMapping } from "./readers.js";

describe("exceljs formula cells", () => {
  it("formula with no result is empty, never [object Object]", () => {
    expect(excelCellValue({ formula: "SUM(E8:E9999)" })).toBeNull();
    expect(excelCellValue({ sharedFormula: "G8" })).toBeNull();
    expect(excelCellValue({ formula: "SUM(F8:F9)", result: 76.5 })).toBe(76.5);
  });
  it("a TOTALS row of formulas is not taken as the header", () => {
    const cells = [
      [null, "PRICE LIST", null, null, 46367],
      [null, "11464 HARRY HINES BLVD\r\nDALLAS"],
      [null, null, null, "TOTALS ", excelCellValue({ formula: "SUM(E8:E10)" }), excelCellValue({ formula: "SUM(G8:G10)" })],
      [null, "Category", "Description for Purchases", "UPC / SKU", "Quantity", "Price", "AMOUNT"],
      [null, "* APPROVED RETAILERS ONLY *", "ENCORE I by LUNICHE 2.7 EDP SP", "850039142215.", null, 40.5, 0],
    ];
    const h = findHeaderRow(cells);
    expect(h).toBe(3);
    const m = guessMapping((cells[h] ?? []).map((x) => String(x ?? "")));
    expect(m.desc).toBe(2);
    expect(m.price).toBe(5);
    expect(m.upc).toBe(3);
  });
});

describe("offer headers (L.127)", () => {
  it("EXW HK-USD is the price and Item is the name when there is no description", () => {
    const m = guessMapping(["Brand", "EAN", "Item", "Qty", "EXW HK-USD"]);
    expect(m).toEqual({ upc: 1, price: 4, qty: 3, brand: 0, desc: 2 });
  });
  it("Item stays the SKU when a description exists", () => {
    const m = guessMapping(["Item", "Description", "Price"]);
    expect(m.sku).toBe(0);
    expect(m.desc).toBe(1);
  });
});

import { extractRows, TOTAL_LINE_RE } from "./readers.js";
describe("order summary lines are not products (L.142)", () => {
  it("regex", () => {
    for (const t of ["Net Order:", "Order Total:", "Subtotal", "Sub-Total $2,304.00", "TOTAL", "Sales Tax", "Shipping", "Grand Total:"]) expect(TOTAL_LINE_RE.test(t)).toBe(true);
    for (const t of ["TOTAL ME BODY SPRAY 250ML", "ARMAF CLUB DE NUIT EDT 105ML", "Tax Free Kit"]) expect(TOTAL_LINE_RE.test(t)).toBe(false);
  });
  it("PCA quote: only the product line is read", () => {
    const ex = extractRows({ name: "pdf", cells: [["Description", "Price"], ["I0097856 EA 960 0 2.40", "2304.00"], ["Net Order:", "2304.00"], ["Order Total:", "2304.00"]] }, 0, { desc: 0, price: 1 });
    expect(ex.rowsRead).toBe(1);
    expect(ex.fileTotalCents).toBe(230400);
  });
});
