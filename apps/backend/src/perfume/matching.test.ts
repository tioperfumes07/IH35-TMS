import { describe, expect, it } from "vitest";
import { addItem, displayNameOf, emptyIndex, isProductCode, matchLine, type MatchIndex } from "./matching.js";
import { identify, looseKey } from "./normalize.js";

/** Builds an index the way an import does: a new item per brand+UPC line from a buy vendor. */
function seed(lines: Array<{ upc: string; brand: string; description: string }>): MatchIndex {
  const ix = emptyIndex();
  lines.forEach((l, i) => {
    const m = matchLine(ix, "pca", { ...l, sku: `I${i}` }, { allowNewItem: true });
    expect(m.method).toBe("new_item");
    const id = `item-${i}`;
    addItem(ix, { id, brand: m.identity.brand, name: m.identity.nameText, sizeMl: m.identity.sizeMl, conc: m.identity.conc,
      gender: m.identity.gender, flags: m.identity.flags, identityKey: m.identity.key, looseKey: looseKey(m.identity), displayName: displayNameOf(m.identity) });
    ix.byUpc.set(m.upc, id);
  });
  return ix;
}

// Real lines from the 2026-11-10 Perfume Center of America list.
const PCA = [
  { upc: "8411061043868", brand: "Carolina Herrera", description: "212 (M) EDT SP 3.4oz(NEW PACK)(ONLY USA)(LI FREE)" },
  { upc: "8411061865439", brand: "Carolina Herrera", description: "212 SEXY(W)EDP SP 3.4oz(NEW PACK)(ONLY USA)" },
  { upc: "844061018099", brand: "Perry Ellis", description: "360 (M) EDT SP 3.4oz" },
];

describe("PERFUME-DESK matching", () => {
  it("same UPC from another vendor links by UPC", () => {
    const ix = seed(PCA);
    const m = matchLine(ix, "mtz", { upc: "8411061043868", brand: "CAROLINA HERRERA", description: "212 3.4 EDT M  (100033) - Spain" }, { allowNewItem: true });
    expect([m.method, m.itemId]).toEqual(["upc", "item-0"]);
  });

  it("a DIFFERENT UPC for the same bottle links by identity (MTZ 212 SEXY 8411061088173 vs PCA 8411061865439)", () => {
    const ix = seed(PCA);
    const m = matchLine(ix, "mtz", { upc: "8411061088173", brand: "CAROLINA HERRERA", description: "212 SEXY 3.4 EDP L  (100028) - Spain - 15pcs ByBox" }, { allowNewItem: true });
    expect([m.method, m.itemId]).toEqual(["key", "item-1"]);
  });

  it("brand-less list (La Esperanza) links when exactly one item has the same name, size, type and gender", () => {
    const ix = seed(PCA);
    const m = matchLine(ix, "esperanza", { description: "212 SEXY W 3.4oz EDP" }, { allowNewItem: false });
    // Owner 2026-11-14 18:23 CT: "212" tells CAROLINA HERRERA (NAME_BRAND_HINTS) — the line now keys exactly.
    expect([m.method, m.itemId]).toEqual(["key", "item-1"]);
    const brandInText = matchLine(ix, "esperanza", { description: "CH 212 SEXY 3.4 EDP MUJER" }, { allowNewItem: false });
    expect([brandInText.method, brandInText.itemId]).toEqual(["key", "item-1"]);
  });

  it("never auto-links a different fragrance — it goes to review with suggestions", () => {
    const ix = seed(PCA);
    const sexyMen = matchLine(ix, "esperanza", { description: "212 SEXY M 3.4oz EDT" }, { allowNewItem: false });
    expect(sexyMen.itemId).toBeNull();
    // Owner 2026-11-14 17:34 CT: suggestions only from the SAME brand; "212" reads as CAROLINA HERRERA (18:23 CT).
    expect(sexyMen.suggestions.length).toBeGreaterThan(0);
    expect(sexyMen.suggestions.every((g) => ix.items.get(g.item_id)?.brand === "CAROLINA HERRERA")).toBe(true);
    const chSexy = matchLine(ix, "esperanza", { brand: "CAROLINA HERRERA", description: "212 SEXY M 3.4oz EDT" }, { allowNewItem: false });
    expect(chSexy.itemId).toBeNull();
    expect(chSexy.suggestions.every((g) => ix.items.get(g.item_id)?.brand === "CAROLINA HERRERA")).toBe(true);
    const red = matchLine(ix, "mtz", { upc: "608940515617", brand: "PERRY ELLIS", description: "360 RED 3.4 EDT M  (100074) - USA" }, { allowNewItem: true });
    expect(red.method).toBe("new_item");                          // its own item, never "360"
  });

  it("brand-less line without a unique twin is NOT created as an item", () => {
    const ix = seed(PCA);
    const m = matchLine(ix, "esperanza", { description: "ANIMALE BLACK M 3.4oz" }, { allowNewItem: false });
    expect(m.itemId).toBeNull();
    expect(m.method).toBeNull();
  });

  it("identity of the same bottle written five ways is one key", () => {
    const k = (d: string, b?: string) => identify({ description: d, brand: b }).key;
    expect(k("212 SEXY 100ML EDP MUJER", "CH")).toBe(k("212 SEXY(W)EDP SP 3.4oz", "Carolina Herrera"));
  });
});

describe("PERFUME-DESK matching — real MTZ 11/10/2026 lines (LST-F12013)", () => {
  it("a brand-only bottle WITH its barcode becomes an item ('4711 3.4 EDC U')", () => {
    const m = matchLine(emptyIndex(), "mtz", { upc: "4011700748945", brand: "4711", description: "4711 3.4 EDC U  (130562) - Germany - 30pcs ByBox" }, { allowNewItem: true });
    expect(m.method).toBe("new_item");
    expect(m.identity.nameText).toBe("4711");
  });
  it("a brand-only line with NO barcode is never created by itself (DIOR HOMME COLOGNE rule stays)", () => {
    const m = matchLine(emptyIndex(), "mtz", { brand: "4711", description: "4711 3.4 EDC U", sku: "130562" }, { allowNewItem: true });
    expect(m.method).not.toBe("new_item");
  });
  it("a no-barcode tester with the vendor's own code becomes its own item, flagged TESTER", () => {
    const m = matchLine(emptyIndex(), "mtz", { brand: "ARABIYAT", sku: "139920", description: "ARABIYAT SUGAR COOKIE DOUGH 3.4 EDP L TST  (139920) - United Arab Emir" }, { allowNewItem: true });
    expect(m.method).toBe("new_item");
    expect(m.identity.flags).toContain("TESTER");
  });
});


// Real lines from La Esperanza "LISTA N 5" (competitor, no UPCs) — audit 2026-11-12.
describe("PERFUME-DESK name match for lines without a barcode (5b)", () => {
  const SUP = [
    { upc: "3614273316309", brand: "Tous", description: "TOUS BABY (W) EDC SP 3.4oz" },
    { upc: "3349668508587", brand: "Paco Rabanne", description: "1 MILLION (M) EDT SP 3.4oz" },
    { upc: "3349668508588", brand: "Paco Rabanne", description: "1 MILLION (M) EDP SP 3.4oz" },
    { upc: "7640111493648", brand: "Animale", description: "ANIMALE (M) EDT SP 3.4oz" },
  ];
  it("a line that omits gender links to the ONE item with that name, size and type", () => {
    const m = matchLine(seed(SUP), "esp", { description: "TOUS BABY 3.4oz EDC" }, { allowNewItem: false });
    expect([m.method, m.itemId]).toEqual(["name", "item-0"]);
  });
  it("glued size+type (3.4ozEDT) is read as size and type", () => {
    const id = identify({ description: "PACO R ONE MILLION M 3.4ozEDT" });
    expect([id.brand, id.nameWords.join(" "), id.sizeMl, id.conc, id.gender]).toEqual(["PACO RABANNE", "1 MILLION", 100, "EDT", "M"]);
    expect(identify({ description: "ARMAF ODYSSEY FEMME BLACK2.7oz" }).sizeMl).toBe(80);
    expect(identify({ description: "CK ETERNITY W 3PCSET" }).flags).toContain("SET");
  });
  it("two real products fit (EDT and EDP on file, line prints no type) → review, never a pick", () => {
    const m = matchLine(seed(SUP), "esp", { description: "PACO R ONE MILLION M 3.4oz" }, { allowNewItem: false });
    expect(m.itemId).toBeNull();
  });
  it("a printed type that disagrees never links", () => {
    const m = matchLine(seed(SUP), "esp", { description: "TOUS BABY 3.4oz EDP" }, { allowNewItem: false });
    expect(m.itemId).toBeNull();
  });
  it("a brand-only line links to that brand's no-name item only", () => {
    const m = matchLine(seed(SUP), "esp", { description: "ANIMALE M 3.4oz EDT" }, { allowNewItem: false });
    expect([m.method, m.itemId]).toEqual(["name", "item-3"]);
  });
  it("a line WITH a barcode never uses the name tier", () => {
    const m = matchLine(seed(SUP), "esp", { upc: "1234567890128", description: "TOUS BABY 3.4oz EDC" }, { allowNewItem: false }); // 1234567890128: valid EAN-13 (check=8)
    expect(m.method).not.toBe("name");
  });
});

describe("PERFUME-DESK suggestions never cross product kinds (owner 2026-11-12)", () => {
  it("a single bottle is never offered a SET, a tester or a mini", () => {
    const ix = seed([
      { upc: "3614273000001", brand: "Giorgio Armani", description: "ARMANI CODE (M) EDT SP 4.2oz + 0.5 PARFUM SP SET" },
      { upc: "3614273000002", brand: "Giorgio Armani", description: "ARMANI CODE (M) EDT SP 4.2oz TESTER" },
    ]);
    const m = matchLine(ix, "esp", { description: "ARMANI CODE M 4.2 EDP" }, { allowNewItem: false });
    expect(m.itemId).toBeNull();
    expect(m.suggestions.map((s) => s.display_name).filter((n) => /SET|TESTER/.test(n))).toEqual([]);
  });
});

describe("PERFUME-DESK suggestions across a brand the item master spells another way (owner 2026-11-12: 'perfumes completely done')", () => {
  /** Real dirty items on file (read live 11-12): Pink Sugar under AQUOLINA, Narciso as "NARCISO R", brand repeated in the name. */
  function dirty(): MatchIndex {
    const ix = emptyIndex();
    const add = (id: string, brand: string, name: string, sizeMl: number, conc: string, gender: string) =>
      addItem(ix, { id, brand, name, sizeMl, conc, gender, flags: [], identityKey: `${id}-k`, looseKey: `${id}-l`, displayName: `${brand} · ${name} · ${sizeMl} ml · ${conc}` });
    add("aq-pink", "AQUOLINA", "PINK SUGAR AQUOLINA", 100, "EDT", "W");
    add("nr-vet", "NARCISO R", "NR VETIVER MUSC HIM", 100, "EDT", "");
    add("pe-18", "PERRY ELLIS", "PERRY ELLIS18", 100, "EDT", "M");
    add("prada-x", "PRADA", "LUNA ROSSA", 100, "EDT", "M");
    return ix;
  }
  const esp = (description: string) => matchLine(dirty(), "esp", { description }, { allowNewItem: false });

  it("owner 2026-11-14 17:34: never a different brand — PINK SUGAR is not offered the AQUOLINA item, NARCISO RDZ not NARCISO R", () => {
    const m = esp("PINK SUGAR W 3.4oz EDT");
    expect(m.itemId).toBeNull();
    expect(m.suggestions.map((g) => g.item_id)).not.toContain("aq-pink");
    expect(esp("NARCISO RDZ VETIVER MUSC M EDT 3.4oz").suggestions.map((g) => g.item_id)).not.toContain("nr-vet");
  });
  it("an item name that repeats its brand still pairs on the fragrance words (PERRY ELLIS 18)", () => {
    expect(esp("PERRY ELLIS 18 M 3.4oz EDT").suggestions[0]?.item_id).toBe("pe-18");
  });
  it("a different-brand bottle sharing no fragrance word is never offered", () => {
    expect(esp("PRADA L'HOMME 3.4oZ EDT").suggestions.map((s) => s.item_id)).not.toContain("aq-pink");
    expect(esp("PINK SUGAR W 3.4oz EDT").suggestions.map((s) => s.item_id)).not.toContain("prada-x");
  });
});

describe("PERFUME-DESK HER / HIM name the gender (owner 2026-11-12: 'BURBERRY BRIT HER … recommending for him')", () => {
  function brit(): MatchIndex {
    const ix = emptyIndex();
    const add = (id: string, name: string, gender: string, conc: string) =>
      addItem(ix, { id, brand: "BURBERRY", name, sizeMl: 100, conc, gender, flags: [], identityKey: `${id}-k`, looseKey: `${id}-l`, displayName: `BURBERRY · ${name} · 100 ml · ${conc} · ${gender}` });
    add("brit-him", "BRIT", "M", "EDT");
    add("brit-her", "BRIT", "W", "EDP");
    add("brit-nogender-him", "BRIT FOR HIM", "", "EDT");
    return ix;
  }
  it("a HER line reads as Women and is never offered the men's bottle", () => {
    const id = identify({ description: "BURBERRY BRIT HER EDP 3.4oz" });
    expect(id.gender).toBe("W");
    expect(id.nameText).toContain("HER");
    const m = matchLine(brit(), "esp", { description: "BURBERRY BRIT HER EDP 3.4oz" }, { allowNewItem: false });
    const offered = [m.itemId, ...m.suggestions.map((s) => s.item_id)];
    expect(offered).not.toContain("brit-him");
    expect(offered).not.toContain("brit-nogender-him");
  });
  it("HIM / HIS read as Men; HERS as Women; an explicit gender word still wins", () => {
    expect(identify({ description: "GUCCI GUILTY POUR HIM EDT 3oz" }).gender).toBe("M");
    expect(identify({ description: "ARMANI CODE HIS 4.2 EDT" }).gender).toBe("M");
    expect(identify({ description: "DKNY HERS EDP 3.4" }).gender).toBe("W");
    expect(identify({ description: "BURBERRY HER EDP 3.4 M" }).gender).toBe("M");
  });
});

describe("L.122 one product, one item (owner 12-11 20:37 CT: items should not exist twice)", () => {
  // Measured live 12-11 01:40Z: 332 items carried their barcode in the NAME, 275 of them a barcode already on another item.
  const ix = seed([{ upc: "8411061023655", brand: "CAROLINA HERRERA", description: "212 HEROES FOREVER YOUNG 5.1 OZ EDT SPR M" }]);
  it("a barcode printed in the description is the UPC — the line finds the item that owns it, no second item", () => {
    const m = matchLine(ix, "lux", { brand: "- CAROLINA HERRERA", description: "CAROLINA HERRERA 212 HEROES FOREVER YOUNG 8411061023655 150ML EDT M" }, { allowNewItem: true });
    expect(m.upc).toBe("8411061023655");
    expect(m.method).toBe("upc");
    expect(m.itemId).toBe("item-0");
  });
  it("the digits never stay in the name, and a dash before the house is not a new house", () => {
    const id = identify({ brand: "- DIESEL", description: "DIESEL DIESEL BRAVE 3605521034014 125ML EDT M" });
    expect(id.brand).toBe("DIESEL");
    expect(id.nameText).toBe("BRAVE");
    expect(id.nameWords.join(" ")).toBe("BRAVE");
  });
  it("the house written twice before the name is dropped; a product named after its house keeps its name", () => {
    expect(identify({ brand: "CAROLINA HERRERA", description: "CAROLINA HERRERA CAROLINA HERRERA BAD BOY ELIXIR 150ML EDP M" }).nameText).toBe("BAD BOY ELIXIR");
    expect(identify({ brand: "SALVATORE FERRAGAMO", description: "SALVATORE FERRAGAMO 3.4 EDT M" }).nameText).toBe("SALVATORE FERRAGAMO");
  });
  it("a number that is not a valid barcode stays where it is (vendor item numbers, sizes)", () => {
    const m = matchLine(emptyIndex(), "pp", { brand: "DIESEL", description: "DIESEL BRAVE 125ML EDT M 123456789013" }, { allowNewItem: false });
    expect(m.upc).toBe("");
  });
});

describe("L.169 a vendor SKU with no digit is a section code, not a product", () => {
  it("HAZ 'WT' linked once to a Chloe tester does not pull Miss Dior Originale onto it", () => {
    const ix = seed(PCA);
    ix.vendorSku.set("haz|WT", "item-0");
    const m = matchLine(ix, "haz", { upc: "3348900142558", sku: "WT", brand: "", description: "DIOR MISS DIOR ORIGINALE 3.4OZ EDT WOMEN TESTER" }, { allowNewItem: true });
    expect(m.method).not.toBe("sku");
    expect(m.itemId).not.toBe("item-0");
  });
  it("a real product code (with digits) still links", () => {
    const ix = seed(PCA);
    ix.vendorSku.set("haz|I0087705", "item-2");
    const m = matchLine(ix, "haz", { upc: "", sku: "I0087705", brand: "Perry Ellis", description: "360 (M) EDT SP 3.4oz" }, { allowNewItem: true });
    expect(m.itemId).toBe("item-2");
  });
  it("isProductCode", () => {
    expect([isProductCode("W"), isProductCode("WT"), isProductCode("VIALS"), isProductCode(""), isProductCode(null), isProductCode("I0087705"), isProductCode("101089")])
      .toEqual([false, false, false, false, false, true, true]);
  });
});

// L.158 (measured 12-15): HK prints 085805555313 on ELIZABETH ARDEN BLUE GRASS EDP 100 ml; MOD / United write "EDT".
describe("HK barcode beats a vendor's type word", () => {
  const ix0 = () => seed([{ upc: "085805555313", brand: "Elizabeth Arden", description: "BLUE GRASS (W) EDP SP 3.4oz" }]);
  const line = { upc: "085805555313", brand: "ELIZABETH ARDEN", description: "EA BLUE GRASS 3.4 EDT SP L" };
  it("a barcode HK does not print: EDT vs EDP goes to Review", () => {
    expect(matchLine(ix0(), "mod", line, { allowNewItem: true }).status).toBe("review");
  });
  it("a barcode HK prints on that item: links by UPC", () => {
    const ix = ix0(); ix.hkUpcs = new Set(ix.byUpc.keys());
    const m = matchLine(ix, "mod", line, { allowNewItem: true });
    expect([m.method, m.itemId]).toEqual(["upc", "item-0"]);
  });
  it("a tester line still never rides the HK barcode", () => {
    const ix = ix0(); ix.hkUpcs = new Set(ix.byUpc.keys());
    expect(matchLine(ix, "mod", { ...line, description: "EA BLUE GRASS 3.4 EDP SP L TESTER" }, { allowNewItem: true }).status).toBe("review");
  });
});

describe("UPC check digit (L.158)", () => {
  it("accepts real barcodes with or without their leading zero", async () => {
    const { upcCheckDigitOk } = await import("./normalize.js");
    for (const u of ["3423478509368", "085805555313", "85805555313", "20714080310", "8411061043868", "6085010090030"]) expect([u, upcCheckDigitOk(u)]).toEqual([u, true]);
  });
  it("refuses the typo barcodes the Lead removed on 12-13", async () => {
    const { upcCheckDigitOk } = await import("./normalize.js");
    for (const u of ["3614223113447", "3614206000059", "761160127785"]) expect([u, upcCheckDigitOk(u)]).toEqual([u, false]);
  });
});

// L.158 (measured 12-15 15:30Z, new MTZ list): a vial's rounded size and a parent-company brand sent HK-barcode lines to Review.
describe("HK barcode beats a vendor's vial rounding and parent brand", () => {
  const vial = () => seed([{ upc: "8011003809820", brand: "Versace", description: "VERSACE YELLOW DIAMOND (W) EDT VIAL 1.2ml" }]);
  const vline = { upc: "8011003809820", brand: "VERSACE", description: "VIAL VERSACE YELLOW DIAMOND 1ML EDT L" };
  it("without the HK barcode a 1 ml vs 1.2 ml vial goes to Review", () => {
    expect(matchLine(vial(), "mtz", vline, { allowNewItem: true }).status).toBe("review");
  });
  it("on the HK barcode the vial links by UPC", () => {
    const ix = vial(); ix.hkUpcs = new Set(ix.byUpc.keys());
    expect(matchLine(ix, "mtz", vline, { allowNewItem: true }).method).toBe("upc");
  });
  it("on the HK barcode a 100 ml line never rides a 30 ml item", () => {
    const ix = seed([{ upc: "8011003809820", brand: "Versace", description: "VERSACE YELLOW DIAMOND (W) EDT SP 1.0oz" }]); ix.hkUpcs = new Set(ix.byUpc.keys());
    expect(matchLine(ix, "mtz", { ...vline, description: "VERSACE YELLOW DIAMOND 3.4 EDT L" }, { allowNewItem: true }).status).toBe("review");
  });
});
