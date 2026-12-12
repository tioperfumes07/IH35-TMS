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
  it("L.145 previous side limited to the current report's main item group or its item numbers", () => {
    expect(src).toContain("main_group AS (SELECT sl.item_group");
    expect(src).toContain("OR sl.item_number IN (SELECT item_number FROM cur_items)");
  });
});
