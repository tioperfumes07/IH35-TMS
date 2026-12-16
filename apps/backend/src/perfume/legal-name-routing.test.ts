/** ROUND 175.3 — company_name candidates into legal_name: the "same name, different spelling" key and where each candidate goes. */
import { describe, expect, it } from "vitest";
import { legalKey, sameLegalName, SAME_NAME_REASON } from "./legal-name.rules.js";
import { redecideName } from "./research-ledger.service.js";

const co = { archived: false, merged_into: null };
describe("legalKey / sameLegalName", () => {
  it("drops case, accents, punctuation, spaces and legal suffixes", () => {
    expect(legalKey("GIFAN INTERNACIONAL S. DE R.L. DE C.V.")).toBe("gifan internacional");
    expect(legalKey("Perfumería Ñandú S.A.P.I. de C.V.")).toBe("perfumeria nandu");
    expect(sameLegalName("Alchemyamericas", "Alchemy Americas, LLC")).toBe(true);
    expect(sameLegalName("2002Frascos", "2002 FRASCOS S.L")).toBe(true);
    expect(sameLegalName("RBT Trading, LLC", "RBT Trading Inc.")).toBe(true);
    expect(sameLegalName("Zipwieczorek", "ZIP WIECZOREK Sp. z O O")).toBe(true);
  });
  it("keeps different names apart", () => {
    expect(sameLegalName("Aspen Ltd", "Aspen Marketing Ltd")).toBe(false);
    expect(sameLegalName("Jpadutyfree", "JPA INTERNATIONAL, LLC")).toBe(false);
    expect(sameLegalName("LLC", "Inc.")).toBe(false); // nothing left of either: never "the same"
  });
});
describe("redecideName — 175.3", () => {
  it("the trade name written another way, not from a registry -> rejected", () => {
    expect(redecideName("Alchemy Americas, LLC", "Alchemyamericas", null, co, "own_site")).toMatchObject({ decision: "rejected", reason: SAME_NAME_REASON });
  });
  it("a registry's form of the trade name is a legal name to fill, never a rejection and never the name (Gifan)", () => {
    const d = redecideName("GIFAN INTERNACIONAL S DE RL DE CV", "Gifan Internacional", null, co, "registry");
    expect(d.decision).toBe("queued");
    expect(d.reason).toMatch(/legal name beside the trade name/);
  });
  it("a different registered name waits to be written as the legal name (Miniso)", () => {
    expect(redecideName("MINISO MEXICO SAPI DE CV", "Miniso Paseo Reforma Laredo", null, co, "registry").decision).toBe("queued");
  });
  it("the legal name on file, written another way -> confirmed", () => {
    expect(redecideName("Jpa International LLC", "JPA Duty Free", "JPA INTERNATIONAL, LLC", co, "own_site").decision).toBe("applied");
  });
});
