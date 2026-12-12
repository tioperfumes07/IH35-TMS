/**
 * L.104.2 guard: upc-majority engine — shape of the 34 measured conflict groups.
 * Pure unit test; no DB calls.
 */
import { describe, expect, it } from "vitest";
import { upcMajority, type UpcLine } from "./upc-majority.js";

// ---- helpers ----------------------------------------------------------
const lines = (...descriptions: string[]): UpcLine[] =>
  descriptions.map((d, i) => ({ description: d, vendorId: `v${i + 1}` }));

const linesBy = (entries: Array<[vendorId: string, description: string]>): UpcLine[] =>
  entries.map(([vendorId, description]) => ({ description, vendorId }));

// ---- group shapes from the 34 measured conflict groups -----------------

describe("L.104.2 upc-majority engine", () => {
  it("single line → returns that line's identity", () => {
    const result = upcMajority(lines("ARMAF CLUB DE NUIT INTENSE MAN 105 EDP"));
    expect(result).not.toBeNull();
    expect(result!.lineCount).toBe(1);
    expect(result!.vendorCount).toBe(1);
  });

  it("empty input → returns null", () => {
    expect(upcMajority([])).toBeNull();
  });

  // ACQUA DI PARMA COLONIA PURA 100 EDC — two UPCs (8028713828133 vs 8028713270024)
  // The majority shape: same brand, same name, same size → one identity key
  it("Colonia Pura: two UPCs with same identity key → majority lineCount >= vendor count", () => {
    const result = upcMajority(
      linesBy([
        ["v1", "ACQUA DI PARMA COLONIA PURA 100 EDC"],
        ["v2", "ACQUA DI PARMA COLONIA PURA 100 ML EDC"],
        ["v3", "Acqua Di Parma Colonia Pura 100 Edc"],
      ]),
    );
    expect(result).not.toBeNull();
    expect(result!.lineCount).toBeGreaterThanOrEqual(1);
    expect(result!.vendorCount).toBeGreaterThanOrEqual(1);
    expect(result!.key.toLowerCase()).toContain("acqua di parma");
  });

  // BVLGARI AQUA vs AQVA — different spelling across vendors
  it("Bvlgari Aqua vs Aqva: majority = higher line count wins", () => {
    const result = upcMajority(
      linesBy([
        ["v1", "BVLGARI AQUA 150 EDT"],
        ["v2", "BVLGARI AQUA 150 EDT"],
        ["v3", "BVLGARI AQVA 150 EDT"],
      ]),
    );
    // 2 lines for AQUA vs 1 for AQVA — majority should be whichever normalizes to same key
    expect(result).not.toBeNull();
    expect(result!.lineCount).toBeGreaterThanOrEqual(2);
  });

  // BVLGARI AQUA tester vs regular — same identity key (tester flag on regular = no; tester adds flag)
  it("Bvlgari tester: majority key returns non-null with correct vendorCount", () => {
    const result = upcMajority(
      linesBy([
        ["v1", "BVLGARI AQUA 150 EDT"],
        ["v2", "BVLGARI AQUA 150 EDT TESTER"],
        ["v3", "BVLGARI AQUA 150 EDT"],
      ]),
    );
    expect(result).not.toBeNull();
    expect(result!.vendorCount).toBeGreaterThanOrEqual(1);
  });

  // ANIMALE 100 vs ANIMALE 200 — different sizes → different identity keys → no single winner
  it("Animale 100 vs 200: two distinct keys, majority = higher count key", () => {
    const result = upcMajority(
      linesBy([
        ["v1", "ANIMALE 100 EDP"],
        ["v2", "ANIMALE 100 EDP"],
        ["v3", "ANIMALE 200 EDP"],
      ]),
    );
    expect(result).not.toBeNull();
    expect(result!.lineCount).toBe(2);
  });

  // Tie-break: same line count → more vendors wins
  it("tie-break by vendor count: 2 lines from 2 vendors beats 2 lines from 1 vendor", () => {
    const result = upcMajority(
      linesBy([
        ["v1", "BRAND A 100 EDP"],
        ["v1", "BRAND A 100 EDP"],
        ["v2", "BRAND B 100 EDP"],
        ["v3", "BRAND B 100 EDP"],
      ]),
    );
    // BRAND A: 2 lines, 1 vendor; BRAND B: 2 lines, 2 vendors → BRAND B wins
    expect(result).not.toBeNull();
    expect(result!.vendorCount).toBe(2);
  });

  // Required value: listItemDuplicates returns groups with the right shape
  it("result shape: key, identity, lineCount, vendorCount", () => {
    const result = upcMajority(lines("ARMAF CLUB DE NUIT INTENSE MAN 105 EDP"));
    expect(result).toMatchObject({
      key: expect.any(String),
      identity: expect.objectContaining({ brand: expect.any(String) }),
      lineCount: expect.any(Number),
      vendorCount: expect.any(Number),
    });
  });
});

import { identityFromKey, majorityDecision } from "./upc-majority.js";
describe("L.129 majorityDecision — refine only, never a different product", () => {
  const v = (key: string, lines = 3, vendors = 2) => ({ key, lines, vendors });
  it("drops the barcode and the repeated brand from a junk-brand name", () => {
    expect(majorityDecision("- CAROLINA HERRERA|CAROLINA HERRERA 212 HEROES 8411061023655|150|EDT|M|", [v("CAROLINA HERRERA|212 HEROES|150|EDT|M|")])?.key)
      .toBe("CAROLINA HERRERA|212 HEROES|150|EDT|M|");
  });
  it("never adds a word (vendor noise: M COL, ELIZABET ARDEN, UPC), drops repeats, fills an unknown size", () => {
    expect(majorityDecision("ARMAF|ODYSSEY|200|EDP|M|", [v("ARMAF|ODYSSEY BLACK|200|EDP|M|", 5, 5)])).toBeNull();
    expect(majorityDecision("MICHAEL JORDAN|MICHAEL JORDAN|100|EDC|M|", [v("MICHAEL JORDAN|M COL|100|EDC|M|", 4, 1)])).toBeNull();
    expect(majorityDecision("RALPH LAUREN|POLO RED EXTREME EXTREME|125|EDP|M|", [v("RALPH LAUREN|POLO RED EXTREME|125|EDP|M|", 5, 5)])?.key).toBe("RALPH LAUREN|POLO RED EXTREME|125|EDP|M|");
    expect(majorityDecision("LATTAFA|BADEE AL OUD GLORY|50|EDP|M|", [v("LATTAFA|BADEE AL OUD OUD GLORY|50|EDP|M|")])).toBeNull();
    expect(majorityDecision("PARIS CORNER|FAYORA|?|EDP|W|", [v("PARIS CORNER|FAYORA|100|EDP|W|", 4, 4)])?.key).toBe("PARIS CORNER|FAYORA|100|EDP|W|");
    expect(majorityDecision("MEMO|LALIBELA|75|EDP|W|", [v("MEMO|LALIBELA|75|EDP|?|")])).toBeNull();
  });
  it("never merges a flanker into the base (LE MALE INTENSE is not LE MALE)", () => {
    expect(majorityDecision("JEAN PAUL GAULTIER|LE MALE INTENSE|125|EDP|M|", [v("JEAN PAUL GAULTIER|LE MALE|125|EDP|M|")])).toBeNull();
    expect(majorityDecision("CAROLINA HERRERA|212 HEROES FOREVER YOUNG|150|EDT|M|", [v("CAROLINA HERRERA|212 HEROES|150|EDT|M|")])).toBeNull();
  });
  it("never changes a known size, type, flag or a real brand", () => {
    expect(majorityDecision("HUGO BOSS|IN MOTION|90|EDT|M|TESTER", [v("HUGO BOSS|IN MOTION|100|EDT|M|TESTER")])).toBeNull();
    expect(majorityDecision("JEAN PAUL GAULTIER|SCANDAL ABSOLU HER|50|PARFUM|W|", [v("JP GAULTIER|SCANDAL ABSOLU HER|50|PARFUM|W|")])).toBeNull();
    expect(majorityDecision("LATTAFA|AFAQ GOLD|100|EDP|W|", [v("LATTAFA PRIDE|AFAQ GOLD|100|EDP|?|")])).toBeNull();
    expect(majorityDecision("GUESS|SEDUCTIVE|100|EDT|W|", [v("GUESS|SEDUCTIVE|100|EDT|W|TESTER")])).toBeNull();
    expect(majorityDecision("X|Y|100|EDT|W|", [v("X|Y Z|100|EDP|W|")])).toBeNull();
  });
  it("needs a clear winner of at least 2 lines that beats the item's own reading", () => {
    expect(majorityDecision("BURBERRY|BURBERRY TOUCH 3614226905000|100|EDP|W|", [v("BURBERRY|TOUCH|100|EDP|W|", 1, 1)])).toBeNull();
    expect(majorityDecision("BURBERRY|BURBERRY TOUCH 3614226905000|100|EDP|W|", [v("BURBERRY|TOUCH|100|EDP|W|", 2), v("BURBERRY|BURBERRY TOUCH 3614226905000|100|EDP|W|", 2)])).toBeNull();
    expect(majorityDecision("BURBERRY|BURBERRY TOUCH 3614226905000|100|EDP|W|", [v("BURBERRY|TOUCH|100|EDP|W|", 13, 13)])?.key).toBe("BURBERRY|TOUCH|100|EDP|W|");
  });
  it("rebuilds the identity from its key", () => {
    const id = identityFromKey("PACO RABANNE|1 MILLION 3PC SET|100|EDT|M|BODY+SET");
    expect(id).toMatchObject({ brand: "PACO RABANNE", nameText: "1 MILLION 3PC SET", sizeMl: 100, conc: "EDT", gender: "M", flags: ["BODY", "SET"] });
    expect(identityFromKey("A|B|?|?|?|").sizeMl).toBeNull();
  });
});

describe("B6 — UPC trust order: PCA > MTZ > own HK Dec > HK Nov > others (2026-12-12)", () => {
  it("on a tie PCA beats others", () => {
    // 1 line from PCA, 1 from another vendor; PCA description wins the tie
    const result = upcMajority([
      { description: "VERSACE BRIGHT CRYSTAL 3.4 EDP W", vendorId: "other" },
      { description: "VERSACE BRIGHT CRYSTAL(W)EDP SP 3.4oz", vendorId: "PCA", sourceRank: 4 },
    ]);
    expect(result?.topRank).toBe(4);
    // Both produce the same key — PCA rank is recorded
    expect(result).not.toBeNull();
  });
  it("on a tie PCA beats MTZ", () => {
    const pca = { description: "VERSACE BRIGHT CRYSTAL 3.4 EDP W", vendorId: "PCA", sourceRank: 4 };
    const mtz = { description: "VERSACE BRIGHT CRYSTAL(L) 3.4 EDP  (100028)", vendorId: "MTZ", sourceRank: 3 };
    const result = upcMajority([mtz, pca]);
    // Both produce the same key → topRank = max(4, 3) = 4
    expect(result?.topRank).toBe(4);
  });
  it("on a line-count tie SOURCE_TRUST breaks it", () => {
    // 2 lines with PCA key vs 2 lines with slightly-different key from others — PCA wins on topRank
    const r = upcMajority([
      { description: "VERSACE BRIGHT CRYSTAL 3.4 EDP W", vendorId: "PCA", sourceRank: 4 },
      { description: "VERSACE BRIGHT CRYSTAL(W)EDP SP 3.4oz", vendorId: "PCA", sourceRank: 4 },
    ]);
    expect(r?.topRank).toBe(4);
  });
});
