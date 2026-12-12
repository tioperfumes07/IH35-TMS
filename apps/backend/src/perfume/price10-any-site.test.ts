import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const src = readFileSync(fileURLToPath(new URL("./market-price.loader.ts", import.meta.url)), "utf8");

describe("L.148 Price 10 = 008 first, else any line of the item in the current report", () => {
  it("falls back off 008", () => {
    expect(src).toContain("COALESCE(min(l.price_10_cents) FILTER (WHERE l.site = '008' AND l.qty > 0), min(l.price_10_cents))");
    expect(src).not.toMatch(/AND l\.site = '008' AND l\.qty > 0 AND l\.price_10_cents > 0/);
  });
});
