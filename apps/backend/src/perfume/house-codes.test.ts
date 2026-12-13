import { describe, it, expect } from "vitest";
import { identify } from "./normalize.js";
const b = (d: string) => identify({ description: d } as never).brand;
// L.165 (owner 12-13 00:17 CT "find the brand for those items"): vendor house codes read as the house.
describe("L.165 vendor house codes", () => {
  it("Perfumes Plus SP = Secret Plus, never the famous house its name copies", () => {
    expect(b("L-SP 717 VIP PARTY NY 3.4 EDP SPR - 312352")).toBe("SECRET PLUS");
    expect(b("M-SP 1 BILLION LUCKY 3.4 EDP SPR  -  312373")).toBe("SECRET PLUS");
  });
  it("AAZ, G RECH, KOSMOS, MKORS, PERRIS, YDS", () => {
    expect(b("AAZ FOREVER SILVER 3.4 EDP L")).toBe("ARD AL ZAAFARAN");
    expect(b("L-G RECH FRENCH STORY 3.4 SPR - 27943")).toBe("GEORGES RECH");
    expect(b("KOSMOS EROS 3.4 EDP (M)")).toBe("KOSMOS");
    expect(b("MARC JOSEPH TENDER MOOD 3.3 EDP L")).toBe("MARC JOSEPH");
    expect(b("MKORS Pour Homme EDP 50 ml vapo")).toBe("MICHAEL KORS");
    expect(b("M-PERRIS AMBER GRIS 3.4 EDP S - 29156")).toBe("PERRIS MONTE CARLO");
    expect(b("L-YDS MONDAINE 3.2 EDP SPR - 26761")).toBe("YVES DE SISTELLE");
  });
  it("a line that only contains SP as spray is untouched", () => {
    expect(b("CALVIN KLEIN BEAUTY EDP SP 3.4oz")).toBe("CALVIN KLEIN");
  });
});
