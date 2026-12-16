import { describe, expect, it } from "vitest";
import type { PoolClient } from "pg";
import { marketInputs } from "./market-price.loader.js";
import { laredoStoreOf, suggestPrice } from "./market-price.js";

// ROUND 179.4 — owner 12-16 11:53 ET: "SONIA IN THE LISTS IS OMNI". The vendor holding the list (ad4d9abd…) is renamed
// "Omni (wholesale competition)" by migration 202617920000 in the same deploy as this code; an item that had a Sonia price keeps the
// SAME price, now under Omni. The fake client answers the loader's queries from one list row.
const ITEM = "00000000-0000-0000-0000-0000000000a1";
const KEPT = "ad4d9abd-81e5-4bd3-9cfc-21a70d605b9c";
function fakeClient(vendorName: string): PoolClient {
  const query = async (sql: string) => {
    if (/FROM perfume\.items i/.test(sql)) return { rows: [{ id: ITEM, flags: [], regular_item_id: null, tester_pct_override: null }] };
    if (/SELECT v\.id::text, v\.name FROM perfume\.vendors v/.test(sql)) return { rows: [
      { id: KEPT, name: vendorName },
      { id: "e0000000-0000-0000-0000-000000000001", name: "La Esperanza Fragrances (Clasica / Versailles - Vikram)" },
      { id: "b0000000-0000-0000-0000-000000000001", name: "Broadway (wholesale competition)" }] };
    if (/DISTINCT ON \(r\.item_id, l\.vendor_id\)/.test(sql)) return { rows: [{ item_id: ITEM, vendor_id: KEPT, price_cents: 1650 }] };
    return { rows: [] };
  };
  return { query } as unknown as PoolClient;
}

describe("ROUND 179.4 — Sonia is Omni: the Laredo price survives the rename", () => {
  it("after the migration (vendor named Omni) the item keeps its price, as the Omni store; three stores, no Sonia", async () => {
    const m = (await marketInputs(fakeClient("Omni (wholesale competition)"), [ITEM])).get(ITEM)!;
    expect(m.laredo.find((l) => l.store === "Omni")?.cents).toBe(1650);
    expect(m.laredo.map((l) => l.store).sort()).toEqual(["Broadway", "Esperanza", "Omni"]);
    const s = suggestPrice({ ...m, my_list_cents: 1800, avg_cost_cents: 1000 });
    expect(s.cash_cents).toBe(1650);
    expect(s.reason).toContain("Omni");
  });
  it("the name alone decides the store: an unrenamed 'Sonia' vendor is no store — code and rename ship in one deploy", async () => {
    const m = (await marketInputs(fakeClient("Sonia"), [ITEM])).get(ITEM)!;
    expect(m.laredo.every((l) => l.cents == null)).toBe(true);
    expect(laredoStoreOf("Sonia")).toBeNull();
  });
  it("a customer named Sonia is never a Laredo store", () => {
    for (const n of ["Sonia E Navarro Pichardo/Melt Jet", "Sonia Pichardo", "Sonia Del Bosque", "Sonia A. Vivanco Valdespino",
      "Sonia Carranza/Rebeca Cantu", "Ma. de los Angeles Garza/Sonia de Bosque"]) expect(laredoStoreOf(n)).toBeNull();
  });
});
