import { describe, expect, it } from "vitest";
import { chooseReading, extractRows, tierColumns } from "./mail/readers.js";
import { listDateLine } from "./desk.service.js";
import { vendorCell } from "./all-reports-house-tab.js";

// L.166 — owner 2026-12-17 16:06 CT: tiers → always the lowest price; every vendor (app + reports) shows its last import date.
const sheet = (name: string, cells: unknown[][]) => ({ name, cells: cells as never });

describe("L.166 a list with price tiers is read at its lowest price", () => {
  it("Perfume Source Two Tier: Short List Offer beats Wholesale on every line (real layout)", () => {
    const s = sheet("Item List", [
      ["Item #", null, "Item Description", "Short List Offer", null, "Wholesale", null, "UPC", "Image"],
      [2705, null, "4711 M 10.0 edc splash", 15.5, null, 17, null, "4011700740055", "Image "],
      [524, null, "4711 M 13.5 fl oz edt spr", 18.5, null, 20.5, null, "4011700740048", "Image "],
    ]);
    const c = chooseReading({ kind: "xlsx", sheets: [s] } as never, null)!;
    expect(c.extracted.rows.map((r) => r.price)).toEqual(["15.50", "18.50"]);
    expect(c.extracted.fileTotalCents).toBe(3400);
  });

  it("QFG Quantity Pricing: PRICE vs quantity tiers 144 / 288 / 600 / 1200 — the lowest that is printed; MSRP never counts", () => {
    const s = sheet("QUANTITY PRICING", [
      [null, null, null, null, null, null, "MINIMUM QUANTITY"],
      [null, "QK#", "UPC", "BRAND", "DESCRIPTION", "MSRP", "PRICE", 144, 288, 600, 1200, "ORDER", "QTY", "CASEPACK"],
      [null, 4109, "3351500016617", "AZZARO", "AZZ WANTED M EDT/S 3.38", 120, 35, null, null, null, null, null, 999, "1x20"],
      [null, 43766, "3351500020416", "AZZARO", "AZZARO CHROME M EDT/S 6.8", 145, 36, 35, 34.5, null, null, null, 999, "1x15"],
    ]);
    const c = chooseReading({ kind: "xlsx", sheets: [s] } as never, null)!;
    expect(c.extracted.rows.map((r) => r.price)).toEqual(["35.00", "34.50"]);
  });

  it("a stock count or a total column is never read as a tier", () => {
    const s = sheet("S", [["Description", "UPC", "Price", "Avail", "Total", "120+"], ["A 3.4 EDT", "1", 20, 240, 4800, 900], ["B 3.4 EDT", "2", 30, 12, 360, 2]]);
    expect(tierColumns(s as never, 0, { desc: 0, upc: 1, price: 2 })).toEqual([]);
    expect(extractRows(s as never, 0, { desc: 0, upc: 1, price: 2 }).rows.map((r) => r.price)).toEqual(["20.00", "30.00"]);
  });
});

describe("L.166 every vendor shows the last import date of its list", () => {
  it("grid / report header line and the house-tab vendor cell", () => {
    expect(listDateLine("12/16/2026", "12/17/2026")).toBe("List 12/16/2026 · Imported 12/17/2026");
    expect(vendorCell({ vendor: "PCA", exw_country: null, imported: "12/17/2026" })).toBe("PCA · imported 12/17/2026");
    expect(vendorCell({ vendor: "UNIV PARF ES", exw_country: "SPAIN", imported: "12/17/2026" })).toMatch(/^UNIV PARF ES · .*SPAIN.* · imported 12\/17\/2026$/);
  });
});

import { vendorsWithLists } from "./desk.service.js";
describe("L.166b no empty vendor columns", () => {
  it("only vendors with a list in use get columns; my own lists always keep theirs", () => {
    const vs = [{ id: "pca", kind: "buy" }, { id: "kts", kind: "buy" }, { id: "packages", kind: "buy" }, { id: "my-offer", kind: "offer" }];
    expect(vendorsWithLists(vs, new Set(["pca"])).map((v) => v.id)).toEqual(["pca", "my-offer"]);
  });
});
