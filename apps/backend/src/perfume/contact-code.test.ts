import { describe, expect, it } from "vitest";
import { companyDisplayName } from "./company-display-name.js";

// ROUND 176.1 — the contact code goes in front of the one display name (owner 12-16-2026 05:36 CT: "i can sort by number as well").
describe("companyDisplayName with the contact code", () => {
  it("<code> - <legal dba trade>; no code, the name alone", () => {
    expect(companyDisplayName("JPA Duty Free", "JPA INTERNATIONAL, LLC", 30412)).toBe("30412 - JPA INTERNATIONAL, LLC dba JPA Duty Free");
    expect(companyDisplayName("Zeta", null, 10001)).toBe("10001 - Zeta");
    expect(companyDisplayName("Zeta", null, null)).toBe("Zeta");
    expect(companyDisplayName("Zeta", null)).toBe("Zeta");
  });
});
