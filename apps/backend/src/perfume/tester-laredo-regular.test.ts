// L.141 guard (owner 12-12 11:49 CT): a tester the Laredo store does not list uses the store's price for its regular bottle —
// the on-hand file and suggested pricing follow the same rule as the testers file.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), "utf8");
describe("tester Laredo falls back to the regular bottle (L.141)", () => {
  it("all-reports: larOf is called for all 3 Laredo stores (179.4: Sonia was Omni) with snap.item_id, isTester, regularId", () => {
    const s = read("./all-reports.service.ts");
    // B9/109.3: each store is computed once into a variable (lEsp, lSon, lBwy, lOmn) and reused for engine + row.
    const calls = (s.match(/larOf\(laredo(Esp|Son|Bwy|Omn)Map, snap\.item_id, isTester, regularId\)/g) ?? []);
    expect(calls.length).toBe(3); // one per store: Esperanza, Broadway, Omni
    for (const store of ["Esp", "Bwy", "Omn"])
      expect(calls.some((c) => c.includes(`laredo${store}Map`))).toBe(true);
  });
  it("loader: testers fill missing stores from the regular item", () => {
    expect(read("./market-price.loader.ts")).toContain("fillLaredo(item.regular_item_id!)");
  });
  it("testers file keeps the regular fallback", () => {
    expect(read("./desk.testers.service.ts")).toContain("compPriceMap.get(it.regular_item_id!)");
  });
});
