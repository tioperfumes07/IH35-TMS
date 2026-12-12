import { describe, it, expect } from "vitest";
import { allReportsQuery, keepItem, NO_CONDITIONS, wantTab } from "./all-reports-conditions.js";

const f = { brand: "AFNAN", gender: "U", flags: ["TESTER"], size_ml: 100, display_name: "AFNAN · 9 AM · 100 ml · EDP · Unisex · TESTER", item_number: "109461", upc: "6290171002345" };

describe("L.159 all-reports conditions = the desk's conditions", () => {
  it("parses tabs and picks; rejects unknown tabs", () => {
    const q = allReportsQuery.parse({ tabs: "laredo,buy", category: "Tester Unisex", brand: "AFNAN", q: "9 am" });
    expect(q.tabs).toEqual(["laredo", "buy"]); expect(q.category).toEqual(["Tester Unisex"]);
    expect(allReportsQuery.safeParse({ tabs: "nope" }).success).toBe(false);
  });
  it("no conditions keeps everything; every tab wanted", () => {
    expect(keepItem(NO_CONDITIONS, f)).toBe(true); expect(wantTab(NO_CONDITIONS, "salesitem")).toBe(true);
  });
  it("Kind / Brand / Size / search filter like the desk", () => {
    const base = allReportsQuery.parse({});
    expect(keepItem({ ...base, category: ["Tester Unisex"] }, f)).toBe(true);
    expect(keepItem({ ...base, category: ["Unisex"] }, f)).toBe(false);
    expect(keepItem({ ...base, brand: ["LATTAFA"] }, f)).toBe(false);
    expect(keepItem({ ...base, size: ["100"] }, f)).toBe(true);
    expect(keepItem({ ...base, q: "9 am" }, f)).toBe(true);
    expect(keepItem({ ...base, q: "khamrah" }, f)).toBe(false);
  });
});
