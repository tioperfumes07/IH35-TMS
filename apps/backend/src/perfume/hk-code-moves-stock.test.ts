import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const src = readFileSync(fileURLToPath(new URL("./items.service.ts", import.meta.url)), "utf8");
const fn = src.slice(src.indexOf("export async function addHkCode"), src.indexOf("export async function addHkCode") + 4000);

describe("L.150 moving an HK code moves its HK stock, sales periods and HK sales lines", () => {
  it("relinks stock lines in non-voided reports only", () => {
    expect(fn).toContain("UPDATE perfume.inventory_snapshot_lines x SET item_id = $2 FROM perfume.inventory_snapshots s");
    expect(fn).toContain("s.voided_at IS NULL AND x.item_number = $1");
  });
  it("relinks sales periods and HK sales lines by HK number", () => {
    expect(fn).toContain("UPDATE perfume.item_sales_periods SET item_id = $2 WHERE item_number = $1");
    expect(fn).toContain("UPDATE perfume.hk_sales_lines SET item_id = $2 WHERE item_number = $1");
  });
  it("never deletes", () => { expect(fn).not.toMatch(/DELETE FROM/); });
});
