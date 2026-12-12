/**
 * L.107.1 guard — UPC contradiction check in matchLine.
 * A UPC link is REFUSED (review) when the line contradicts the linked item on:
 *   (1) size >12% (not a set line)
 *   (2) tester mismatch
 *   (3) EDT vs EDP concentration
 *   (4) brand neither side names
 * A 3PC set with mixed sizes MUST NOT be refused.
 */
import { describe, expect, it } from "vitest";
import { addItem, displayNameOf, emptyIndex, matchLine, type MatchIndex } from "./matching.js";
import { identify, looseKey } from "./normalize.js";

// 9-digit UPCs bypass GS1 check-digit validation (only 8/12/13/14-digit lengths are GS1-validated).
const UPC = { DG_LB: "123456781", MJ_DSI: "123456782", HR_150: "123456783", HB_INF: "123456784", CK_SET: "123456785", CK_OK: "123456786" };

/** Add an item to the index; uses the normalized UPC from matchLine so lookups match. */
function seedItem(ix: MatchIndex, upc: string, brand: string, description: string, id: string) {
  const m = matchLine(ix, "pca", { upc, brand, description }, { allowNewItem: true });
  addItem(ix, {
    id, brand: m.identity.brand, name: m.identity.nameText, sizeMl: m.identity.sizeMl,
    conc: m.identity.conc, gender: m.identity.gender, flags: m.identity.flags,
    identityKey: m.identity.key, looseKey: looseKey(m.identity), displayName: displayNameOf(m.identity),
  });
  if (m.upc) ix.byUpc.set(m.upc, id);
  return id;
}

// ── Case 1 (spec example): HAZ "DIOR MISS DIOR" UPC → D&G LIGHT BLUE ───────────────────────────
describe("L.107.1 — brand contradiction", () => {
  it("DIOR line UPC linked to D&G item goes to Review (brand mismatch)", () => {
    const ix = emptyIndex();
    seedItem(ix, UPC.DG_LB, "DOLCE & GABBANA", "LIGHT BLUE 3.4 EDT WOMAN", "dg-lb");
    const m = matchLine(ix, "haz", { upc: UPC.DG_LB, brand: "DIOR", description: "MISS DIOR ORIGINALE 3.4 EDT" }, { allowNewItem: false });
    expect(m.status).toBe("review");
    expect(m.itemId).toBeNull();
    expect(m.suggestions[0]?.item_id).toBe("dg-lb");
    expect(m.suggestions[0]?.why).toContain("upc_contradicts");
  });
});

// ── Case 2 (spec example): POTW "DAISY EAU SO FRESH 4.2 EDT" UPC → DAISY SO INTENSE 100 EDP ──
describe("L.107.1 — conc contradiction (EDT vs EDP)", () => {
  it("EDT line UPC linked to EDP item goes to Review (conc mismatch)", () => {
    const ix = emptyIndex();
    seedItem(ix, UPC.MJ_DSI, "MARC JACOBS", "DAISY SO INTENSE 100ML EDP WOMAN", "mj-dsi");
    const m = matchLine(ix, "potw", { upc: UPC.MJ_DSI, brand: "MARC JACOBS", description: "DAISY EAU SO FRESH 4.2 EDT" }, { allowNewItem: false });
    expect(m.status).toBe("review");
    expect(m.itemId).toBeNull();
    expect(m.suggestions[0]?.why).toContain("upc_contradicts");
  });
});

// ── Case 3 (spec example): MOD "HABIT ROUGE 3.4 EDT" UPC → HABIT ROUGE 150 ml ────────────────
describe("L.107.1 — size contradiction (>12%)", () => {
  it("3.4oz line (100ml) UPC linked to 150ml item goes to Review (size >12%)", () => {
    const ix = emptyIndex();
    seedItem(ix, UPC.HR_150, "GUERLAIN", "HABIT ROUGE 150ML EDT MAN", "hr-150");
    const m = matchLine(ix, "mod", { upc: UPC.HR_150, brand: "GUERLAIN", description: "HABIT ROUGE 3.4 EDT MAN" }, { allowNewItem: false });
    expect(m.status).toBe("review");
    expect(m.itemId).toBeNull();
    expect(m.suggestions[0]?.why).toContain("upc_contradicts");
  });
});

// ── Case 4 (spec example): PNET "BOTTLED INFINITE EDT" UPC → item EDP ──────────────────────────
describe("L.107.1 — conc contradiction (EDT line to EDP item)", () => {
  it("BOSS BOTTLED INFINITE EDT line UPC linked to EDP item goes to Review", () => {
    const ix = emptyIndex();
    seedItem(ix, UPC.HB_INF, "HUGO BOSS", "BOTTLED INFINITE 3.4 EDP MAN", "hb-inf");
    const m = matchLine(ix, "pnet", { upc: UPC.HB_INF, brand: "HUGO BOSS", description: "BOSS BOTTLED INFINITE 3.4 EDT MAN" }, { allowNewItem: false });
    expect(m.status).toBe("review");
    expect(m.itemId).toBeNull();
    expect(m.suggestions[0]?.why).toContain("upc_contradicts");
  });
});

// ── Case 5: a 3PC SET line with matching UPC MUST NOT be refused ─────────────────────────────────
describe("L.107.1 — 3PC set line is NOT refused for size", () => {
  it("SET flag skips the size check; brand+conc match -> linked by UPC (not refused)", () => {
    const ix = emptyIndex();
    // A plain 3.4 EDP item seeded under UPC.CK_SET
    seedItem(ix, UPC.CK_SET, "CALVIN KLEIN", "ETERNITY 3.4 EDP WOMAN", "ck-et");
    // The SET line has the same UPC, same brand, same conc — size check skipped for set lines
    const m = matchLine(ix, "hk", { upc: UPC.CK_SET, brand: "CALVIN KLEIN", description: "ETERNITY 3PC EDP SET WOMAN 3.4 + 1.0" }, { allowNewItem: false });
    // isSetLine=true → size check skipped; conc EDP matches; brand matches → no contradiction → upc match
    expect(m.status).toBe("matched");
    expect(m.itemId).toBe("ck-et");
    expect(m.method).toBe("upc");
  });

  it("same brand + size + conc: no contradiction -> linked by UPC", () => {
    const ix = emptyIndex();
    seedItem(ix, UPC.CK_OK, "CALVIN KLEIN", "ETERNITY 3.4 EDP WOMAN", "ck-et-2");
    const m = matchLine(ix, "mtz", { upc: UPC.CK_OK, brand: "CALVIN KLEIN", description: "ETERNITY FOR WOMEN EDP 3.4OZ" }, { allowNewItem: false });
    expect(m.status).toBe("matched");
    expect(m.itemId).toBe("ck-et-2");
    expect(m.method).toBe("upc");
  });
});

// ── L.140: a UPC link is NOT refused when either side names the other's brand ──────────────────
import { brandNamedEitherSide } from "./matching.js";
describe("L.140 — brand named on either side keeps the UPC link", () => {
  it("house vs line, alias-like names, and the real contradiction", () => {
    expect(brandNamedEitherSide("MAISON ALHAMBRA", "LATTAFA", { nameText: "SCEPTRE OCEANA" }, { name: "MAISON ALHAMBRA SCEPTRE OCEANA", displayName: "LATTAFA · MAISON ALHAMBRA SCEPTRE OCEANA · 100 ml" })).toBe(true);
    expect(brandNamedEitherSide("ARMAF", "STERLING", { nameText: "OROS UOMO" }, { name: "ARMAF OROS UOMO", displayName: "STERLING · ARMAF OROS UOMO" })).toBe(true);
    expect(brandNamedEitherSide("ALFRED DUNHILL", "DUNHILL", { nameText: "DESIRE RED" }, { name: "DESIRE RED", displayName: "DUNHILL · DESIRE RED" })).toBe(true);
    expect(brandNamedEitherSide("DIOR", "DOLCE & GABBANA", { nameText: "MISS DIOR ORIGINALE" }, { name: "LIGHT BLUE", displayName: "DOLCE & GABBANA · LIGHT BLUE" })).toBe(false);
  });
  it("matchLine keeps a LATTAFA item's UPC for a MAISON ALHAMBRA line", () => {
    const ix = emptyIndex();
    seedItem(ix, "123456789", "LATTAFA", "MAISON ALHAMBRA SCEPTRE OCEANA 100ML EDP", "lat-1");
    const m = matchLine(ix, "giftexp", { upc: "123456789", brand: "MAISON ALHAMBRA", description: "Sceptre Oceana By Maison Alhambra 3.4oz EDP Spray" }, { allowNewItem: false });
    expect(m.itemId).toBe("lat-1");
  });
});
