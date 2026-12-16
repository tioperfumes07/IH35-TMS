import { describe, expect, it } from "vitest";
import { addItem, emptyIndex, suggest } from "./matching.js";
import { identify } from "./normalize.js";
import { guessHouses, nameTokens, offerKind, sameHouse, shortFormOf, sizeOfferable, omniGender, wordScore } from "./suggest-words.js";

describe("suggest-words — reading short, misspelled and Spanish vendor words (gold replay 12-09: 362 → 74 not offered)", () => {
  it("short forms: cut-off, one slip, letters in order", () => {
    expect(shortFormOf("MELANC", "MELANCHOLIA")).toBe(true);
    expect(shortFormOf("HIL", "HILTON")).toBe(true);
    expect(shortFormOf("GDE", "GRANDE")).toBe(true);
    expect(shortFormOf("RDZ", "RODRIGUEZ")).toBe(true);
    expect(shortFormOf("BAHARARA", "BHARARA")).toBe(true);
    expect(shortFormOf("LATAFFA", "LATTAFA")).toBe(true);
    expect(shortFormOf("TOY", "TOMMY")).toBe(false);
    expect(shortFormOf("18", "180")).toBe(false);
  });
  it("initials cover several words and only identical words reach 100 %", () => {
    expect(wordScore(["UOMO", "BIR", "PURPLE"], ["UOMO", "BORN", "IN", "ROMA", "PURPLE", "MELANCHOLIA"])).toBeGreaterThan(0.6);
    expect(wordScore(["EXTR"], ["EXTREME"])).toBeLessThan(0.95);
    expect(wordScore(["EROS"], ["EROS"])).toBe(1);
  });
  it("one house written two ways", () => {
    expect(sameHouse("LATTAFA", "LATTAFA PRIDE")).toBe(true);
    expect(sameHouse("ALHAMBRA", "MAISON ALHAMBRA")).toBe(true);
    expect(sameHouse("MOSHINO", "MOSCHINO")).toBe(true);
    expect(sameHouse("PACO RABANE", "PACO RABANNE")).toBe(true);
    expect(sameHouse("JENNIFER LOP", "JENNIFER LOPEZ")).toBe(true);
    expect(sameHouse("DIOR", "DKNY")).toBe(false);
  });
  it("guesses the house of a brand-less Omni line (once filed as Sonia)", () => {
    const houses = ["DOLCE & GABBANA", "MONTBLANC", "BHARARA", "PARIS HILTON", "ARIANA GRANDE", "MOSCHINO", "GUCCI"];
    const g = (t: string) => guessHouses(t, houses).map((x) => x.house);
    expect(g("D.G LIGHT D.")).toContain("DOLCE & GABBANA");
    expect(g("MT BLANC EXPLORER 4.5ML")).toContain("MONTBLANC");
    expect(g("BAHARARA KING 100ML")).toContain("BHARARA");
    expect(g("PARIS HIL DAZZLE")).toContain("PARIS HILTON");
    expect(g("ARIANA GDE CLOUD")).toContain("ARIANA GRANDE");
    expect(g("RED JEANS D.")).toEqual([]);
  });
  it("Spanish names, Omni gender marks (once filed as Sonia), set words", () => {
    expect(nameTokens("MB LEYENDA H.")).toEqual(["MB", "LEGEND"]);
    expect(nameTokens("PRIMCESS BLANCANIEVES 3.4oz EDT")).toEqual(["PRIMCESS", "SNOW", "WHITE"]);
    expect(nameTokens("CK ONE 6.7oz EDT 2PC SET")).toEqual(["CK", "1"]); // ONE = 1 on both sides ("ONE MILLION" = 1 MILLION)
    expect(omniGender("BURBERRY BRIT D")).toBe("W");
    expect(omniGender("CK ETERNITY H")).toBe("M");
  });
  it("a set is a set whatever it holds; a tester never a boxed bottle", () => {
    expect(offerKind(["BODY", "SET"])).toBe(offerKind(["SET"]));
    expect(offerKind(["MINI", "SET"])).toBe(offerKind(["SET"]));
    expect(offerKind(["TESTER"])).not.toBe(offerKind([]));
    expect(offerKind(["REFILL"])).not.toBe(offerKind([]));
  });
  it("the same bottle at 100 / 105 / 110 / 120 ml; never 60 or 50 for 100; 75 is never 90", () => {
    expect(sizeOfferable(75, 90, false)).toBe(false);
    expect(sizeOfferable(90, 100, false)).toBe(false);
    expect(sizeOfferable(110, 105, false)).toBe(true);
    expect(sizeOfferable(100, 120, false)).toBe(true);
    expect(sizeOfferable(100, 60, false)).toBe(false);
    expect(sizeOfferable(100, 50, false)).toBe(false);
    expect(sizeOfferable(3.4, 100, true)).toBe(true);
  });
});

describe("suggest() — the owner's item is offered (exact gold-replay lines)", () => {
  const ix = emptyIndex();
  const add = (id: string, brand: string, name: string, sizeMl: number | null, conc: string, gender: string, flags: string[] = []) =>
    addItem(ix, { id, brand, name, sizeMl, conc, gender, flags, identityKey: `${brand}|${name}|${sizeMl}|${conc}|${gender}|${flags.join("+")}`, looseKey: `${name}|${sizeMl}`, displayName: `${brand} · ${name}` });
  add("vuomo", "VALENTINO", "UOMO BORN IN ROMA PURPLE MELANCHOLIA", 100, "EDT", "M");
  add("lpride", "LATTAFA", "LATTAFA PRIDE WAJOOD", 100, "EDP", "");
  add("mbleg", "MONTBLANC", "LEGEND", 100, "EDT", "M");
  add("bur", "BURBERRY", "BURBERRYS", 100, "EDP", "W");
  add("tub", "GRANDEUR", "TUBBEES PINK SUGAR", 50, "EDP", "U");
  add("pe360", "PERRY ELLIS", "360 CORAL 4PC SET", null, "", "W", ["SET"]);
  add("cnimale", "ARMAF", "CLUB NUIT MALEKA", 105, "EDP", "W");
  add("redj", "VERSACE", "RED JEANS", 75, "EDT", "W");
  add("bxs", "PACO RABANNE", "BLACK XS", 100, "EDT", "M", ["TESTER"]);
  const offered = (text: string) => suggest(ix, identify({ description: text, brandAliases: ix.brandAliases })).map((s) => s.item_id);
  it.each([
    ["VALENTINO UOMO BIR PURPLE 3.4oz EDT M", "vuomo"],
    ["LATTAFA PRIDE WAJOOD 3.4oz", "lpride"],
    ["MB LEYENDA H.", "mbleg"],
    ["BURBERRY D.", "bur"],
    ["360 CORAL W 4PC SET (3.4oz+4.0 BMIST+3.0 SHOWER GEL+MINI)", "pe360"],
    ["ARMAF CLUB DE NUIT MALEKA 3.6oz", "cnimale"],
  ])("%s → offered %s", (text, want) => { expect(offered(text)).toContain(want); });
  it("never offers a tester for a boxed bottle, nor a 60 ml for a 100 ml", () => {
    expect(offered("PACO BLACK XS M 3.4oz EDT")).not.toContain("bxs");
    expect(offered("BURBERRY W 2.0oz EDP")).not.toContain("bur");
  });
  it("owner 2026-11-14: never another house — a line that prints no house, or another house, is not offered its bottle", () => {
    expect(offered("RED JEANS D.")).not.toContain("redj");
    expect(offered("TUBBEES PINK SUGAR")).not.toContain("tub");
  });
  it("95 % (bulk confirm) needs the same printed size, type and kind", () => {
    add("aw", "BOND", "ANDY WARHOL UNION SQRE", 100, "", "W");
    for (const x of suggest(ix, identify({ description: "ANDY WARHOL UNION SQRE EDP50(W)", brandAliases: ix.brandAliases }))) expect(x.score).toBeLessThan(0.95);
  });
  it("a house read from a misspelled word never reaches the 95 % bulk-confirm line", () => {
    add("bh-king", "BHARARA", "KING", 100, "EDP", "M");
    const s = suggest(ix, identify({ description: "BAHARARA KING 100ML", brandAliases: ix.brandAliases }));
    expect(s.map((x) => x.item_id)).toContain("bh-king");
    for (const x of s) expect(x.score).toBeLessThan(0.95);
  });
});

describe("matchLine — a barcode kind clash is never inside the 95 % bulk confirm (owner M5)", () => {
  it("regular line on a tester's barcode: offered below 95 %", async () => {
    const { matchLine } = await import("./matching.js");
    const ix = emptyIndex();
    addItem(ix, { id: "hero-t", brand: "BURBERRY", name: "HERO", sizeMl: 100, conc: "EDP", gender: "M", flags: ["TESTER"], identityKey: "h-k", looseKey: "h-l", displayName: "BURBERRY · HERO · 100 ml · EDP · TESTER" });
    ix.byUpc.set("3614229823797", "hero-t");
    const m = matchLine(ix, "v", { upc: "3614229823797", description: "BURBERRY HERO EDP 100ml TESTER", brand: "BURBERRY" }, { allowNewItem: false });
    const r = matchLine(ix, "v", { upc: "3614229823797", description: "BURBERRY HERO REFILL EDP 100ml", brand: "BURBERRY" }, { allowNewItem: false });
    expect(m.itemId).toBe("hero-t");
    expect(r.itemId).toBeNull();
    for (const s of r.suggestions) expect(s.score).toBeLessThan(0.95);
  });
});

describe("bulk confirm refuses a barcode kind clash (owner M5)", () => {
  it("recognises the kind-clash suggestion text matchLine writes", async () => {
    const { isKindClashSuggestion } = await import("./desk.service.js");
    expect(isKindClashSuggestion("same UPC 3614229823797 — line is plain bottle, item is TESTER; check")).toBe(true);
    expect(isKindClashSuggestion("type EDT vs EDP")).toBe(false);
    expect(isKindClashSuggestion(undefined)).toBe(false);
  });
});

describe("L.82 — the ambiguity guard never doubts an exact name; unboxed = tester (owner M5)", () => {
  it("'212 M 3.4oz EDT' links CAROLINA HERRERA · 212 even when 212 VIP / 212 HEROES exist", async () => {
    const { matchLine, productKind } = await import("./matching.js");
    const ix = emptyIndex();
    const add = (id: string, name: string) => addItem(ix, { id, brand: "CAROLINA HERRERA", name, sizeMl: 100, conc: "EDT", gender: "M", flags: [], identityKey: `CAROLINA HERRERA|${name}|100|EDT|M|`, looseKey: `${name}|100`, displayName: `CAROLINA HERRERA · ${name}` });
    add("212", "212"); add("212vip", "212 VIP"); add("212h", "212 HEROES");
    const m = matchLine(ix, "esp", { description: "212 M 3.4oz EDT", brand: "CAROLINA HERRERA" }, { allowNewItem: false });
    expect(m.itemId).toBe("212");
    expect(productKind(["UNBOXED"])).toBe(productKind(["TESTER"]));
    expect(productKind(["UNBOXED", "MINI"])).toBe(productKind(["TESTER", "MINI"]));
  });
});

describe("L.85 — the last gold wrong links (exact vendor lines)", () => {
  const mk = () => {
    const ix = emptyIndex();
    const add = (id: string, brand: string, name: string, sizeMl: number, conc: string, gender: string, flags: string[] = [], prices: number[] = []) =>
      addItem(ix, { id, brand, name, sizeMl, conc, gender, flags, identityKey: `${brand}|${name}|${sizeMl}|${conc}|${gender}|${flags.join("+")}`, looseKey: `${name}|${sizeMl}`, displayName: `${brand} · ${name}`, recentPriceCents: prices });
    add("bur-w", "BURBERRY", "BURBERRYS", 100, "EDP", "W"); add("bur-her", "BURBERRY", "HER", 100, "EDP", "W"); add("bur-m", "BURBERRY", "BURBERRYS", 100, "EDT", "M");
    add("pe-sky", "PERRY ELLIS", "PERRY ELLIS SKY", 100, "EDT", "M"); add("sky", "", "SKY", 100, "EDP", "W");
    add("om-edp", "ARMAF", "ODYSSEY MEGA", 200, "EDP", "M", [], [2550, 2600, 2500]); add("om-mist", "ARMAF", "ODYSSEY MEGA BODY", 200, "MIST", "M", ["BODY"], [215, 225, 240]);
    return ix;
  };
  it("owner M9: a brand-only line is the house's signature bottle, never a named product", async () => {
    const { matchLine } = await import("./matching.js");
    const ix = mk();
    expect(matchLine(ix, "esp", { description: "BURBERRY W 3.4oz EDP" }, { allowNewItem: false }).itemId).toBe("bur-w");
    expect(matchLine(ix, "esp", { description: "BURBERRY FOR MEN 3.4oz EDT" }, { allowNewItem: false }).itemId).toBe("bur-m");
  });
  it("a line that prints its house never takes an item of no house", async () => {
    const { matchLine } = await import("./matching.js");
    expect(matchLine(mk(), "esp", { description: "PERRY ELLIS SKY 3.4oz" }, { allowNewItem: false }).itemId).not.toBe("sky");
  });
  it("'( M )' with spaces is Men", () => {
    expect(identify({ description: "GUESS MARCIANO ( M ) 3PC SET (3.4oz/SHOWER GEL/BODY SPRAY)" }).gender).toBe("M");
  });
  it("a line silent on its type: the price decides between the fragrance and the body mist, or Review", async () => {
    const { matchLine } = await import("./matching.js");
    const ix = mk();
    expect(matchLine(ix, "esp", { description: "ARMAF ODYSSEY MEGA 6.7oz", price_cents: 2600 }, { allowNewItem: false }).itemId).toBe("om-edp");
    expect(matchLine(ix, "esp", { description: "ARMAF ODYSSEY MEGA 6.7oz", price_cents: 230 }, { allowNewItem: false }).itemId).toBe("om-mist");
    expect(matchLine(ix, "esp", { description: "ARMAF ODYSSEY MEGA 6.7oz", price_cents: 1200 }, { allowNewItem: false }).itemId).toBeNull();
    expect(matchLine(ix, "esp", { description: "ARMAF ODYSSEY MEGA 6.7oz" }, { allowNewItem: false }).itemId).toBeNull();
  });
});

describe("L.90 — offers the owner's approved lines never got (gold replay 12-10: 87 → 69 not offered)", () => {
  const mk = (rows: Array<[string, string, string, number | null, string, string, string[]]>) => {
    const ix = emptyIndex({});
    for (const [id, brand, name, size, conc, gender, flags] of rows) {
      const r = identify({ description: [name, size ? `${size}ML` : "", conc, flags.join(" ")].join(" "), brand, gender: gender === "W" ? "Women" : gender === "M" ? "Men" : gender === "U" ? "Unisex" : null });
      addItem(ix, { id, brand, name, sizeMl: size, conc, gender, flags, identityKey: `${brand}|${name}|${size}|${conc}|${gender}|${flags.join("+")}`, looseKey: "", displayName: `${brand} · ${name}` });
      void r;
    }
    return ix;
  };
  it("a product line filed under its maker is offered (TUBBEES … = GRANDEUR · TUBBEES …)", () => {
    const rows: Array<[string, string, string, number | null, string, string, string[]]> = [];
    for (const [i, n] of ["DREAMY TREATS", "SWEET CARAMEL", "CANDY POP", "PINK SUGAR", "BERRY BLAST", "COTTON CANDY"].entries()) rows.push([`g${i}`, "GRANDEUR", `TUBBEES ${n}`, 50, "EDP", "U", []]);
    rows.push(["t1", "TUBBEES", "COOKIES CREAM", null, "", "", ["BODY"]]);
    const ix = mk(rows);
    const s = suggest(ix, identify({ description: "TUBBEES DREAMY TREAT", brand: "TUBBEES" }));
    expect(s[0]?.item_id).toBe("g0");
  });
  it("a maker with fewer than 5 such names is not a maker — a JIMMY CHOO line never gets a JUICY COUTURE bottle", () => {
    const rows: Array<[string, string, string, number | null, string, string, string[]]> = [];
    for (let i = 0; i < 4; i++) rows.push([`j${i}`, "JUICY COUTURE", `JIMMY CHOO 3PC X${i}`, null, "", "W", ["SET"]]);
    rows.push(["c1", "JIMMY CHOO", "JC EVENING BAG GOLD BLACK GWP", null, "", "W", ["VARIOUS"]]);
    const ix = mk(rows);
    const s = suggest(ix, identify({ description: "JC EVENING BAG -GOLD & BLACK- GWP (W)", brand: "JIMMY CHOO" }));
    expect(s.every((x) => !x.display_name.startsWith("JUICY COUTURE"))).toBe(true);
  });
  it("Omni's leading BODY (once filed as Sonia) is the kind: BODY ARI offers the body mist, not the perfume", () => {
    const ix = mk([["p", "ARIANA GRANDE", "ARI", 100, "EDP", "W", []], ["m", "ARIANA GRANDE", "ARI", 236, "MIST", "W", ["BODY"]]]);
    const s = suggest(ix, identify({ description: "BODY ARIANA GDE ARI", brand: null }));
    expect(s.map((x) => x.item_id)).toContain("m");
    expect(s.map((x) => x.item_id)).not.toContain("p");
  });
  it("3PZ / 4PCS written together are set words", () => {
    expect(nameTokens("ONE MILLION 3PZ")).toEqual(["1", "MILLION"]);
  });
});

describe("L.92 — a gift set is told apart by its piece count and pieces", () => {
  it("the 3PC set with a shower gel ranks above the 2PC set of the same fragrance", () => {
    const ix = emptyIndex({});
    const add = (id: string, name: string, contents: string) =>
      addItem(ix, { id, brand: "PERRY ELLIS", name, sizeMl: 100, conc: "EDT", gender: "M", flags: ["SET"], identityKey: `PERRY ELLIS|${name}|100|EDT|M|SET|${contents}`, looseKey: "", displayName: `PERRY ELLIS · ${name}` });
    add("two", "360 RED 2PC SET", "34BL");
    add("three", "360 RED 3PC SET", "30SG+75ML");
    const s = suggest(ix, identify({ description: "360 RED M 3PC SET (3.3+3.0SG+7.5ML)", brand: "PERRY ELLIS" }));
    expect(s[0]?.item_id).toBe("three");
  });
});
