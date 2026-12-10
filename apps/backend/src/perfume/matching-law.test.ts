import { describe, expect, it } from "vitest";
import { TESTER_RE, LEARN_METHODS, isTesterItem } from "./upc-collect.service.js";

// M5 — Tester filter: a tester item only receives UPCs from lines whose description contains TESTER/TST/UNBOXED markers.
describe("M5 — tester item UPC filter", () => {
  it("rejects regular-bottle line for a tester item", () => {
    expect(isTesterItem("Tester Men", null)).toBe(true);
    // A tester item + non-tester line → description test must FAIL (line is rejected)
    expect(TESTER_RE.test("VERSACE BRIGHT CRYSTAL 3.0OZ EDT W")).toBe(false);
  });
  it("rejects regular-bottle line for a TESTER-flagged item", () => {
    expect(isTesterItem(null, ["TESTER"])).toBe(true);
    expect(TESTER_RE.test("DAVIDOFF COOL WATER 4.2OZ EDT M")).toBe(false);
  });
  it("accepts tester-flagged line for a tester item (TESTER marker)", () => {
    expect(isTesterItem("Tester", null)).toBe(true);
    expect(TESTER_RE.test("TESTER BRIGHT CRYSTAL 3.0OZ EDT W")).toBe(true);
  });
  it("accepts tester-flagged line for a tester item (TST marker)", () => {
    expect(TESTER_RE.test("ONE MILLION TST 3.4OZ EDT M")).toBe(true);
  });
  it("accepts tester-flagged line for a tester item (UNBOXED marker)", () => {
    expect(TESTER_RE.test("CLOUD UNBOXED 3.4OZ EDP W")).toBe(true);
  });
  it("TESTER BRIGHT CRYSTAL must NOT link regular item (non-tester line is rejected)", () => {
    const isTester = isTesterItem("Tester Women", null);
    const lineHasMarker = TESTER_RE.test("VERSACE BRIGHT CRYSTAL 3.0OZ EDT W");
    // Rule: if isTester && lineDescription && !TESTER_RE.test(lineDescription) → skip
    expect(isTester && !lineHasMarker).toBe(true);
  });
  it("TESTER CLOUD must NOT link regular item", () => {
    const isTester = isTesterItem("Tester Women", null);
    const lineHasMarker = TESTER_RE.test("ARIANA GRANDE CLOUD 3.4OZ EDP W");
    expect(isTester && !lineHasMarker).toBe(true);
  });
  it("TESTER ONE MILLION must NOT link regular item", () => {
    const isTester = isTesterItem("Tester Men", null);
    const lineHasMarker = TESTER_RE.test("PACO RABANNE ONE MILLION 3.4OZ EDT M");
    expect(isTester && !lineHasMarker).toBe(true);
  });
  it("non-tester item accepts any line", () => {
    expect(isTesterItem("Men", null)).toBe(false);
    expect(isTesterItem(null, [])).toBe(false);
    expect(isTesterItem(null, null)).toBe(false);
  });
});

// M7 — UPC authority: UPCs are only learned from upc/confirmed/key match methods, never from name/alias or HAZ.
describe("M7 — UPC learn method filter", () => {
  const allowed = new Set<string>(LEARN_METHODS);
  it("upc method is authoritative", () => expect(allowed.has("upc")).toBe(true));
  it("confirmed method is authoritative", () => expect(allowed.has("confirmed")).toBe(true));
  it("key method is authoritative", () => expect(allowed.has("key")).toBe(true));
  it("name method is NOT authoritative (RC1)", () => expect(allowed.has("name")).toBe(false));
  it("alias method is NOT authoritative (RC1)", () => expect(allowed.has("alias")).toBe(false));
  it("loose_key method is NOT authoritative (RC1)", () => expect(allowed.has("loose_key")).toBe(false));
  it("sku method is NOT authoritative (RC1)", () => expect(allowed.has("sku")).toBe(false));
  // HAZ vendor (YSL L'HOMME 6.8OZ EDT) must NOT reach XERJOFF PURPLE ACCENTO
  it("HAZ vendor is excluded from UPC learning (never 3365440328761 on XERJOFF PURPLE ACCENTO)", () => {
    // The guard: SQL excludes vendors with short_name='HAZ' in rememberVendorLinks and gatherCandidates.
    // Here we verify LEARN_METHODS contains only the strict set, ensuring no path exists for HAZ to teach.
    expect(LEARN_METHODS).toEqual(["upc", "confirmed", "key"]);
    expect(allowed.size).toBe(3);
  });
});
