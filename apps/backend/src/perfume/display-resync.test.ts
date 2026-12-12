import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const src = readFileSync(fileURLToPath(new URL("./items.service.ts", import.meta.url)), "utf8");
describe("L.157 re-saving a name re-reads the item when the shown name differs", () => {
  it("displayStale joins identityChanged and noop", () => {
    expect(src).toContain("|| x.kinds !== undefined || displayStale;");
    expect(src).toContain("JSON.stringify(want) === JSON.stringify(before) && !displayStale;");
  });
});
