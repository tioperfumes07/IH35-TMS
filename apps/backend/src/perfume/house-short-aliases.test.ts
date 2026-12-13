import { describe, it, expect } from "vitest";
import { identify } from "./normalize.js";
const id = (d: string) => identify({ description: d } as never);
// L.164 (owner 12-12 17:58 CT "any and all items that have issues"): 1,075 items had no house; these short forms were the biggest group.
describe("L.164 vendors' short forms of known houses", () => {
  it("Fragrance Couture written FC, gender out of the name", () => {
    const r = id("FC MEN - CAPTIVATED");
    expect(r.brand).toBe("FRAGRANCE COUTURE");
    expect(r.nameWords.join(" ")).toBe("CAPTIVATED");
  });
  it("an FC copy of a famous perfume is Fragrance Couture, never the famous house", () => {
    expect(id("FC WOMEN - ARABIC BADR AL OUD GRACE").brand).toBe("FRAGRANCE COUTURE");
  });
  it("Kenneth C, Betsey J, S.Dali", () => {
    expect(id("KENNETH C MANKIND EDT SP 3.4oz").brand).toBe("KENNETH COLE");
    expect(id("S.DALI CRAZY RED EDP SP 3.4oz").brand).toBe("SALVADOR DALI");
  });
});
