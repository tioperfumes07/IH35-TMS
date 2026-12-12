// L.141 guard (owner 12-12 11:49 CT): a tester the Laredo store does not list uses the store's price for its regular bottle —
// the on-hand file and suggested pricing follow the same rule as the testers file.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), "utf8");
describe("tester Laredo falls back to the regular bottle (L.141)", () => {
  it("all-reports: engine input and the 3 Laredo columns use larOf with the regular id", () => {
    const s = read("./all-reports.service.ts");
    expect((s.match(/larOf\(laredo(Esp|Son|Bwy)Map, snap\.item_id, isTester, regularId\)/g) ?? []).length).toBe(6);
  });
  it("loader: testers fill missing stores from the regular item", () => {
    expect(read("./market-price.loader.ts")).toContain("fillLaredo(item.regular_item_id!)");
  });
  it("testers file keeps the regular fallback", () => {
    expect(read("./desk.testers.service.ts")).toContain("compPriceMap.get(it.regular_item_id!)");
  });
});
