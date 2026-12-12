// L.144 guard: voiding an inventory report never touches the current one and never deletes.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const src = readFileSync(fileURLToPath(new URL("./inventory.routes.ts", import.meta.url)), "utf8");
describe("void inventory report (L.144)", () => {
  it("only a non-current, non-voided report, with a reason; no DELETE", () => {
    const i = src.indexOf('"/api/v1/perfume/inventory/snapshots/:id/void"');
    const block = src.slice(i, i + 1400);
    expect(block).toContain("AND NOT is_current AND voided_at IS NULL");
    expect(block).toContain("void_reason = $2");
    expect(block).not.toMatch(/DELETE\\s+FROM/i);
  });
});
