// L.121 guard: D365 formatted cells must parse — " $31.48 " was NaN, so the Dec-07 import stored 0 costs.
import { describe, it, expect } from "vitest";
import * as XLSX from "xlsx";
import { toCents, toQty, d365Number, parseD365Buffer } from "./inventory-import-d365.service.js";

describe("D365 formatted numbers", () => {
  it("reads currency text", () => {
    expect(toCents(" $31.48 ")).toBe(3148);
    expect(toCents(" $9.00 ")).toBe(900);
    expect(toCents("$1,234.50")).toBe(123450);
    expect(toCents("($5.00)")).toBe(-500);
    expect(toCents(14.7)).toBe(1470);
  });
  it("blank is null, not zero", () => {
    expect(toCents("")).toBeNull();
    expect(toCents("-")).toBeNull();
    expect(toCents(null)).toBeNull();
    expect(d365Number("abc")).toBeNull();
  });
  it("reads thousands in quantities", () => {
    expect(toQty("1,200")).toBe(1200);
    expect(toQty(" 12 ")).toBe(12);
    expect(toQty("")).toBe(0);
  });
});

import { d365SiteKey } from "./inventory-import-d365.service.js";
describe("D365 snapshot location key (L.122)", () => {
  it("is the warehouse, not the site", () => {
    expect(d365SiteKey("503", "008")).toBe("503");
    expect(d365SiteKey("008", "008")).toBe("008");
    expect(d365SiteKey("T1", "008")).toBe("T1");
  });
  it("falls back to site only when warehouse is blank", () => {
    expect(d365SiteKey(null, "008")).toBe("008");
    expect(d365SiteKey("  ", "005")).toBe("005");
    expect(d365SiteKey(null, null)).toBeNull();
  });
});

// L.158 guard: HK's "On Hand 12142026.xlsb" carries "Available physical" and no "Physical inventory".
describe("D365 on-hand quantity column", () => {
  const file = (qtyHeader: string) => {
    const ws = XLSX.utils.aoa_to_sheet([
      ["Brand", "Product name", "Item number", "Site", "Warehouse", qtyHeader, "Item group", "Main category", "Barcode", "Price 10"],
      ["VICTS", "VS BOMBSHELL EDP 100ML (W)", "100072", "018", "018", 18, "03", "FRAGRANCE & BEAUTY", "667554672024", 38],
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "On hand list");
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  };
  it("reads Available physical when Physical inventory is absent", () => {
    expect(parseD365Buffer(file("Available physical")).onhand[0]!.physical_inventory).toBe(18);
  });
  it("still reads Physical inventory", () => {
    expect(parseD365Buffer(file("Physical inventory")).onhand[0]!.physical_inventory).toBe(18);
  });
});
