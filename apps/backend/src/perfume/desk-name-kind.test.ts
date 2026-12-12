import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deskNameOf } from "./desk.service.js";

describe("L.152 desk Name carries the product kind", () => {
  it("tester and bottle never read the same", () => {
    expect(deskNameOf("9 AM", [])).toBe("9 AM");
    expect(deskNameOf("9 AM", ["TESTER"])).toBe("9 AM · TESTER");
    expect(deskNameOf("9 AM", ["SET", "BODY"])).toBe("9 AM · SET");
    expect(deskNameOf("GOOD GIRL 2PC SET", ["SET"])).toBe("GOOD GIRL 2PC SET");
    expect(deskNameOf("LOLITA", ["MINI", "TESTER"])).toBe("LOLITA · TESTER MINI");
  });
  it("the grid row uses it", () => {
    const src = readFileSync(fileURLToPath(new URL("./desk.service.ts", import.meta.url)), "utf8");
    expect(src).toContain("name: deskNameOf(it.name, it.flags)");
  });
});
