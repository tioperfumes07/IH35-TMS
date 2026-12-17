import { describe, expect, it } from "vitest";
import { isE164, normalizePhoneE164, normalizePhones } from "./phone-e164.js";

describe("isE164", () => {
  it("accepts clean E.164", () => {
    expect(isE164("+18887486389")).toBe(true);
    expect(isE164("+526641041751")).toBe(true);
    expect(isE164("+528671234567")).toBe(true);
  });
  it("rejects raw formats", () => {
    expect(isE164("(888) 748-6389")).toBe(false);
    expect(isE164("888-748-6389")).toBe(false);
    expect(isE164("( 664) 104 1751")).toBe(false);
    expect(isE164("")).toBe(false);
  });
});

describe("normalizePhoneE164 — US numbers", () => {
  it("10 digits valid in more than one plan: the country decides, and without one it is null", () => {
    expect(normalizePhoneE164("(888) 748-6389", "US")).toBe("+18887486389");
    expect(normalizePhoneE164("(888) 748-6389")).toBeNull();
  });
  it("US 10-digit plain", () => {
    expect(normalizePhoneE164("2106730817")).toBe("+12106730817");
  });
  it("US 11-digit starting with 1", () => {
    expect(normalizePhoneE164("12106730817")).toBe("+12106730817");
  });
  it("US 10-digit with country hint US", () => {
    expect(normalizePhoneE164("2106730817", "US")).toBe("+12106730817");
  });
  it("US toll-free", () => {
    expect(normalizePhoneE164("(800) 555-1212", "US")).toBe("+18005551212");
  });
  // E3: 956 = Laredo TX — US even though adjacent to Mexico
  it("956 Laredo TX is US", () => {
    expect(normalizePhoneE164("(956) 725-5557")).toBe("+19567255557");
    expect(normalizePhoneE164("(956) 725-5557", "US")).toBe("+19567255557");
  });
  it("210 San Antonio TX is US", () => {
    expect(normalizePhoneE164("(210) 673-0817")).toBe("+12106730817");
  });
  // L.103.1: Florida 239 stays US even on a Mexico company hint
  it("239 Florida stays +1 on Mexico company", () => {
    expect(normalizePhoneE164("+12397850073", "Mexico")).toBe("+12397850073");
    expect(normalizePhoneE164("2397850073", "Mexico")).toBe("+12397850073");
  });
});

describe("normalizePhoneE164 — MX numbers", () => {
  it("MX 12-digit with 52 prefix", () => {
    expect(normalizePhoneE164("528671234567")).toBe("+528671234567");
  });
  it("MX 10-digit 664 Tijuana with MX hint", () => {
    expect(normalizePhoneE164("( 664) 104 1751", "MX")).toBe("+526641041751");
  });
  it("664 no hint → null: Tijuana and Montserrat share it (180.1c), the record decides", () => {
    expect(normalizePhoneE164("6641041751")).toBeNull();
  });
  it("MX 10-digit 686 Mexicali with MX hint", () => {
    expect(normalizePhoneE164("6861234567", "MX")).toBe("+526861234567");
  });
  it("MX 10-digit 867 Nuevo Laredo with MX hint", () => {
    expect(normalizePhoneE164("8671234567", "MX")).toBe("+528671234567");
  });
  it("Pre-2019 MX mobile 13-digit 521...", () => {
    expect(normalizePhoneE164("5216641041751")).toBe("+526641041751");
  });
  // L.103.1: Mexico City area code 55 — a +1 stored by the first repair must be reclassified
  it("L.103.1 — +15525885196 on Mexico company → +525525885196 (CDMX 55)", () => {
    expect(normalizePhoneE164("+15525885196", "Mexico")).toBe("+525525885196");
    expect(normalizePhoneE164("15525885196", "Mexico")).toBe("+525525885196");
    expect(normalizePhoneE164("5525885196", "Mexico")).toBe("+525525885196");
  });
  it("L.103.1 — Mexico City 56 area code with Mexico hint", () => {
    expect(normalizePhoneE164("5612345678", "Mexico")).toBe("+525612345678");
    // 561 is also Palm Beach: a +1 that is valid as stored is not flipped (180.1b).
    expect(normalizePhoneE164("+15612345678", "Mexico")).toBe("+15612345678");
  });
  it("L.103.1 — Ciudad Juárez 656 with México hint", () => {
    expect(normalizePhoneE164("6561234567", "México")).toBe("+526561234567");
  });
  it("L.103.1 — Monterrey 81 with Méx hint", () => {
    expect(normalizePhoneE164("8112345678", "Méx")).toBe("+528112345678");
  });
  it("L.103.1 — Mexico hint strings normalize identically to MX", () => {
    expect(normalizePhoneE164("6641041751", "Mexico")).toBe(normalizePhoneE164("6641041751", "MX"));
    expect(normalizePhoneE164("6641041751", "México")).toBe(normalizePhoneE164("6641041751", "MX"));
    expect(normalizePhoneE164("6641041751", "Méx")).toBe(normalizePhoneE164("6641041751", "MX"));
  });
  it("L.103.1 — 55 CDMX 10-digit no hint is MX, the only plan it is valid in", () => {
    expect(normalizePhoneE164("5525885196")).toBe("+525525885196");
  });
});

describe("normalizePhoneE164 — edge cases", () => {
  it("already E.164 passes through (no MX hint)", () => {
    expect(normalizePhoneE164("+18887486389")).toBe("+18887486389");
  });
  it("7 digit local → null", () => {
    expect(normalizePhoneE164("7486389")).toBeNull();
  });
  it("empty → null", () => {
    expect(normalizePhoneE164("")).toBeNull();
  });
  it("letters only → null", () => {
    expect(normalizePhoneE164("ext 123")).toBeNull();
  });
});

describe("normalizePhoneE164 — international (spaces stripped)", () => {
  it("UAE number with spaces", () => {
    expect(normalizePhoneE164("+971 4 226 2022")).toBe("+97142262022");
  });
  it("extension suffix keeps number unparseable (no letter stripping)", () => {
    expect(normalizePhoneE164("+1 (305) 919-9500 ext 123")).toBeNull();
  });
  it("0-prefixed country code stays unparseable before fix", () => {
    // This case is now handled by the +0 leading-zero strip rule
    expect(normalizePhoneE164("+0445554357431")).toBe("+445554357431");
  });
});

describe("normalizePhoneE164 — +0 and +00 leading-zero dialing prefix", () => {
  it("+00 France: +0033681238928 → +33681238928", () => {
    expect(normalizePhoneE164("+0033681238928")).toBe("+33681238928");
  });
  it("+00 UAE: +0097142262022 → +97142262022", () => {
    expect(normalizePhoneE164("+0097142262022")).toBe("+97142262022");
  });
  it("+0 US: +019546654902 → +19546654902", () => {
    expect(normalizePhoneE164("+019546654902")).toBe("+19546654902");
  });
  it("+00 US: +0017324764147 → +17324764147", () => {
    expect(normalizePhoneE164("+0017324764147")).toBe("+17324764147");
  });
  it("+0 Russia: +079881684295 → +79881684295", () => {
    expect(normalizePhoneE164("+079881684295")).toBe("+79881684295");
  });
  it("extension with +0 stays unparseable (letters present)", () => {
    expect(normalizePhoneE164("+0 (305) 919-9500 ext 123")).toBeNull();
  });
});

describe("normalizePhoneE164 — 12-digit 0-prefix domestic long-distance", () => {
  it("01 is the Mexican long-distance prefix: 01 81 2150 3565 is Monterrey, and not a valid US number", () => {
    expect(normalizePhoneE164("01 8121503565")).toBe("+528121503565");
  });
});

describe("normalizePhones", () => {
  it("normalizes mixed array", () => {
    const result = normalizePhones(["+1 (888) 748-6389", "+12106730817", "( 664) 104 1751"], "MX");
    expect(result).toEqual(["+18887486389", "+12106730817", "+526641041751"]);
  });
  it("keeps unparseable as-is (no data loss)", () => {
    const result = normalizePhones(["ext 123"]);
    expect(result).toEqual(["ext 123"]);
  });
  it("keeps already-E.164 US as-is when no MX hint", () => {
    const result = normalizePhones(["+18887486389"]);
    expect(result).toEqual(["+18887486389"]);
  });
  it("L.103.1 — reclassifies stored +1 MX numbers with Mexico hint", () => {
    const result = normalizePhones(["+15525885196", "+12397850073"], "Mexico");
    expect(result).toEqual(["+525525885196", "+12397850073"]);
  });
});
