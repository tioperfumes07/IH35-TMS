// L.121 guard: D365 formatted cells must parse — " $31.48 " was NaN, so the Dec-07 import stored 0 costs.
import { describe, it, expect } from "vitest";
import { toCents, toQty, d365Number } from "./inventory-import-d365.service.js";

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
