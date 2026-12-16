// L.160.3 add-on (110.3): tester "(regular)" Laredo cells must be NUMBER type with numFmt label,
// not a text string. Excel cannot sort or sum a text cell; the label belongs in the number format.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const src = readFileSync(fileURLToPath(new URL("./all-reports.service.ts", import.meta.url)), "utf8");

describe("L.160.3 (regular) Laredo cells are NUMBER type, not text — numFmt carries the label", () => {
  it("REG_FMT constant uses the number-format approach", () => {
    expect(src).toContain('"$"#,##0.00" (regular)"');
  });
  it("row cells write dollars() (number), not a template string with (regular) — both tabs", () => {
    // Template literal with "(regular)" = cell is text; that must not appear anywhere for _regular cells.
    expect(src).not.toContain("`${dollars(r.laredo_esp)} (regular)`");
    expect(src).not.toContain("`${dollars(r.laredo_son)} (regular)`");
    expect(src).not.toContain("`${dollars(r.laredo_bwy)} (regular)`");
    expect(src).not.toContain("`${dollars(r.laredo_omn)} (regular)`");
  });
  it("per-cell numFmt is applied for _regular cells (not check_link ones)", () => {
    expect(src).toContain("r.laredo_esp_regular && !r.laredo_esp_check_link) markRegular(row.getCell(27), REG_FMT)");
    expect(src).toContain("r.laredo_omn_regular && !r.laredo_omn_check_link) markRegular(row.getCell(28), REG_FMT)"); // 179.4: col 28 = Omni
    expect(src).toContain("r.laredo_bwy_regular && !r.laredo_bwy_check_link) markRegular(row.getCell(29), REG_FMT)");
  });
});
