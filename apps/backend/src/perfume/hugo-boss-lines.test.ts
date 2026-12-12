import { describe, it, expect } from "vitest";
import { identify } from "./normalize.js";
const nm = (d: string) => identify({ description: d } as never).nameWords.join(" ");
// L.162 (owner 12-12 17:58 CT): "hugo woman is usually the hugo red woman and the boss woman is usually the boss white woman boss blanco".
describe("L.162 Hugo and Boss are separate lines; Hugo Woman = red, Boss Woman = white", () => {
  it("Hugo Woman reads as the red one", () => {
    expect(nm("HUGO WOMAN EDT 125ML (WT)")).toContain("RED");
    expect(nm("HUGO (W)EDP SP 2.5oz")).toContain("RED");
  });
  it("Boss Woman reads as the white one, however the white is written", () => {
    expect(nm("BOSS WOMEN EDP 90ML (W)")).toContain("WHITE");
    expect(nm("L-BOSS WOMAN(white) 3.0 EDP SPR - 943")).toContain("WHITE");
  });
  it("Hugo Man and Boss Man never collapse to one name", () => {
    expect(nm("HUGO MAN 4.2 OZ EDT SPRAY")).toBe("HUGO");
    expect(nm("M-BOSS MAN 3.4 EDT SPR - 33641")).toBe("BOSS");
  });
  it("real product names keep their own words", () => {
    expect(nm("BOSS FEMME EDP 75ML (W)")).toBe("FEMME");
    expect(nm("HUGO WOMAN EXTREME 50ML EDP (WT)")).not.toContain("RED");
    expect(nm("HUGO XX W 3.4oz EDT")).toBe("XX");
  });
});
