// L.134 (owner 12-12-2026 10:09 CT): verify every price line is linked to the right item.
import { describe, expect, it } from "vitest";
import { auditLink, median } from "./match-audit.js";
import type { IndexItem } from "./matching.js";
import type { Identity } from "./normalize.js";

const item = (x: Partial<IndexItem> = {}): IndexItem => ({ id: "I", brand: "DIOR", name: "SAUVAGE", sizeMl: 100, conc: "EDT", gender: "M", flags: [],
  identityKey: "k", looseKey: "l", displayName: "Dior Sauvage EDT 100", ...x });
const line = (x: Partial<Identity> = {}): Identity => ({ brand: "DIOR", nameWords: ["SAUVAGE"], sizeMl: 100, conc: "EDT", gender: "M", flags: [], key: "k", nameText: "SAUVAGE", ...x });
const base = { engineItemId: "I", storedItemId: "I", confirmed: false, priceCents: 5000, medianOthersCents: 5200 };

describe("L.134 match audit", () => {
  it("a correct link has no flag", () => expect(auditLink({ ...base, line: line(), storedItem: item() })).toEqual([]));
  it("a 50 ml line on a 100 ml item is flagged", () => expect(auditLink({ ...base, line: line({ sizeMl: 50 }), storedItem: item() })).toContain("size"));
  it("a tester on the retail bottle is flagged", () => expect(auditLink({ ...base, line: line({ flags: ["TESTER"] }), storedItem: item() })).toContain("tester_set_mini"));
  it("another brand is flagged", () => expect(auditLink({ ...base, line: line({ brand: "CHANEL" }), storedItem: item() })).toContain("brand"));
  it("EDP on EDT is flagged; unknown conc is not", () => {
    expect(auditLink({ ...base, line: line({ conc: "EDP" }), storedItem: item() })).toContain("conc");
    expect(auditLink({ ...base, line: line({ conc: "" }), storedItem: item() })).toEqual([]);
  });
  it("engine picking another item is flagged unless the owner confirmed", () => {
    expect(auditLink({ ...base, engineItemId: "J", line: line(), storedItem: item() })).toContain("engine_disagrees");
    expect(auditLink({ ...base, engineItemId: "J", confirmed: true, line: line(), storedItem: item() })).toEqual([]);
  });
  it("a price under 40% or over 250% of the other vendors' median is flagged", () => {
    expect(auditLink({ ...base, priceCents: 1000, line: line(), storedItem: item() })).toContain("price_outlier");
    expect(auditLink({ ...base, priceCents: 20000, line: line(), storedItem: item() })).toContain("price_outlier");
  });
  it("a link to an item that no longer exists is flagged alone", () => expect(auditLink({ ...base, line: line(), storedItem: null })).toEqual(["item_gone"]));
  it("median", () => { expect(median([3, 1, 2])).toBe(2); expect(median([1, 2, 3, 4])).toBe(3); expect(median([])).toBeNull(); });
});
