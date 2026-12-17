import { describe, expect, it } from "vitest";
import { gateOurOwnValue, isOurOwnValue, type OurIdentity } from "./contact-match.rules.js";

/**
 * R0b — our own number is never a counterparty's.
 * Owner finding 2026-12-17: (956) 725-5557 is TIO Perfumes' own line and is on file as the main
 * phone of AB Diversified (30024) and of DJR Trading (30395).
 */

const OURS: OurIdentity = {
  phones: ["(956) 725-5557", "+1 956 955 1653"],
  emails: ["jorge@ih35trucking.net", "tioperfumes07@gmail.com"],
  domains: ["tioperfumes.com", "ih35trucking.net"],
};

const applied = { decision: "applied", reason: "found on the page", rule: "value:new" } as const;

describe("isOurOwnValue — phones", () => {
  it("THE REGRESSION: our own line in any format is ours", () => {
    for (const v of ["(956) 725-5557", "956-725-5557", "9567255557", "+1 956 725 5557", "+19567255557", "+52 956 725 5557"]) {
      expect(isOurOwnValue("phone", v, OURS)).toBe(true);
    }
  });
  it("a counterparty's number is not ours", () => {
    expect(isOurOwnValue("phone", "+1 (954) 551-7105", OURS)).toBe(false);
    expect(isOurOwnValue("phone", "+52 81 2568 1559", OURS)).toBe(false);
  });
  it("a short or empty value is never ours", () => {
    expect(isOurOwnValue("phone", "ext 123", OURS)).toBe(false);
    expect(isOurOwnValue("phone", "", OURS)).toBe(false);
    expect(isOurOwnValue("phone", null, OURS)).toBe(false);
  });
});

describe("isOurOwnValue — e-mail and domain", () => {
  it("our address is ours, case and spacing ignored", () => {
    expect(isOurOwnValue("email", "  Jorge@IH35Trucking.net ", OURS)).toBe(true);
  });
  it("any address on one of our domains is ours", () => {
    expect(isOurOwnValue("email", "ventas@tioperfumes.com", OURS)).toBe(true);
    expect(isOurOwnValue("email", "someone@mail.ih35trucking.net", OURS)).toBe(true);
  });
  it("a counterparty address is not ours", () => {
    expect(isOurOwnValue("email", "carlos@miamiperfume.net", OURS)).toBe(false);
  });
  it("our website is ours", () => {
    expect(isOurOwnValue("website", "https://www.tioperfumes.com/catalogo", OURS)).toBe(true);
    expect(isOurOwnValue("website", "https://bestperfumesmiami.com", OURS)).toBe(false);
  });
});

describe("gateOurOwnValue", () => {
  it("THE REGRESSION: our own line on a counterparty profile is refused, not queued", () => {
    const out = gateOurOwnValue("phone", "(956) 725-5557", OURS, applied);
    expect(out.decision).toBe("rejected");
    expect(out.rule).toBe("ours:not-theirs");
    expect(out.reason).toContain("our own phone");
  });
  it("leaves a genuine counterparty value alone", () => {
    expect(gateOurOwnValue("phone", "+1 (954) 551-7105", OURS, applied)).toEqual(applied);
    expect(gateOurOwnValue("email", "carlos@miamiperfume.net", OURS, applied)).toEqual(applied);
  });
  it("kinds it does not police pass through untouched", () => {
    expect(gateOurOwnValue("address", "2410 NW 20th St", OURS, applied)).toEqual(applied);
    expect(gateOurOwnValue("person_name", "Luis", OURS, applied)).toEqual(applied);
  });
  it("an empty identity never refuses anything", () => {
    expect(gateOurOwnValue("phone", "(956) 725-5557", {}, applied)).toEqual(applied);
  });
});
