// L.164 (independent verifier B3, 12-12-2026): HK tags BuzzBalls liquor (111203/111204, item group 01) as FRAGRANCE & BEAUTY.
// Perfume reports, the in-stock filters and the December importer read item group 03 only.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isFragranceLine } from "./inventory-home.service.js";
const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), "utf8");
describe("L.164 fragrance group", () => {
  it("SQL fragment", () => { expect(isFragranceLine("sl")).toBe("coalesce(sl.item_group, '03') = '03'"); });
  it("importer skips a non-03 item group", () => { expect(read("./inventory-import-d365.service.ts")).toContain('str(r["Item group"]) !== "03"'); });
  it("Laredo / Nov vs Dec / in-stock filters", () => {
    expect(read("./all-reports.service.ts").match(/isFragranceLine\("sl"\)/g)?.length).toBeGreaterThanOrEqual(3);
    expect(read("./items-home.service.ts")).toContain("coalesce(l.item_group, '03') = '03'");
    expect(read("./inventory.routes.ts")).toContain("coalesce(l.item_group, '03') = '03'");
  });
});
