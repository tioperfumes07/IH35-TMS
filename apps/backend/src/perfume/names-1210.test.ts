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
describe("LE PARFUM is the product, never the plain EDP (L.105)", () => {
  const k = (d: string) => identify({ brand: null, description: d }).key;
  it("Libre / My Way / Y Le Parfum read PARFUM even with EDP printed after", () => {
    expect(k("YSL LIBRE LE PARFUM 3.0 EDP W")).toBe(k("YSL LIBRE LE PARFUM 90ML (W)"));
    expect(k("YSL LIBRE LE PARFUM 3.0 EDP W")).not.toBe(k("YSL LIBRE 3.0 EDP SP L"));
    expect(k("ARMANI MY WAY LE PARFUM 3.0 EDP L REFILLABLE")).not.toBe(k("ARMANI MY WAY 3.0 EDP L REFILLABLE"));
    expect(identify({ brand: null, description: "YSL Y LE PARFUM (M) 100 ML VAPO" }).conc).toBe("PARFUM");
  });
  it("BLK ORCHID = Black Orchid", () => { expect(k("L-TOMFORD BLK ORCHID 1.7 PARFUM SPR")).toBe(k("TOM FORD BLACK ORCHID PARFUM 50ML (W)")); });
});
describe("L.107 set and Kaloo reads", () => {
  it("type + size + '+' is a set", () => {
    expect(identify({ brand: null, description: "JPG CL EDT50+Body Lotion 75 HD23 WOMAN" }).flags).toContain("SET");
    expect(identify({ brand: null, description: "MGFH EDP90+Body Lotion 100 MD26" }).flags).toContain("SET");
  });
  it("MINI PATPO is a name, not a mini", () => {
    expect(identify({ brand: "KALOO", description: "MINI PATPO EDS100ML KALOOBLU(M)" }).flags).not.toContain("MINI");
  });
});
describe("L.108 gift-with-purchase and aisle reads", () => {
  const f = (d: string, section: string | null = null) => identify({ brand: null, description: d, section }).flags;
  it("underscore and aisles", () => {
    expect(f("VICTORIA'S SECRET TEASE NT_250ML/8.4OZ_LOTION")).toContain("BODY");
    expect(f("EL ANR EYE SPRCRG GLCRM SYN MLT RC (W)", "TREATMENTS")).toContain("BODY");
  });
  it("accessories are VARIOUS, not sets or body", () => {
    expect(f("GS M FALL 12 GIFT DOPP KIT(GWP)")).toEqual(["VARIOUS"]);
    expect(f("JC GENERIC PINK & GOLD MAKEUP POUCH (GWP)")).toEqual(["VARIOUS"]);
    expect(f("1MILLION LEVEL 3 SHAKER KIT GWP (M)")).toEqual(["VARIOUS"]);
    expect(f("VER GENERIC SILVER BELTAG GWP (U)")).toEqual(["VARIOUS"]);
  });
  it("without pouch is the bottle; 1PC is not a set; duo kit and spray + pouch are sets", () => {
    expect(f("FUEL FOR LIFE HOMME W/O POUCH EDT 125ML (M)")).toEqual([]);
    expect(f("COMPACT CASE FOR THE UV PROTECTIVE COMPACT FOUNDATION (1PC)")).not.toContain("SET");
    expect(f("IM L'EAU D'ISSEY DUO KIT 2 50ML GWP")).toContain("SET");
    expect(f("COACH FLORAL PURSE SPRAY + POUCH (GWP)")).toContain("SET");
  });
});
describe("L.108b aisle BODY yields to the line's own fragrance type", () => {
  it("perfume on the treatments aisle is not body; cream is", () => {
    expect(identify({ brand: "CLINIQUE", description: "AROM ELIXIR PERFUM SPRAY 100ML/3.4FLOZ (T)", section: "TREATMENTS" }).flags).not.toContain("BODY");
    expect(identify({ brand: "CLINIQUE", description: "ALL ABOUT EYES 15ML (T)", section: "TREATMENTS" }).flags).toContain("BODY");
  });
});
describe("L.109 O typed for zero", () => {
  it("5OML is 50 ml", () => {
    expect(identify({ brand: "CHLOE", description: "CHLOE LOVE EDP 5OML (WT)" }).sizeMl).toBe(50);
    expect(identify({ brand: null, description: "SAUVAGE EDT 1OOML" }).sizeMl).toBe(100);
  });
});
describe("L.110 spellings", () => {
  it("M-BENZ is Mercedes Benz, not a man's line; AQVA is AQUA; an unclosed (WT is a tester", () => {
    const m = identify({ brand: "M-BENZ", description: "M-BENZ WOMAN EDP 90ML (W)" });
    expect(m.brand).toBe("MERCEDES BENZ"); expect(m.gender).toBe("W");
    expect(identify({ brand: "BVLGA", description: "AQVA POUR HOMME 100ML EDT (MT)" }).nameText).toContain("AQUA");
    expect(identify({ brand: "CALVIN KLEIN", description: "CK IN2U HER EDT 100ML(WT" }).flags).toContain("TESTER");
  });
});
describe("L.113 UNBOX is a flag, not a name word", () => {
  it("U/B and UNB read as unboxed testers with a clean name and the printed gender", () => {
    const k = identify({ brand: null, description: "JOCKEY PHYSICAL 3.4 SP M U/B" });
    expect(k.nameText).toBe("PHYSICAL"); expect(k.gender).toBe("M"); expect(k.flags).toContain("TESTER");
    expect(identify({ brand: null, description: "BEBE 3.4 EDP SP L UNBOX" }).nameText).not.toContain("UNBOX");
    expect(identify({ brand: null, description: "FORD MUS HER 50 YEAR 3.4 L UNB" }).flags).toContain("TESTER");
  });
});
describe("L.114 sizes", () => {
  it("a name decimal over 8.5 oz is not a size; sample ounces read exactly", () => {
    expect(identify({ brand: null, description: "LACOSTE L 12.12 NOIR MEN 3.3 EDT SP" }).sizeMl).toBe(100);
    expect(identify({ brand: null, description: "PARFUMS DE MARLY CARLISLE 0.05OZ EDP MEN VIALS" }).sizeMl).toBe(1.5);
    expect(identify({ brand: null, description: "X 0.04 OZ EDP" }).sizeMl).toBe(1.2);
  });
});
describe("L.115 UB and a trailing Tes", () => {
  it("are tester marks, not name words", () => {
    const a = identify({ brand: null, description: "PERRY PORTFOLIO ELITE 3.4 M UB" }); expect(a.flags).toContain("TESTER"); expect(a.nameText).not.toContain("UB");
    const b = identify({ brand: null, description: "La Vie Est Belle Inten EDP 50ml Tes" }); expect(b.flags).toContain("TESTER"); expect(b.nameText).not.toContain("TES");
  });
});
describe("L.116 version decimal", () => {
  it("a N.0 version before the bottle size is not the size", () => {
    expect(identify({ brand: null, description: "ARIANA GRANDE THANK U NEXT 2.0 3.4 EAU DE PARFUM SPRAY" }).sizeMl).toBe(100);
    expect(identify({ brand: null, description: "CK ONE 2.0 EDT" }).sizeMl).toBe(60);
  });
});
describe("L.118 HK set and tester codes", () => {
  it("EST is a gift set, + N PZAS / XMAS H|M / A5 are not name words, house codes read only before EST/TST", () => {
    const a = id("MUG EST NOVA + 2 PIEZAS EDP 100 ml XMAS M A5");
    expect(a.brand).toBe("MUGLER"); expect(a.nameText).toBe("NOVA SET"); expect(a.sizeMl).toBe(100); expect(a.gender).toBe("W"); expect(a.flags).toContain("SET"); expect(a.flags).not.toContain("VARIOUS");
    const b = id("AZZ EST CHROME + 1 PZA EDT 50 ml A4"); expect(b.brand).toBe("AZZARO"); expect(b.sizeMl).toBe(50); expect(b.conc).toBe("EDT");
    const c = id("ATL TST AMBRE NECTAR EDP 100 ml UNISEX A5"); expect(c.brand).toBe("VERSACE"); expect(c.nameText).toBe("ATELIER AMBRE NECTAR"); expect(c.flags).toContain("TESTER");
    expect(id("COACH EST BLUE + 2 PZAS EDT 100 ml XMAS H A5").gender).toBe("M");
    const v = id("LA VIE EST BELLE EDP 100ML (W)"); expect(v.nameText).toBe("LA VIE EST BELLE"); expect(v.flags).not.toContain("SET");
    expect(id("BE DELICIOUS EDP 100ML").brand).not.toBe("BILLIE EILISH");
    const l = id("LAC EST L1212 BLANC EDT 100 ml XMAS H A5"); expect(l.brand).toBe("LACOSTE"); expect(l.gender).toBe("M"); expect(l.flags).toContain("SET");
    expect(id("D&G TST NEW LIGHT BLUE POUR HOMME EDT 100 ML").gender).toBe("M");
  });
});
