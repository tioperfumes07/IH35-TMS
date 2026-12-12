// L.165 (independent verifier RUN2 N1–N3, 12-12-2026): an item under 2+ HK numbers is one row whose value ties to HK,
// whose price is never under the item's cost, and whose "my list" is the lowest offer row (same as pricing/suggested).
import { describe, expect, it } from "vitest";
import { combineItemLines, rowValueCents, type AllReportsRow } from "./all-reports.service.js";
import type { MarketInputs } from "./market-price.js";

const base = (o: Partial<AllReportsRow>): AllReportsRow => ({
  item_id: "i1", item_number: "1", display_name: "X", brand: "B", gender: null, size_ml: null, conc: null, upc: null, flags: null,
  category: null, hk_category: null, qty_all: 0, qty_008: 0, on_order: 0, last_received: null, last_cost_cents: null, avg_cost_cents: null,
  original_list_cents: null, price_10_cents: null, offer_price_cents: null, sug_cash_cents: null, sug_credit_cents: null, sug_rule: "",
  sug_reason: "", sug_confidence: "", sug_flags: [], laredo_esp: null, laredo_son: null, laredo_bwy: null, laredo_omn: null,
  laredo_esp_regular: false, laredo_son_regular: false, laredo_bwy_regular: false, laredo_omn_regular: false,
  laredo_esp_check_link: null, laredo_son_check_link: null, laredo_bwy_check_link: null, laredo_omn_check_link: null, aging_days_008: null,
  buy_low1: null, buy_low1_vendor: null, buy_low1_exw: null, buy_low1_landed: null, buy_low2: null, buy_low2_vendor: null, buy_low2_exw: null,
  buy_low2_landed: null, buy_vendor_count: 0, kind: "Regular" as AllReportsRow["kind"], tab: "frag", ...o });
const inp = (o: Partial<MarketInputs>): MarketInputs => ({ avg_cost_cents: null, my_list_cents: null, laredo: [], sales_low_cents: null,
  sales_last_cents: null, price10_cents: null, vendor_low_cents: null, is_tester: false, regular_list_cents: null, tester_pct: 70, ...o });

describe("L.165 combineItemLines", () => {
  it("value = Σ units × that line's cost; a blank-cost line counts its units (CK One Summer: $0.49 not $2.12)", () => {
    const r = combineItemLines([
      base({ item_number: "103103", qty_all: 3, avg_cost_cents: 212 }),
      base({ item_number: "104113", qty_all: 10, avg_cost_cents: null }),
    ], (l) => l.qty_all);
    expect(r.value_cents).toBe(636);
    expect(r.avg_cost_cents).toBe(49);
    expect(rowValueCents({ ...r, qty_all: 13 })).toBe(636);
  });
  it("re-prices with the item's cost — never under it (Issey L'Eau d'Issey set: $43.75 under $46.65)", () => {
    const r = combineItemLines([
      base({ item_number: "106125", qty_all: 10, avg_cost_cents: 4370, inputs: inp({ avg_cost_cents: 4370 }) }),
      base({ item_number: "108928", qty_all: 10, avg_cost_cents: 4960, inputs: inp({ avg_cost_cents: 4960 }) }),
    ], (l) => l.qty_all);
    expect(r.avg_cost_cents).toBe(4665);
    if (r.sug_cash_cents != null) expect(r.sug_cash_cents).toBeGreaterThanOrEqual(4665);
  });
  it("my list = the lowest offer row (JPG Le Male tester $41 / $43 → $41)", () => {
    const r = combineItemLines([
      base({ item_number: "43204", qty_all: 5, offer_price_cents: 4300, inputs: inp({ my_list_cents: 4300 }) }),
      base({ item_number: "102470", qty_all: 2, offer_price_cents: 4100, inputs: inp({ my_list_cents: 4100 }) }),
    ], (l) => l.qty_all);
    expect(r.offer_price_cents).toBe(4100);
    expect(r.inputs?.my_list_cents).toBe(4100);
  });
});
