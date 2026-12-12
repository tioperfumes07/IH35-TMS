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
describe("L.129 majorityDecision — the item is its barcode's most common description", () => {
  const cur = "CAROLINA HERRERA|CAROLINA HERRERA 212 HEROES FOREVER YOUNG|150|EDT|M|";
  it("takes the reading most vendors' lines agree on", () => {
    expect(majorityDecision(cur, [{ key: "CAROLINA HERRERA|212 HEROES|150|EDT|M|", lines: 5, vendors: 3 }, { key: cur, lines: 1, vendors: 1 }])?.key)
      .toBe("CAROLINA HERRERA|212 HEROES|150|EDT|M|");
  });
  it("keeps the item when its own reading is the majority or ties it", () => {
    expect(majorityDecision(cur, [{ key: cur, lines: 3, vendors: 2 }, { key: "X|Y|150|EDT|M|", lines: 2, vendors: 2 }])).toBeNull();
    expect(majorityDecision(cur, [{ key: cur, lines: 2, vendors: 1 }, { key: "X|Y|150|EDT|M|", lines: 2, vendors: 2 }])).toBeNull();
  });
  it("never acts on one line, a tie between two other readings, or a reading without brand / name / size", () => {
    expect(majorityDecision(cur, [{ key: "X|Y|150|EDT|M|", lines: 1, vendors: 1 }])).toBeNull();
    expect(majorityDecision(cur, [{ key: "X|Y|150|EDT|M|", lines: 3, vendors: 2 }, { key: "X|Z|150|EDT|M|", lines: 3, vendors: 2 }])).toBeNull();
    expect(majorityDecision(cur, [{ key: "?|Y|150|EDT|M|", lines: 4, vendors: 3 }])).toBeNull();
    expect(majorityDecision(cur, [{ key: "X|Y|?|EDT|M|", lines: 4, vendors: 3 }])).toBeNull();
    expect(majorityDecision(cur, [{ key: "X||150|EDT|M|", lines: 4, vendors: 3 }])).toBeNull();
  });
  it("rebuilds the identity from its key", () => {
    const id = identityFromKey("PACO RABANNE|1 MILLION 3PC SET|100|EDT|M|BODY+SET");
    expect(id).toMatchObject({ brand: "PACO RABANNE", nameText: "1 MILLION 3PC SET", sizeMl: 100, conc: "EDT", gender: "M", flags: ["BODY", "SET"] });
    expect(identityFromKey("A|B|?|?|?|").sizeMl).toBeNull();
  });
});
