import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const src = readFileSync(fileURLToPath(new URL("./desk.service.ts", import.meta.url)), "utf8");
describe("L.156 a 0 cost on my inventory list is a blank cost (free goods = HK avg cost exactly 0 keep $0)", () => {
  it("costs go through realCost", () => {
    expect(src).toContain("myCost = myCost ?? realCost(it.id, o.price)");
    expect(src).toContain("const myAvg = realCost(it.id, typed?.avg_cost_cents ?? null)");
    expect(src).toContain("cents === 0 && !freeGoods.has(itemId) ? null : cents");
  });
});
