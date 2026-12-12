// L.131 (owner 12-12-2026 09:57 CT, WCDI): a vendor's partial daily offers keep each item's price until the vendor sends a newer one.
import { describe, expect, it } from "vitest";
import { carryPlan, lineKeys } from "./desk.service.js";

const row = (id: string, list_id: string, x: Partial<{ item_id: string; upc: string; sku: string; identity_key: string }>) =>
  ({ id, list_id, item_id: x.item_id ?? null, upc: x.upc ?? null, sku: x.sku ?? null, identity_key: x.identity_key ?? null });

describe("L.131 carry-forward plan", () => {
  it("keys a line by item, barcode and vendor code; identity only when it has none", () => {
    expect(lineKeys(row("a", "L", { item_id: "I1", upc: "123", sku: " ab-1 " }))).toEqual(["i:I1", "u:123", "s:AB-1"]);
    expect(lineKeys(row("b", "L", { identity_key: "DIOR|SAUVAGE|100" }))).toEqual(["k:DIOR|SAUVAGE|100"]);
  });

  it("the new offer replaces only the items it prices; every other older item is carried", () => {
    const fresh = [row("n1", "NEW", { item_id: "DG1", upc: "800" })];
    const older = [row("o1", "D&G", { item_id: "DG1", upc: "800" }), row("o2", "D&G", { item_id: "DG2" }), row("o3", "SL", { item_id: "SL1" })];
    expect(carryPlan(fresh, older)).toEqual(["o2", "o3"]);
  });

  it("an item priced in two older offers is carried once — the newest", () => {
    const older = [row("new-day", "12.11", { item_id: "X" }), row("old-day", "12.10", { item_id: "X" })];
    expect(carryPlan([], older)).toEqual(["new-day"]);
  });

  it("a shared barcode or vendor code is the same product even when the item differs", () => {
    const fresh = [row("n1", "NEW", { item_id: "A", upc: "555" })];
    const older = [row("o1", "OLD", { item_id: "B", upc: "555" }), row("o2", "OLD", { item_id: "C", sku: "k9" }), row("o3", "OLD", { item_id: "D", sku: "K9" })];
    expect(carryPlan(fresh, older)).toEqual(["o2"]);
  });

  it("a line with no key at all is never carried", () => {
    expect(carryPlan([], [row("o1", "OLD", {})])).toEqual([]);
  });
});
