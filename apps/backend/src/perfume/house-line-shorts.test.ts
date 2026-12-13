import { describe, it, expect } from "vitest";
import { identify } from "./normalize.js";
const nm = (d: string) => identify({ description: d } as never).nameWords.join(" ");
// L.163 (owner 12-12 17:58 CT "continue with boss and any and all items that have issues"): a house's short form that IS a product
// (Tommy, DKNY, Ferragamo, Perry) stays the product name when only gender / filler follows — measured 42 of 55,558 lines.
describe("L.163 short house names that are products", () => {
  it("TOMMY M / TOMMY MEN / TOMMY MAN read as one product, Tommy", () => {
    expect(nm("TOMMY M 3.4 EDT SP.")).toBe("TOMMY");
    expect(nm("TOMMY MEN 3.4 EDT SP")).toBe("TOMMY");
    expect(nm("TOMMY MAN EDT 100ML (M)")).toBe("TOMMY");
  });
  it("DKNY, Ferragamo, Perry keep their names", () => {
    expect(nm("DKNY WOMEN EDT 100ML (W)")).toBe("DKNY");
    expect(nm("FERRAGAMO WOMEN 3.4 OZ. EDP SP")).toBe("FERRAGAMO");
    expect(nm("PERRY WOMEN 1.0 OZ EDT SP L")).toBe("PERRY");
  });
  it("a real name after the short form still wins", () => {
    expect(nm("TOMMY GIRL 6.7 EDT SP.")).toBe("GIRL");
    expect(nm("DKNY BE DELICIOUS 3.4 EDP")).toContain("DELICIOUS");
  });
});
