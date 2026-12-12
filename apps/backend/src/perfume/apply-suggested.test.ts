// L.133 guard: apply-suggested only lowers prices already on my list; never writes items off my list or without a price.
import { describe, it, expect } from "vitest";
import { planApply } from "./apply-suggested.js";
import type { MarketInputs } from "./market-price.js";

const base: MarketInputs = { avg_cost_cents: 1000, my_list_cents: null, laredo: [{ store: "Esperanza", cents: null }, { store: "Sonia", cents: null }, { store: "Broadway", cents: null }],
  sales_low_cents: null, sales_last_cents: null, price10_cents: null, vendor_low_cents: null, is_tester: false, regular_list_cents: null, tester_pct: null };

describe("planApply", () => {
  it("lowers my list to the lowest Laredo price (M1)", () => {
    const m = new Map([["a", { ...base, my_list_cents: 2500, laredo: [{ store: "Esperanza", cents: 2200 }, { store: "Sonia", cents: null }, { store: "Broadway", cents: null }] }]]);
    const [d] = planApply(m, ["a"]);
    expect(d.action).toBe("change");
    if (d.action === "change") { expect(d.from).toBe(2500); expect(d.to).toBe(2200); }
  });
  it("never raises my list when Laredo is higher", () => {
    const m = new Map([["a", { ...base, my_list_cents: 2000, laredo: [{ store: "Sonia", cents: 2600 }, { store: "Esperanza", cents: null }, { store: "Broadway", cents: null }] }]]);
    expect(planApply(m, ["a"])[0].action).toBe("unchanged");
  });
  it("an item off my list is reported, not written", () => {
    const m = new Map([["a", { ...base, sales_low_cents: 3000 }]]);
    expect(planApply(m, ["a"])[0].action).toBe("not_on_my_list");
  });
  it("no engine price is reported, not written", () => {
    const m = new Map([["a", { ...base, avg_cost_cents: null }]]);
    expect(planApply(m, ["a"])[0].action).toBe("no_price");
  });
  it("L.137 a tester on my list is never raised (T5 Price 10 above my list)", () => {
    const m = new Map([["a", { ...base, avg_cost_cents: 900, is_tester: true, my_list_cents: 1505, price10_cents: 2000 }]]);
    expect(planApply(m, ["a"])[0].action).toBe("unchanged");
  });
  it("L.137 a stop at average cost above my list is not written", () => {
    const m = new Map([["a", { ...base, avg_cost_cents: 3000, my_list_cents: 2500 }]]);
    expect(planApply(m, ["a"])[0].action).toBe("unchanged");
  });
});
