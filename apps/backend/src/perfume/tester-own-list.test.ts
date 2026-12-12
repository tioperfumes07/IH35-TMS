// L.138 guard: the testers file's "Our list price" is MY list price for the tester, and the engine receives it (never-raise cap).
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), "utf8");
describe("tester own list price (L.138)", () => {
  it("export column reads my_list_cents, not 70% of the regular", () => {
    const src = read("./testers-pricing.service.ts");
    expect(src).toContain("const ourList = it.my_list_cents;");
    expect(src).not.toContain("const ourList = it.tester_pct_result_cents;");
  });
  it("engine input my_list_cents is the tester's own offer price, never hard-coded null", () => {
    const src = read("./desk.testers.service.ts");
    expect(src).toContain("my_list_cents: eid ? (myListMap.get(eid) ?? null) : null,");
    expect(src).not.toMatch(/my_list_cents:\s*null,/);
  });
});
