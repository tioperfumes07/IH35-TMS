import { describe, expect, it } from "vitest";
import { exwLabel, exwTariffCents, landedCents } from "./market-price.js";

describe("L.120 EXW vendors — offer, +10% tariff, est. landed (+$1 freight, up to $0.25)", () => {
  it("a US vendor's landed price is its offer", () => {
    expect(landedCents(4220, null)).toBe(4220);
    expect(exwLabel(null)).toBe("");
  });
  it("an EXW vendor: offer × 1.10 + $1.00, rounded up to the next $0.25", () => {
    expect(exwTariffCents(4220)).toBe(422);
    expect(landedCents(4220, "DUBAI")).toBe(4750);   // 42.20 + 4.22 + 1.00 = 47.42 → 47.50
  });
  it("rounds up, never down", () => {
    expect(landedCents(1000, "PANAMA")).toBe(1200);  // 10.00 + 1.00 + 1.00 = 12.00 exactly
    expect(landedCents(1001, "PANAMA")).toBe(1225);  // 10.01 + 1.00 + 1.00 = 12.01 → 12.25
    expect(exwLabel("hong kong")).toBe("EXW HONG KONG");
  });
});
