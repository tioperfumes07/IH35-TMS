import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const src = readFileSync(fileURLToPath(new URL("./all-reports.service.ts", import.meta.url)), "utf8");

describe("L.147 my list = lowest offer row; the HK line's own offer row first", () => {
  it("never reads the highest offer price", () => {
    expect(src).not.toMatch(/v\.kind = 'offer'[\s\S]{0,120}ORDER BY r\.item_id, r\.price_cents DESC/);
  });
  it("per-line lookup uses the HK number as the offer SKU first", () => {
    expect(src).toContain("offerBySku.get(`${snap.item_id}|${snap.item_number}`) ?? offerMap.get(snap.item_id)");
  });
});
