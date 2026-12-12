// L.143 guard: "Nov vs Dec" compares with the latest report dated BEFORE the current one, never a same-date re-import.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const src = readFileSync(fileURLToPath(new URL("./all-reports.service.ts", import.meta.url)), "utf8");
describe("Nov vs Dec previous snapshot (L.143)", () => {
  it("is chosen by an earlier as_of, not by NOT is_current", () => {
    expect(src).toContain("s.as_of < cur.as_of");
    expect(src).not.toMatch(/WHERE voided_at IS NULL AND NOT is_current\s+ORDER BY as_of DESC LIMIT 1/);
  });
  it("L.164 both sides read HK item group 03 only (BuzzBalls liquor tagged FRAGRANCE & BEAUTY never counts)", () => {
    expect(src).toContain('WHERE sl.snapshot_id = $1 AND ${isFragranceLine("sl")}');
    expect(src).not.toContain("main_group AS (SELECT sl.item_group");
  });
});
