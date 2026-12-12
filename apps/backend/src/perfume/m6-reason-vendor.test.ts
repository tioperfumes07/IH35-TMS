import { describe, it, expect } from "vitest";
import { suggestPrice } from "./market-price.js";

const base = { avg_cost_cents: null, my_list_cents: null, laredo: [], sales_low_cents: null, sales_last_cents: null,
  price10_cents: null, vendor_low_cents: null, is_tester: false, regular_list_cents: null, tester_pct: null } as any;

describe("L.146 M6 reason tells the truth about the vendor", () => {
  it("regular with only a vendor cost: NEEDS PRICE, reason names the vendor cost", () => {
    const s = suggestPrice({ ...base, vendor_low_cents: 325 });
    expect(s.cash_cents).toBeNull();
    expect(s.rule).toBe("M6");
    expect(s.reason).toBe("No list, Laredo, sale, Price 10 or cost — only a vendor cost $3.25 (not a selling price)");
  });
  it("nothing at all: original reason", () => {
    expect(suggestPrice(base).reason).toBe("No list, Laredo, sale, Price 10, vendor or cost");
  });
});
