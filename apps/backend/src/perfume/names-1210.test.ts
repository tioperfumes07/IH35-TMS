import { describe, expect, it } from "vitest";
import { identify } from "./normalize.js";

const id = (d: string) => identify({ brand: null, description: d });
describe("owner 12-10 11:26 CT name corrections", () => {
  it("PLACERES (Sonia) = Estée Lauder Pleasures", () => {
    const r = id("PLACERES H."); expect(r.brand).toBe("ESTEE LAUDER"); expect(r.nameText).toContain("PLEASURES");
  });
  it("Paradiso Inferno is Benetton, any word order", () => {
    for (const d of ["INFERNO PARADISO W PINK 3.4OZ", "M-BENETTON INFERNO BLUE 3.4 S", "PARADISO INFERNO PINK EDT 100ML"]) {
      const r = id(d); expect(r.brand).toBe("BENETTON"); expect(r.nameText).toContain("PARADISO INFERNO");
    }
  });
  it("Lapidus / T LAPIDUS = Ted Lapidus", () => {
    expect(id("T LAPIDUS EXCITED MEN EDT (30ML)").brand).toBe("TED LAPIDUS");
    expect(id("LAPIDUS H.").brand).toBe("TED LAPIDUS");
  });
  it("Invictus VICTORY Elixir is never Invictus Elixir (2026)", () => {
    expect(id("INVICTUS V. ELIXIR PARFUM 100ML (M)").nameText).toContain("VICTORY ELIXIR");
    expect(id("PACO R INV VICTORY ELIXIR 3.4OZ EDP INTENSE").nameText).toContain("INVICTUS VICTORY ELIXIR");
    expect(id("PR INVICTUS ELIXIR RE 2026 100ML (M)").nameText).not.toContain("VICTORY");
    expect(id("INVICTUS ELXIR PARFUM 100ML TESTER").nameText).toContain("ELIXIR");
  });
});
describe("Invictus with no house printed", () => {
  it("reads Paco Rabanne from the product name", () => { expect(identify({ brand: null, description: "INVICTUS V. ELIXIR PARFUM 100ML (M)" }).brand).toBe("PACO RABANNE"); });
});
describe("HK 5-letter brand codes (L.103)", () => {
  it("CHRIS / DAVID / ALFRE / ELGANSO", () => {
    expect(identify({ brand: "CHRIS", description: "HIGHER EDT 100ML (M)" }).brand).toBe("DIOR");
    expect(identify({ brand: "DAVID", description: "COOL WATER WAVE EDT 125ML (MT)" }).brand).toBe("DAVIDOFF");
    expect(identify({ brand: "ALFRE", description: "DUNHILL BLACK EDT 100ML (M)" }).brand).toBe("DUNHILL");
    expect(identify({ brand: "ELGANSO", description: "EL GANSO BLUE CODE EDP 100ML (M)" }).brand).toBe("EL GANSO");
  });
});
describe("White Diamonds is Elizabeth Taylor (owner 12-10 12:09 CT)", () => {
  it("singular or plural, with or without the house", () => {
    for (const d of ["WHITE DIAMOND EDT 100ML (W)", "WHITE DIAMONDS 3.3 EDT SP L", "ELIZABETH TAYLOR WHITE DIAMOND EDT 100ML"]) {
      const r = identify({ brand: null, description: d }); expect(r.brand).toBe("ELIZABETH TAYLOR"); expect(r.nameText).toContain("WHITE DIAMONDS");
    }
  });
});
