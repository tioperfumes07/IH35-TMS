import { describe, expect, it } from "vitest";
import { readSection } from "./normalize.js";

describe("readSection (L.99)", () => {
  it("HK's GIFT WITH PURCHASE section is not a set", () => {
    expect(readSection("GIFT WITH PURCHASE").flags).not.toContain("SET");
    expect(readSection("GIFT WITH PURCHASE(0320)").flags).not.toContain("SET");
  });
  it("gift sets and SETS still are", () => {
    expect(readSection("GIFT SETS").flags).toContain("SET");
    expect(readSection("SETS(0320)").flags).toContain("SET");
    expect(readSection("SKINCARE TESTERS").flags).toContain("TESTER");
  });
});
