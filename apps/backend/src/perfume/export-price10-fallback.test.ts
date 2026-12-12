import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const src = readFileSync(fileURLToPath(new URL("./all-reports.service.ts", import.meta.url)), "utf8");

describe("L.149 export engine Price 10 falls back to the item's Price 10 (same rule as the app)", () => {
  it("line value first, then item", () => {
    expect(src).toContain("price10_cents: snap.price_10_cents ?? (snap.item_id ? (itemP10Map.get(snap.item_id) ?? null) : null)");
    expect(src).toContain("COALESCE(min(l.price_10_cents) FILTER (WHERE l.site = '008' AND l.qty > 0), min(l.price_10_cents))");
  });
});
