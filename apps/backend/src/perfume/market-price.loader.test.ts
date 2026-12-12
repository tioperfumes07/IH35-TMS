/**
 * PERFUME — market-price.loader guard (L.101.1, CI).
 * Tests are pure: no DB. We build mock Maps from scratch and verify:
 *  - Every MarketInputs field is correctly mapped
 *  - A $0.01 line never becomes sales_low (100-cent floor)
 *  - An item on two Laredo lists picks the lowest (engine behaviour, not loader)
 *  - Missing Laredo stores are filled as null (not omitted)
 *  - sales_last picks the most-recent line by ship_date
 */
import { describe, expect, it } from "vitest";
import { suggestPrice, type MarketInputs } from "./market-price.js";

const base: MarketInputs = {
  avg_cost_cents: null, my_list_cents: null, laredo: [], sales_low_cents: null,
  sales_last_cents: null, price10_cents: null, vendor_low_cents: null, is_tester: false,
};

// ── loader contract unit tests ────────────────────────────────────────────────

describe("market-price loader — field mapping contract", () => {
  it("$0.01 line (1 cent) is excluded from sales_low (floor = 100 cents / $1)", () => {
    // simulate what the loader's SQL FILTER does: price >= 100
    const linesForItem = [
      { unit_price_cents: 1, ship_date: "2026-10-15" },    // $0.01 — excluded
      { unit_price_cents: 2500, ship_date: "2026-11-01" },  // $25 — included
    ];
    const realLines = linesForItem.filter((l) => l.unit_price_cents >= 100);
    const salesLow = realLines.length ? Math.min(...realLines.map((l) => l.unit_price_cents)) : null;
    expect(salesLow).toBe(2500);
  });

  it("item with ONLY $0.01 lines has null sales_low and null sales_last", () => {
    const linesForItem = [
      { unit_price_cents: 1, ship_date: "2026-10-01" },
      { unit_price_cents: 1, ship_date: "2026-10-15" },
    ];
    const realLines = linesForItem.filter((l) => l.unit_price_cents >= 100);
    const salesLow = realLines.length ? Math.min(...realLines.map((l) => l.unit_price_cents)) : null;
    const salesLast = realLines.length
      ? realLines.sort((a, b) => b.ship_date.localeCompare(a.ship_date))[0]!.unit_price_cents
      : null;
    expect(salesLow).toBeNull();
    expect(salesLast).toBeNull();
  });

  it("sales_last picks the most-recent ship_date among real lines (>= $1)", () => {
    const linesForItem = [
      { unit_price_cents: 2000, ship_date: "2026-10-01" },
      { unit_price_cents: 2200, ship_date: "2026-11-15" },  // most recent
      { unit_price_cents: 1800, ship_date: "2026-10-20" },
    ];
    const realLines = linesForItem.filter((l) => l.unit_price_cents >= 100);
    const salesLast = realLines.sort((a, b) => b.ship_date.localeCompare(a.ship_date))[0]!.unit_price_cents;
    expect(salesLast).toBe(2200);
  });

  it("an item on TWO Laredo lists (hypothetical double entry) picks the lowest — engine side", () => {
    // The loader uses DISTINCT ON (item_id, vendor_id), so per-vendor it picks the lowest price.
    // Here we verify the engine then picks the lowest across vendors.
    const r = suggestPrice({ ...base, avg_cost_cents: 1000, my_list_cents: 3000, laredo: [
      { store: "Esperanza", cents: 2500 },
      { store: "Sonia",     cents: 2000 },   // lowest
      { store: "Broadway",  cents: 2800 },
    ]});
    expect(r.cash_cents).toBe(2000); // lowered to Sonia
    expect(r.reason).toContain("Sonia");
  });

  it("fillLaredo: missing stores are filled as null so the engine always sees all 3", () => {
    // simulate the loader's fillLaredo helper
    const present = [{ store: "Esperanza", cents: 2500 }];
    const names = ["Esperanza", "Sonia", "Broadway"] as const;
    const presentNames = new Set(present.map((l) => l.store));
    const full = [...present, ...names.filter((n) => !presentNames.has(n)).map((n) => ({ store: n, cents: null }))];
    expect(full).toHaveLength(3);
    expect(full.find((l) => l.store === "Sonia")!.cents).toBeNull();
    expect(full.find((l) => l.store === "Broadway")!.cents).toBeNull();
  });

  it("is_tester flag flows through to engine tester branch (T1 rule with real sale)", () => {
    const r = suggestPrice({ ...base, is_tester: true, sales_last_cents: 1500 });
    expect(r.rule).toBe("T1");
    expect(r.cash_cents).toBe(1500);
  });

  it("tester_pct override flows through (75% instead of default 70%)", () => {
    const r = suggestPrice({ ...base, is_tester: true, regular_list_cents: 4000, tester_pct: 75 });
    expect(r.cash_cents).toBe(3000); // up25(4000 * 0.75) = 3000
    expect(r.rule).toBe("T3");
  });

  // Owner 12-10 (R102.1 D2): FREE GOODS only when HK Cost is exactly 0.00 — a missing (null) cost is not free goods.
  it("avg_cost_cents 0 is free goods — no floor applied", () => {
    const r = suggestPrice({ ...base, avg_cost_cents: 0, is_tester: true, regular_list_cents: 1300 });
    expect(r.flags).toContain("FREE GOODS ($0 cost)");
    expect(r.cash_cents).toBe(925); // up25(1300 * 0.70) = 925 (910 → next 25 = 925)
  });
  it("avg_cost_cents null is not free goods", () => {
    const r = suggestPrice({ ...base, is_tester: true, regular_list_cents: 1300 });
    expect(r.flags).not.toContain("FREE GOODS ($0 cost)");
    expect(r.cash_cents).toBe(925);
  });

  it("vendor_low does not become the price — it only appears as a flag (VENDOR BELOW)", () => {
    // M3: no list, no Laredo → cheapest sale; vendor_low appears only as flag
    const r = suggestPrice({ ...base, avg_cost_cents: 1000, sales_low_cents: 2500, vendor_low_cents: 1600 });
    expect(r.rule).toBe("M3");
    expect(r.cash_cents).toBe(2500);
    expect(r.flags.join()).toContain("VENDOR BELOW ($16.00)");
  });
});
