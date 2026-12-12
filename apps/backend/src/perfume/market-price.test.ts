import { describe, expect, it } from "vitest";
import { creditOf, suggestPrice, up25, type MarketInputs } from "./market-price.js";

const base: MarketInputs = { avg_cost_cents: null, my_list_cents: null, laredo: [], sales_low_cents: null, sales_last_cents: null, price10_cents: null, vendor_low_cents: null, is_tester: false };
const lar = (e?: number, s?: number, b?: number) => [{ store: "Esperanza", cents: e ?? null }, { store: "Sonia", cents: s ?? null }, { store: "Broadway", cents: b ?? null }];

describe("market price engine — real rows from the 12-07 HK on-hand (owner rules + 12-10 decisions)", () => {
  it("Armaf Club de Nuit: my list 17.50 < Esperanza 20.00 → keep mine, never raise, flag; credit +$0.50", () => {
    const r = suggestPrice({ ...base, avg_cost_cents: 1469, my_list_cents: 1750, laredo: lar(2000) });
    expect(r).toMatchObject({ cash_cents: 1750, credit_cents: 1800, rule: "M1", confidence: "A" });
    expect(r.flags.join()).toContain("LAREDO HIGHER (Esperanza $20.00) — not raising");
  });
  it("Armaf Elite: my list = Esperanza 34.50 → 34.50, credit = cash (already at Laredo)", () => {
    expect(suggestPrice({ ...base, avg_cost_cents: 2967, my_list_cents: 3450, laredo: lar(3450), price10_cents: 3550 })).toMatchObject({ cash_cents: 3450, credit_cents: 3450, rule: "M1" });
  });
  it("lowers to the LOWEST of Esperanza / Sonia / Broadway (D2), credit = cash when matched down", () => {
    expect(suggestPrice({ ...base, avg_cost_cents: 1000, my_list_cents: 1800, laredo: lar(1700, 1600, 1750) })).toMatchObject({ cash_cents: 1600, credit_cents: 1600, rule: "M1-L", reason: "Lowered to Sonia $16.00" });
  });
  it("lowers to HK Price 10 when it is under my list (12-07)", () => {
    expect(suggestPrice({ ...base, avg_cost_cents: 1000, my_list_cents: 1800, price10_cents: 1700 })).toMatchObject({ cash_cents: 1700, rule: "M1-P10" });
  });
  it("never below average cost (D1): Laredo 12.00 under cost 14.00 → stopped at 14.00, flagged", () => {
    const r = suggestPrice({ ...base, avg_cost_cents: 1400, my_list_cents: 1500, laredo: lar(1200) });
    expect(r.cash_cents).toBe(1400); expect(r.flags.join()).toContain("STOPPED AT COST (market $12.00)");
  });
  it("no list → match Laredo; no Laredo → cheapest sale (Pepe Jeans 24.99, vendor 16.00 only flagged — never the price)", () => {
    expect(suggestPrice({ ...base, avg_cost_cents: 1000, laredo: lar(undefined, 1500) })).toMatchObject({ cash_cents: 1500, rule: "M2" });
    const p = suggestPrice({ ...base, avg_cost_cents: 1393, sales_low_cents: 2499, price10_cents: 1900, vendor_low_cents: 1600 });
    expect(p).toMatchObject({ cash_cents: 2499, rule: "M3", credit_cents: 2574 }); expect(p.flags.join()).toContain("VENDOR BELOW ($16.00)");
  });
  it("then HK Price 10 (Perry E 360 200ml 27.50), then 27% on cost up to $0.25 (Historia de Amor: 12.00 → 16.50)", () => {
    expect(suggestPrice({ ...base, avg_cost_cents: 2500, price10_cents: 2750 })).toMatchObject({ cash_cents: 2750, rule: "M4" });
    expect(suggestPrice({ ...base, avg_cost_cents: 1200 })).toMatchObject({ cash_cents: 1650, rule: "M5", credit_cents: 1700 });
  });
  it("nothing at all → no price, NEEDS PRICE (never invented)", () => {
    expect(suggestPrice({ ...base, is_tester: true })).toMatchObject({ cash_cents: null, rule: "M6" });
  });
  it("testers: sale → lowest vendor → regular × 70% → Price 10; free goods have no floor", () => {
    expect(suggestPrice({ ...base, is_tester: true, vendor_low_cents: 1925 })).toMatchObject({ cash_cents: 1925, rule: "T2" });
    const az = suggestPrice({ ...base, avg_cost_cents: 0, is_tester: true, regular_list_cents: 1300 });
    expect(az).toMatchObject({ cash_cents: 925, credit_cents: 975, rule: "T3" }); expect(az.flags).toContain("FREE GOODS ($0 cost)");
    expect(suggestPrice({ ...base, is_tester: true, price10_cents: 8300 })).toMatchObject({ cash_cents: 8300, rule: "T5" });
    expect(suggestPrice({ ...base, is_tester: true, regular_list_cents: 4000, tester_pct: 75 })).toMatchObject({ cash_cents: 3000 });
  });
  it("testers: Laredo same or lower → 10% under the lowest of them", () => {
    expect(suggestPrice({ ...base, is_tester: true, sales_last_cents: 1200, laredo: lar(1000) })).toMatchObject({ cash_cents: 900, rule: "T4", credit_cents: 900 });
    expect(suggestPrice({ ...base, is_tester: true, sales_last_cents: 1200, laredo: lar(1500) })).toMatchObject({ cash_cents: 1200, rule: "T1" });
  });
  it("rounding and credit ladder", () => {
    expect(up25(1644)).toBe(1650); expect(up25(1650)).toBe(1650);
    expect(creditOf(1999, null, false)).toBe(2049); expect(creditOf(2000, null, false)).toBe(2075); expect(creditOf(4000, null, false)).toBe(4100);
  });
});

// L.137 guard: never suggest above my list for a tester (design 12-10 "never raise").
import { suggestPrice as sp137 } from "./market-price.js";
describe("L.137 never raise — testers", () => {
  const base = { avg_cost_cents: 900, laredo: [{ store: "Esperanza", cents: null }, { store: "Sonia", cents: null }, { store: "Broadway", cents: null }],
    sales_low_cents: null, sales_last_cents: null, vendor_low_cents: null, regular_list_cents: null, tester_pct: null, is_tester: true } as const;
  it("T5 above my list stays at my list, flagged", () => {
    const r = sp137({ ...base, my_list_cents: 1505, price10_cents: 2000 });
    expect(r.cash_cents).toBe(1505);
    expect(r.flags.join()).toContain("MY LIST LOWER");
  });
  it("T2 below my list is kept", () => {
    const r = sp137({ ...base, my_list_cents: 3000, price10_cents: null, vendor_low_cents: 2450 });
    expect(r.cash_cents).toBe(2450);
    expect(r.rule).toBe("T2");
  });
});

// L.139 guard: every Laredo vendor name resolves to its store (exact-name lookups missed Esperanza and Broadway).
import { laredoStoreOf } from "./market-price.js";
describe("L.139 laredoStoreOf", () => {
  it("resolves the live vendor names", () => {
    expect(laredoStoreOf("La Esperanza Fragrances (Clasica / Versailles - Vikram)")).toBe("Esperanza");
    expect(laredoStoreOf("Broadway (wholesale competition)")).toBe("Broadway");
    expect(laredoStoreOf("Sonia")).toBe("Sonia");
  });
  it("other vendors are not Laredo stores; Omni is (owner 12-12 14:04 CT: esperanza, broadway, omni, sonia)", () => {
    expect(laredoStoreOf("Omni (wholesale competition)")).toBe("Omni");
    expect(laredoStoreOf("Perfume Center of America (Kanak)")).toBeNull();
  });
});

// L.140 guard: a tester with my list and no market data is priced at my list, never NEEDS PRICE.
describe("L.140 tester with only my list", () => {
  it("keeps my list (rule M1), not M6", () => {
    const r = sp137({ avg_cost_cents: null, my_list_cents: 805, laredo: [{ store: "Esperanza", cents: null }, { store: "Sonia", cents: null }, { store: "Broadway", cents: null }],
      sales_low_cents: null, sales_last_cents: null, price10_cents: null, vendor_low_cents: null, is_tester: true, regular_list_cents: null, tester_pct: null });
    expect(r.cash_cents).toBe(805);
    expect(r.rule).toBe("M1");
    expect(r.flags).not.toContain("NEEDS PRICE");
  });
});
