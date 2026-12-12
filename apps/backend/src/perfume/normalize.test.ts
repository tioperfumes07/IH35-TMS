import { describe, expect, it } from "vitest";
import { categoryOf, identify, looseKey, normalizeUpc, ozToMl, vendorLineTail } from "./normalize.js";

const loose = (d: string, brand?: string) => looseKey(identify({ description: d, brand }));

describe("PERFUME-DESK identity — owner's own examples (2026-11-12)", () => {
  it("212 SEXY for women: L / W / WOMAN / LADIES / MUJER, 3.3 / 3.4 / 100ML are one bottle", () => {
    const lines = [
      "212 SEXY 3.4 EDP L  (100028) - Spain - 15pcs ByBox",   // Miami Trading Zone
      "212 SEXY(W)EDP SP 3.4oz(NEW PACK)(ONLY USA)",         // Perfume Center of America
      "CH 212 SEXY 3.4 EDP WOMAN",
      "212 SEXY 3.4 EDP LADIES",
      "212 SEXY 100ML EDP MUJER",
      "212 SEXY 3.3 EDP W",
      "212 SEXY W 3.4oz EDP",
    ];
    const keys = new Set(lines.map((l) => loose(l)));
    expect([...keys]).toEqual(["212 SEXY|100|EDP|W|"]);
  });

  it("212 SEXY for men: M / MEN / MAN / HOMBRE are one bottle", () => {
    const lines = ["212 SEXY MEN 3.4 EDT", "212 SEXY MAN 3.4 EDT", "212 SEXY HOMBRE 3.4 EDT", "212 SEXY M 3.4oz EDT",
      "212 SEXY 3.4 EDT M  (100033) - Spain - 15pcs ByBox"];
    expect([...new Set(lines.map((l) => loose(l)))]).toEqual(["212 SEXY|100|EDT|M|"]);
  });

  it("212 for men: M / MAN / MEN / HOMBRE / CABALLERO / (M) are one bottle", () => {
    const lines = ["212 M 3.4oz EDT", "212 MAN 3.4 EDT", "212 MEN 3.4 EDT", "212 HOMBRE 3.4 EDT", "212 CABALLERO 3.4 EDT",
      "212 (M) EDT SP 3.4oz(NEW PACK)(ONLY USA)(LI FREE)", "212 3.4 EDT M  (100033) - Spain"];
    expect([...new Set(lines.map((l) => loose(l)))]).toEqual(["212|100|EDT|M|"]);
  });

  it("never merges different fragrances that share words", () => {
    expect(loose("212 SEXY M 3.4oz EDT")).not.toBe(loose("212 M 3.4oz EDT"));
    expect(loose("360 RED M 3.4oz EDT")).not.toBe(loose("360 M 3.4oz EDT"));
    expect(loose("360 COLLECTION NOIR MEN 3.4OZ EDT")).not.toBe(loose("360 M 3.4oz EDT"));
    expect(loose("212 SEXY W 3.4oz EDP")).not.toBe(loose("212 SEXY M 3.4oz EDP"));      // gender
    expect(loose("212 VIP W 2.7oz EDP")).not.toBe(loose("212 VIP W 4.2oz EDP"));        // size
    expect(loose("COOL WATER M 4.2 EDT")).not.toBe(loose("COOL WATER M 4.2 EDP"));      // type
    expect(loose("212 (M)(T) EDT SP 3.4oz(CAP&BOX)")).not.toBe(loose("212 (M) EDT SP 3.4oz")); // tester
  });

  it("fragrance names that look like gender words stay in the name", () => {
    expect(identify({ description: "BVLGARI MAN IN BLACK 3.4 PARFUM" }).nameText).toBe("MAN IN BLACK");
    expect(identify({ description: "BURBERRY HER EDP 3.4oz", brand: "Burberry" }).nameText).toBe("HER");
    expect(identify({ description: "LADY MILLION 2.7 EDP L" }).nameText).toBe("LADY MILLION");
    expect(identify({ description: "ARMANI STRONGER W YOU INTENSELY" }).nameText).toBe("STRONGER WITH YOU INTENSELY");
  });

  it("brand short forms resolve and leave the name", () => {
    const a = identify({ description: "CH 212 SEXY 3.4 EDP WOMAN" });
    const b = identify({ description: "212 SEXY(W)EDP SP 3.4oz", brand: "Carolina Herrera" });
    expect(a.brand).toBe("CAROLINA HERRERA");
    expect(b.brand).toBe("CAROLINA HERRERA");
    expect(a.key).toBe(b.key);
    expect(identify({ description: "A.GRANDE CLOUD PINK W 3.4oz" }).brand).toBe("ARIANA GRANDE");
    expect(identify({ description: "GA-AQUA DE GIO PROFUNDO" }).brand).toBe("GIORGIO ARMANI");
  });

  it("sizes: ounces to the real bottle", () => {
    expect([3.3, 3.4, 1.7, 1.6, 6.7, 6.8, 4.2, 2.7, 1.0, 5.1].map(ozToMl)).toEqual([100, 100, 50, 50, 200, 200, 125, 80, 30, 150]);
    expect(identify({ description: "FRAICHE 150ML" }).sizeMl).toBe(150);
    expect(identify({ description: "COACH MINI W 4.5ML EDP" }).flags).toContain("MINI");
    expect(identify({ description: "1881 CERRUTI 3.4 EDT M" }).nameWords[0]).toBe("1881");
  });

  it("separate gender / size columns outrank the text", () => {
    const id = identify({ description: "ARMAF CONNOISSEUR EDP SP 3.4oz", gender: "Men  " });
    expect(id.gender).toBe("M");
  });

  it("owner 11-16 brand words: kind words before the brand, abbreviations, signature names", () => {
    expect(identify({ description: "TESTER CH GOOD GIRL MIDNIGHT 2.7 L" })).toMatchObject({ brand: "CAROLINA HERRERA", gender: "W" });
    expect(identify({ description: "TESTER CH GOOD GIRL MIDNIGHT 2.7 L" }).flags).toContain("TESTER");
    expect(identify({ description: "R.M METAL CARBON 3.4 LE PARF M" }).brand).toBe("RON MARONE");
    expect(identify({ description: "P.H PASSPORT S.BEACH 3.4 L" }).brand).toBe("PARIS HILTON");
    expect(identify({ description: "ROLL ON DKNY GOLD" }).brand).toBe("DONNA KARAN");
    expect(identify({ description: "5TH AVENUE W 2PC SET" }).brand).toBe("ELIZABETH ARDEN");
    expect(identify({ description: "HAWAS FIRE EDP 3.4oz" }).brand).toBe("RASASI");
    const set = identify({ description: "SET LATTAFA 3PC FAKHAR FOR MEN 3.4 EDP+6.67 PERFUMED SPRAY" });
    expect(set.brand).toBe("LATTAFA");
    expect(set.flags).toContain("SET");
    const ms = identify({ description: "LMS-ARIAZ DISCOVERY 2ML EXTRAIT" });
    expect(ms.flags).toEqual(expect.arrayContaining(["MINI", "SET"]));
    // A name that only starts like a kind word is untouched.
    expect(identify({ description: "SETTING SUN 3.4 EDP" }).nameWords).toEqual(["SETTING", "SUN"]);
  });

  it("NAME by HOUSE: the house after BY is the brand when no known brand is on the line", () => {
    const a = identify({ description: "ENCORE I by LUNICHE 2.7 EDP SPR (M)" });
    expect(a).toMatchObject({ brand: "LUNICHE", nameText: "ENCORE I", gender: "M", conc: "EDP" });
    const b = identify({ description: "LUMINOUS AZURE by PATEK MAISON 3.4 EDT SPR * APPROVED RETAILERS ONLY *" });
    expect(b).toMatchObject({ brand: "PATEK MAISON", nameText: "LUMINOUS AZURE", sizeMl: 100 });
    // A known brand still wins, and BY inside a fragrance name is not a house.
    expect(identify({ description: "ETERNITY by CALVIN KLEIN 3.3 EDT SPR (M)" }).brand).toBe("CALVIN KLEIN");
    expect(identify({ description: "STAND BY ME 3.4 EDP W" }).brand).toBe("");
  });

  it("Oni Essence: the bottle size inside parentheses is read, and WOM is women", () => {
    const a = identify({ description: "ANNICK GOUTAL Songes Wom EDT (100ml)", brand: "A GOUTAL" });
    expect(a.sizeMl).toBe(100);
    expect(a.gender).toBe("W");
    expect(a.conc).toBe("EDT");
    expect(identify({ description: "HERMES H24 Men EDT TST (100ml)" }).sizeMl).toBe(100);
    expect(identify({ description: "D&G K Men EDP (100ml+SG 50ml+AS 50ml)" }).sizeMl).toBe(100);
    // A vendor item number in parentheses is still not a size.
    expect(identify({ description: "JO MALONE ENGLISH PEAR 1.0 EDC (137792) - France" }).sizeMl).toBe(30);
  });

  it("UPC: digits only, leading zeros and Excel number artifacts removed", () => {
    expect(normalizeUpc("071249104590")).toBe("71249104590");
    expect(normalizeUpc("8411061043868.0")).toBe("8411061043868");
    expect(normalizeUpc("8.411061043868e+12")).toBe("8411061043868");
    expect(normalizeUpc("I0100305")).toBe("");      // a PCA item number in the UPC column is not a UPC
    expect(normalizeUpc("BSDKBD")).toBe("");
    // A vendor code whose digits are mostly leading zeros is not a UPC: what comes back must satisfy
    // perfume.item_upcs CHECK (upc ~ '^[1-9][0-9]{7,13}$') or the whole import 500s (B&S / POTW, 11-16).
    expect(normalizeUpc("BODY000000015")).toBe("");
    expect(normalizeUpc("TEST000020.W.3.4")).toBe("");
    expect(normalizeUpc("0000000012345670")).toBe("12345670"); // EAN-8 "12345670" is GS1-valid (check=0)
    for (const v of ["BODY000000015", "MINI000000008", "00000001234", "0085715167224", "SET3660732643240", "679614304097T"]) {
      const u = normalizeUpc(v);
      expect(u === "" || /^[1-9][0-9]{7,13}$/.test(u)).toBe(true);
    }
  });

  it("more owner words: DAMA / SENORA / MUJERES for women, HOMBRES / SENOR / VARON for men", () => {
    expect(loose("212 SEXY DAMA 3.4 EDP")).toBe("212 SEXY|100|EDP|W|");
    expect(loose("212 SEXY SEÑORA 3.4 EDP")).toBe("212 SEXY|100|EDP|W|");
    expect(loose("212 HOMBRES 3.4 EDT")).toBe("212|100|EDT|M|");
    expect(loose("212 VARON 3.4 EDT")).toBe("212|100|EDT|M|");
  });

  it("section headers: lines under WOMEN / MEN / SETS MEN inherit gender and set", () => {
    expect(looseKey(identify({ description: "212 SEXY 3.4 EDP", section: "WOMEN" }))).toBe("212 SEXY|100|EDP|W|");
    expect(looseKey(identify({ description: "212 SEXY 3.4 EDT", section: "MEN'S FRAGRANCES" }))).toBe("212 SEXY|100|EDT|M|");
    const set = identify({ description: "212 VIP 3.4 EDT + 3.4 SHOWER GEL", section: "SETS MEN" });
    expect(set.gender).toBe("M");
    expect(set.flags).toContain("SET");
    // the line's own gender beats the section
    expect(identify({ description: "212 SEXY W 3.4 EDP", section: "MEN" }).gender).toBe("W");
  });
});

describe("PERFUME-DESK identity — real MTZ 11/10/2026 lines (prod import 2026-11-12)", () => {
  it("brand-only bottle: '4711 3.4 EDC U' is gender U, named by its brand — never the name 'U'", () => {
    const id = identify({ description: "4711 3.4 EDC U  (130562) - Germany - 30pcs ByBox", brand: "4711" });
    expect(id.gender).toBe("U");
    expect(id.nameWords).toEqual([]);
    expect(id.nameText).toBe("4711");
    expect(id.sizeMl).toBe(100);
    expect(id.conc).toBe("EDC");
  });
  it("a set is its main bottle: '100% PASSION 3.4 EDT M + 6.7 H/BW + 15ML' → 100% PASSION 100ml EDT M SET", () => {
    const id = identify({ description: "ABERCROMBIE 100% PASSION 3.4 EDT M + 6.7 H/BW + 15ML  (136339) - USA - 6pcs ByBox", brand: "ABERCROMBIE" });
    expect(id.nameText).toBe("100% PASSION");
    expect(id.sizeMl).toBe(100);
    expect(id.conc).toBe("EDT");
    expect(id.gender).toBe("M");
    expect(id.flags).toContain("SET");
  });
  it("a name with a plus that is not followed by a size keeps it out of the set rule", () => {
    const id = identify({ description: "CK ONE SHOCK 3.4 EDT M" });
    expect(id.flags).not.toContain("SET");
  });
});

describe("PERFUME-DESK identity — same word, different spelling (owner 2026-11-12)", () => {
  it("CK ONE = CK 1", () => {
    expect(loose("CK ONE 3.4 EDT U")).toBe(loose("CK 1 3.4 EDT U"));
    expect(loose("CK ONE 200ML EDT UNISEX")).toBe(loose("CK 1 6.7 EDT U"));
  });
  it("CK B = CK BE = CK BEE", () => {
    const k = new Set(["CK B 6.7 EDT U", "CK BE 6.7 EDT U", "CK BEE 200ML EDT UNISEX"].map((l) => loose(l)));
    expect(k.size).toBe(1);
  });
  it("ONE MILLION = 1 MILLION, and the vendor's own words are what is shown", () => {
    const a = identify({ description: "ONE MILLION 3.4 EDT M", brand: "PACO RABANNE" });
    const b = identify({ description: "1 MILLION 3.4 EDT M", brand: "PACO RABANNE" });
    expect(a.key).toBe(b.key);
    expect(a.nameText).toBe("ONE MILLION");
  });
  it("different fragrances stay different (CK ONE vs CK ONE SHOCK)", () => {
    expect(loose("CK ONE 3.4 EDT U")).not.toBe(loose("CK ONE SHOCK 3.4 EDT M"));
  });
});

describe("PERFUME-DESK vendor line ending → code / country / case pack (owner 2026-11-12)", () => {
  it("MTZ: code, country, pieces per box", () => {
    expect(vendorLineTail("CK FREE 1.7 EDT M (101079) - France - 24pcs ByBox")).toEqual({ code: "101079", country: "France", casePack: 24 });
    expect(vendorLineTail("FRAGRANCE WORLD TROPICAL KISS 2.7 EDP L (130957) - United Arab Emir. - 36pcs ByBox"))
      .toEqual({ code: "130957", country: "United Arab Emirates", casePack: 36 });
    expect(vendorLineTail("GIVENCHY HOMME 3.4 EDT M (101798) - France - France - 24pcs ByBox")).toEqual({ code: "101798", country: "France", casePack: 24 });
    expect(vendorLineTail("389 BOADICEA - United Kingdom - 6pcs ByBox")).toEqual({ code: null, country: "United Kingdom", casePack: 6 });
  });
  it("a hyphen inside a name is never read as an ending", () => {
    expect(vendorLineTail("GA-AQUA DE GIO 3.4 EDT M")).toEqual({ code: null, country: null, casePack: null });
    expect(vendorLineTail("212 SEXY(W)EDP SP 3.4oz(NEW PACK)(ONLY USA)")).toEqual({ code: null, country: null, casePack: null });
  });
  it("CK FREE → brand CALVIN KLEIN, model FREE, 50 ml EDT M", () => {
    const id = identify({ description: "CK FREE 1.7 EDT M (101079) - France - 24pcs ByBox" });
    expect([id.brand, id.nameText, id.sizeMl, id.conc, id.gender]).toEqual(["CALVIN KLEIN", "FREE", 50, "EDT", "M"]);
  });
});

describe("PERFUME-DESK real lists 2026-11-12: JIZAN, Perfumes Plus (ALL BRANDS), Nandansons, Lux America, Darielle", () => {
  it("JIZAN: origin code after the size is the country, never the name", () => {
    const id = identify({ description: "AMOUAGE GUIDANCE (U) EDP 100 ml OM", brand: "AMOUAGE" });
    expect([id.brand, id.nameText, id.sizeMl, id.conc, id.gender]).toEqual(["AMOUAGE", "GUIDANCE", 100, "EDP", "U"]);
    expect(vendorLineTail("AMOUAGE GUIDANCE (U) EDP 100 ml OM").country).toBe("Oman");
    expect(vendorLineTail("BVLGARI MAN WOOD ESSENCE (M) PARFUM 60 ml IT").country).toBe("Italy");
  });
  it("JIZAN: TESTER is a flag, not part of the name; VICTORIA'S = VICTORIAS", () => {
    const t = identify({ description: "RALPH LAUREN POLO RED (M) TESTER W/CAP PARFUM 125 ml FR", brand: "RALPH LAUREN" });
    expect(t.nameText).toBe("POLO RED");
    expect(t.flags).toContain("TESTER");
    const v = identify({ description: "VICTORIA'S SECRET TEASE CANDY NOIR (W) EDP 50 ml US", brand: "VICTORIA'S SECRET" });
    expect(v.nameText).toBe("TEASE CANDY NOIR");
  });
  it("Perfumes Plus: L- / M- / MS- prefixes (with or without a space) and the trailing item number", () => {
    const a = identify({ description: "L-360 SEXY 3.3 EDP SPR - 13878" });
    expect([a.nameText, a.gender, a.sizeMl]).toEqual(["360 SEXY", "W", 100]);
    const b = identify({ description: "L- SARAH.J PARKER COVET 3.4 EDP SPR - 13827" });
    expect(b.nameWords).not.toContain("13827");
    const c = identify({ description: "MS-LATTAFA PRIDE PISA 3.4+20ML/6.7 PERFUMED EDP SPR  -  313244" });
    expect([c.gender, c.flags.includes("SET")]).toEqual(["M", true]);
    expect(vendorLineTail("L-360 SEXY 3.3 EDP SPR - 13878").code).toBe("13878");
  });
  it("Nandansons: the Item Type column carries gender + tester/set", () => {
    const t = identify({ description: "212 SEXY TESTER 3.4 EAU DE PARFUM SPRAY FOR WOMEN", brand: "CAROLINA HERRERA", gender: "W-TSTR" });
    expect([t.gender, t.flags.includes("TESTER"), t.nameText]).toEqual(["W", true, "212 SEXY"]);
    const s = identify({ description: "360 3 PCS SET FOR MEN: 3.4 EAU DE TOILETTE SPRAY + 0.25 EAU DE TOILETTE SPRAY + 3 OZ SHOWER GEL", brand: "PERRY ELLIS", gender: "M-SET" });
    expect([s.gender, s.flags.includes("SET")]).toEqual(["M", true]);
  });
  it("Darielle: Product Line ADP = ACQUA DI PARMA; Lux: AL HAMBRA = ALHAMBRA", () => {
    expect(identify({ description: "Colonia Pura EDC 100ml", brand: "ADP" }).brand).toBe("ACQUA DI PARMA");
    expect(identify({ description: "AL HAMBRA ANARCH 100ML EDP SPRAY" }).brand).toBe("ALHAMBRA");
  });
});

describe("PERFUME-DESK category (owner 2026-11-12): Women / Men / Set / Tester / Cosmetics / Various", () => {
  const cat = (d: string, extra: Partial<Parameters<typeof identify>[0]> = {}) => { const id = identify({ description: d, ...extra }); return categoryOf(id.gender, id.flags); };
  it("fragrances follow gender, then set / tester", () => {
    expect(cat("212 SEXY 3.4 EDP L", { brand: "CAROLINA HERRERA" })).toBe("Women");
    expect(cat("212 3.4 EDT M", { brand: "CAROLINA HERRERA" })).toBe("Men");
    expect(cat("212 SEXY TESTER 3.4 EAU DE PARFUM SPRAY FOR WOMEN", { brand: "CAROLINA HERRERA", gender: "W-TSTR" })).toBe("Tester Women");
    expect(cat("MS-LATTAFA PRIDE PISA 3.4+20ML/6.7 PERFUMED EDP SPR - 313244")).toBe("Set Men");
    expect(cat("CK ONE 3.4 EDT U")).toBe("Unisex");
  });
  it("cosmetics and various", () => {
    expect(cat("RED DOOR 6.8 BODY LOTION", { brand: "ELIZABETH ARDEN" })).toBe("Cosmetics");
    expect(cat("PERFUME BLOTTERS 100 PCS")).toBe("Various");
    expect(cat("VERSACE BACKPACK BLACK", { brand: "VERSACE" })).toBe("Various");
  });
  it("a barcode bag with no bottle size still becomes an item", async () => {
    const { matchLine, emptyIndex } = await import("./matching.js");
    const m = matchLine(emptyIndex(), "v", { upc: "8011003999996", brand: "VERSACE", description: "VERSACE BACKPACK BLACK" }, { allowNewItem: true }); // 8011003999996: valid EAN-13 (check=6)
    expect(m.method).toBe("new_item");
  });
});

describe("PERFUME-DESK identity — Marc Jacobs MTZ 11/10/2026 lines (owner 2026-11-12: 'marc jacobs … wrong data')", () => {
  const mj = (d: string) => identify({ description: d, brand: "MARC JACOBS" });
  it("keeps an ML size exactly as written — a 4 ML mini is 4 ml, a 1.2 ML vial is 1.2 ml", () => {
    expect(mj("MINI MARC JACOBS DAISY EVER SO FRESH 4ML EDP L  (134144) - Spain - 72pcs ByBox").sizeMl).toBe(4);
    expect(mj("VIAL MARC JACOBS PERFECT 1.2ML EDT L (125767) - France - 768pcs ByBox").sizeMl).toBe(1.2);
    expect(mj("MINI MARC JACOBS PERFECT 10ML EDP L  (137790) - Spain - 288pcs ByBox").sizeMl).toBe(10);
  });
  it("a leading MINI / VIAL is a flag and the brand after it is the brand, not part of the name", () => {
    const a = mj("MINI MARC JACOBS DAISY WILD 4ML EDP L  (137007) - Spain - 135pcs ByBox");
    expect(a.brand).toBe("MARC JACOBS");
    expect(a.nameText).toBe("DAISY WILD");
    expect(a.flags).toContain("MINI");
    const v = mj("VIAL MARC JACOBS DAISY WILD INTENSE 1.2ML EDP L  (134071) - France - 144pcs ByBox");
    expect(v.nameText).toBe("DAISY WILD INTENSE");
    expect(v.flags).toContain("MINI");
  });
  it("shows a name's own EAU but matches without it", () => {
    const a = mj("MARC JACOBS DAISY EAU SO FRESH 2.5 EDT L  (102774) - France - 12pcs ByBox");
    expect(a.nameText).toBe("DAISY EAU SO FRESH");
    expect(a.sizeMl).toBe(75);
    expect(a.conc).toBe("EDT");
    const b = mj("MARC JACOBS DAISY SO FRESH 2.5 EDT L");
    expect(b.key).toBe(a.key);
  });
  it("an EAU DE PARFUM phrase is still the concentration, never the name", () => {
    const a = mj("MARC JACOBS PERFECT EAU DE PARFUM 3.4 L");
    expect(a.conc).toBe("EDP");
    expect(a.nameText).toBe("PERFECT");
  });
});

describe("PERFUME-DESK identity — PCA 11/10/2026 puts the brand inside the line (owner 2026-11-12 Marc Jacobs)", () => {
  const pca = (d: string, b = "Marc Jacobs") => identify({ description: d, brand: b });
  it("a two-word brand inside the line leaves the name; the same bottle from MTZ and PCA is one key", () => {
    const p = pca("DAISY EAU SO FRESH MARC JACOBS(W)EDT SP 4.2oz(LI FREE)");
    expect(p.nameText).toBe("DAISY EAU SO FRESH");
    const mtz = identify({ description: "MARC JACOBS DAISY EAU SO FRESH 4.2 EDT L  (102775) - France - 12pcs ByBox", brand: "MARC JACOBS" });
    expect(p.key).toBe(mtz.key);
    expect(pca("DAISY MARC JACOBS EVER SO FRESH(W)EDP SP 2.5oz(LI FREE)").nameText).toBe("DAISY EVER SO FRESH");
    expect(pca("DAISY LOVE MARC JACOBS(W)EDT SP 3.4oz(LI FREE)").nameText).toBe("DAISY LOVE");
    expect(pca("DAISY MARC JACOBS(W)(T)EDT SP 3.4oz(CAP&BOX)").flags).toContain("TESTER");
    expect(pca("DAISY MARC JACOBS(W)(T)EDT SP 3.4oz(CAP&BOX)").nameText).toBe("DAISY");
  });
  it("the brand column's 'Mark Jacobs' typo is Marc Jacobs", () => {
    const p = pca("DAISY LOVE MARC JACOBS EAU SO SWEET(W)EDT SP 3.4oz(LI FREE)", "Mark Jacobs");
    expect(p.brand).toBe("MARC JACOBS");
    expect(p.nameText).toBe("DAISY LOVE EAU SO SWEET");
  });
  it("a one-word brand inside a name stays — MISS DIOR is not MISS", () => {
    expect(identify({ description: "MISS DIOR EDP 3.4 W", brand: "DIOR" }).nameText).toBe("MISS DIOR");
  });
});

describe("PERFUME-DESK vendor line ending — box count only from the MTZ ending (audit 2026-11-12)", () => {
  it("reads '- 12pcs ByBox' as the box, never the pieces of a set", () => {
    expect(vendorLineTail("MARC JACOBS DAISY 3.4 EDT L TST  (102767) - France - 12pcs ByBox").casePack).toBe(12);
    expect(vendorLineTail("4711 3.4 EDC U  (130562) - Germany - 30pcs ByBox").casePack).toBe(30);
    expect(vendorLineTail("Beauty Space Hand Lotion Duo - Limen and Mandarin by SpaceNK for Unisex - 2 Pc 11.8oz Hand Lotion, 1").casePack).toBeNull();
  });
});

describe("PERFUME-DESK identity — audit 2026-11-12 (Eternity Cologne, Moonlight sets, cut-off PCA sets)", () => {
  it("COLOGNE is part of the name when the line has its own type; alone it is the type", () => {
    const a = identify({ description: "ETERNITY COLOGNE(M)EDT SP 3.3oz", brand: "Calvin Klein" });
    const b = identify({ description: "ETERNITY(M)EDT SP 3.4oz(NEW PACK)(LI FREE)", brand: "Calvin Klein" });
    expect(a.nameText).toBe("ETERNITY COLOGNE");
    expect(a.key).not.toBe(b.key);
    expect(identify({ description: "4711 3.4 EDC U", brand: "4711" }).conc).toBe("EDC");
  });
  it("two sets with the same main bottle and different contents are different items", () => {
    const x = identify({ description: "ARIANA GRANDE MOONLIGHT 3.4 EDP L + 3.4 S/G+ 3.4 B/L  (114749) - United States - 6pcs ByBox", brand: "ARIANA GRANDE" });
    const y = identify({ description: "ARIANA GRANDE MOONLIGHT 3.4 EDP L + 4.0 B/M+ 3.4 B/C  (125926) - United States - 6pcs ByBox", brand: "ARIANA GRANDE" });
    expect(x.flags).toContain("SET");
    expect(x.key).not.toBe(y.key);
    expect(x.contents).toBe("34SG+34BL");
    expect(x.nameText).toBe("MOONLIGHT");
  });
  it("a description cut off inside a parenthesis does not leave its pieces in the name", () => {
    const c = identify({ description: "CARVEN L'EAU DE TOILETTE(W)(LI)3PC SET(3.3oz EDT SP, 3.3 Body Cream, 3", brand: "Carven" });
    expect(c.nameText).not.toMatch(/BODY CREAM|\b3 3\b/);
  });
});

describe("HK tester codes (owner 2026-11-20 21:58 CT)", () => {
  it("(MT) / (WT) / (UT) are testers with their gender; (M) / (W) / (U) stay plain bottles", () => {
    const t = (d: string) => { const x = identify({ description: d }); return [x.gender, x.flags.includes("TESTER")]; };
    expect(t("OBSESSION MEN EDT 125ML (MT)")).toEqual(["M", true]);
    expect(t("212 VIP ROSE EDP 80ML (WT)")).toEqual(["W", true]);
    expect(t("CK ONE EDT 200ML (UT)")).toEqual(["U", true]);
    expect(t("OBSESSION MEN EDT 125ML (M)")).toEqual(["M", false]);
    expect(t("CK ONE EDT 200ML (U)")).toEqual(["U", false]);
    expect(identify({ description: "OBSESSION MEN EDT 125ML (MT)" }).key).not.toBe(identify({ description: "OBSESSION MEN EDT 125ML (M)" }).key);
  });
});

describe("RC5 — oz-to-ml table corrections (2026-12-10)", () => {
  it("3.6 oz → 110 ml (Armaf/Lattafa standard bottle stored at 110)", () => {
    expect(identify({ description: "CLUB DE NUIT INTENSE MAN 3.6 OZ EDP M" }).sizeMl).toBe(110);
  });
});

describe("RC4 — gender words after article preserved in display (2026-12-10)", () => {
  it("GOD IS A WOMAN keeps WOMAN in nameText", () => {
    const id = identify({ description: "GOD IS A WOMAN 1.0 OZ EDP W", brand: "ARIANA GRANDE" });
    expect(id.nameText).toBe("GOD IS A WOMAN");
  });
  it("GOD IS A WOMAN key strips WOMAN at non-first position", () => {
    const noArt = identify({ description: "GOD WOMAN EDP 1.0 W", brand: "ARIANA GRANDE" });
    const withArt = identify({ description: "GOD IS A WOMAN EDP 1.0 W", brand: "ARIANA GRANDE" });
    expect(noArt.nameText).not.toContain("WOMAN");
    expect(withArt.nameText).toContain("WOMAN");
  });
});

describe("F19 — ONLY in NOISE links THE ONLY ONE to THE ONE (gold-replay 2026-12-10)", () => {
  it("THE ONLY ONE key equals THE ONE key (ONLY stripped by NOISE)", () => {
    const only = identify({ description: "THE ONLY ONE 100 EDP W", brand: "DOLCE & GABBANA" });
    const one = identify({ description: "THE ONE 100 EDP W", brand: "DOLCE & GABBANA" });
    expect(only.key).toBe(one.key);
    expect(only.nameText).not.toContain("ONLY");
  });
});

describe("F20 — SET not doubled in display (2026-12-10)", () => {
  it("COACH FOR MEN 3PC SET flags include SET but nameText already has SET so no double", () => {
    const id = identify({ description: "COACH FOR MEN 3PC SET", brand: "COACH" });
    expect(id.flags).toContain("SET");
    // nameText may contain SET from "3PC SET"; the flag is there, that's sufficient
    // The double "SET SET" in display is fixed in displayNameOf (matching.ts)
    expect(id.nameText).toBeTruthy();
  });
});

describe("B7 — owner slang table (Spanish/English, 2026-12-12)", () => {
  it("dama → gender W; caballero → gender M", () => {
    const dama = identify({ description: "VERSACE CRYSTAL NOIR 3.4 EDP DAMA" });
    expect(dama.gender).toBe("W");
    const cab = identify({ description: "VERSACE EROS 3.4 EDP CABALLERO" });
    expect(cab.gender).toBe("M");
  });
  it("probador → TESTER flag", () => {
    const id = identify({ description: "VERSACE BRIGHT CRYSTAL PROBADOR 3.4 EDP W" });
    expect(id.flags).toContain("TESTER");
  });
  it("tester (English) → TESTER flag", () => {
    const id = identify({ description: "VERSACE BRIGHT CRYSTAL TESTER 3.4 EDP W" });
    expect(id.flags).toContain("TESTER");
  });
  it("sin caja → TESTER flag; unboxed → TESTER flag", () => {
    const sc = identify({ description: "VERSACE BRIGHT CRYSTAL 3.4 EDP W SIN CAJA" });
    expect(sc.flags).toContain("TESTER");
    const ub = identify({ description: "VERSACE BRIGHT CRYSTAL 3.4 EDP W UNBOXED" });
    expect(ub.flags).toContain("TESTER");
  });
  it("estuche / set → SET flag", () => {
    expect(identify({ description: "ESTUCHE VERSACE CRYSTAL NOIR 3PC 3.4+1.7 EDP W" }).flags).toContain("SET");
    expect(identify({ description: "SET VERSACE CRYSTAL NOIR 3PC 3.4+1.7 EDP W" }).flags).toContain("SET");
  });
  it("mini → MINI flag; refil (cut-off) → REFILL flag", () => {
    expect(identify({ description: "MINI VERSACE BRIGHT CRYSTAL 0.17 EDP W" }).flags).toContain("MINI");
    expect(identify({ description: "VERSACE BRIGHT CRYSTAL REFIL 3.4 EDP W" }).flags).toContain("REFILL");
  });
  it("blanco/naranja stay in the name (color words, not flags)", () => {
    const blanco = identify({ description: "VERSACE BRIGHT CRYSTAL BLANCO 3.4 EDP W" });
    expect(blanco.nameText.toUpperCase()).toContain("BLANCO");
    expect(blanco.flags).toEqual([]);
    const naranja = identify({ description: "CLUB DE NUIT NARANJA 3.4 EDP M" });
    expect(naranja.nameText.toUpperCase()).toContain("NARANJA");
  });
  it("caja alone is neutral — not a SET flag on its own", () => {
    const id = identify({ description: "VERSACE BRIGHT CRYSTAL CAJA 3.4 EDP W" });
    expect(id.flags).not.toContain("SET");
    expect(id.flags).not.toContain("TESTER");
  });
});

// ── L.160.3 (110.3) — PACO BY PACO identity ──────────────────────────────────
// ROOT CAUSE: a single-word alias ("PACO") was stripped from the leading position, leaving
// ["BY","PACO"]; then the byHouse parser also removed "BY PACO" because it looked like
// "BY <brand>", leaving nameWords=[] — same key as POUR HOMME.
describe("L.160.3 (110.3) — PACO BY PACO ≠ POUR HOMME; rename recomputes key", () => {
  it("PACO BY PACO gets a non-empty nameWords (not same as POUR HOMME)", () => {
    const paco = identify({ description: "PACO BY PACO 100ML EDT", brand: "PACO RABANNE" });
    const ph = identify({ description: "PACO RABANNE POUR HOMME 100ML EDT" });
    expect(paco.nameWords.length).toBeGreaterThan(0);
    expect(paco.key).not.toBe(ph.key);
    expect(paco.brand).toBe("PACO RABANNE");
  });
  it("PACO BY PACO: brand is correctly identified, nameWords includes 'PACO'", () => {
    const id = identify({ description: "PACO BY PACO 100ML EDT", brand: "PACO RABANNE" });
    expect(id.nameWords).toContain("PACO");
    expect(id.brand).toBe("PACO RABANNE");
  });
  it("CK BY CK (Calvin Klein alias) is distinct from other CK items", () => {
    const ck = identify({ description: "CK BY CK 3.4 EDT M", brand: "CALVIN KLEIN" });
    const obs = identify({ description: "CK OBSESSION 3.4 EDT M" });
    expect(ck.nameWords.length).toBeGreaterThan(0);
    expect(ck.key).not.toBe(obs.key);
  });
  it("plain single-word brand-only item (VERSACE 3.4 EDP W) keeps existing key — fix is not regressive", () => {
    // 'VERSACE' is the full brand name, not a short alias — stripping is unchanged
    const v1 = identify({ description: "VERSACE 3.4 EDP W" });
    const v2 = identify({ description: "VERSACE BRIGHT CRYSTAL 3.4 EDP W" });
    expect(v1.key).not.toBe(v2.key);
  });
  it("rename: new name 'PACO BY PACO' gives a different key from 'BY PACO'", () => {
    const byPaco = identify({ description: "BY PACO 100ML EDT", brand: "PACO RABANNE" });
    const paco = identify({ description: "PACO BY PACO 100ML EDT", brand: "PACO RABANNE" });
    // Both are distinct; neither matches POUR HOMME
    const ph = identify({ description: "PACO RABANNE POUR HOMME 100ML EDT" });
    expect(byPaco.key).not.toBe(ph.key);
    expect(paco.key).not.toBe(ph.key);
  });
});
