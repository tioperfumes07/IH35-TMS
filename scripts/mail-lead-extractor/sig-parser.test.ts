/**
 * Signature parser unit tests — 3 fixture signatures: US, Mexico +52, Canada.
 * Run: npx vitest run scripts/mail-lead-extractor/sig-parser.test.ts
 */
import { describe, expect, it } from "vitest";
import { parseSig } from "./sig-parser.js";

describe("sig-parser", () => {
  it("US signature: extracts phone +1, title, website", () => {
    const sig = `
--
Bradley Thomas
Area Manager Travel Retail – Mexico & Central America
Essence Corp
7850 NW 146th Street, Suite 303, Miami Gardens, FL 33016
Mobile: +1 (305) 555-0193
Office: (305) 919-5500
bradley.thomas@essence-corp.com
www.essencecorp.com
    `.trim();

    const r = parseSig(sig, "US");
    expect(r.phones).toContain("+13055550193");
    expect(r.phones).toContain("+13059195500");
    expect(r.title).toBe("Area Manager Travel Retail – Mexico & Central America");
    expect(r.website).toBe("https://www.essencecorp.com");
    expect(r.linkedin).toBeNull();
  });

  it("Mexico +52 signature: 10-digit Mexico numbers become +52", () => {
    const sig = `
--
Ruben Trujillo
Gerente de Ventas
IBW Distribution S.A. de C.V.
Av. Insurgentes Sur 1234 Piso 8, CDMX 03810
Móvil: 55 2588 5196
Oficina: (55) 8765-4321
ruben.trujillo@ibw-distribution.com.mx
www.ibw-distribution.com.mx
LinkedIn: linkedin.com/in/ruben-trujillo-ibw
    `.trim();

    const r = parseSig(sig, "MX");
    expect(r.phones).toContain("+525525885196");
    expect(r.phones).toContain("+525587654321");
    expect(r.title).toBe("Gerente de Ventas");
    expect(r.website).toBe("https://www.ibw-distribution.com.mx");
    expect(r.linkedin).toBe("https://www.linkedin.com/in/ruben-trujillo-ibw");
  });

  it("Canada signature: extracts +1 phone, title, website", () => {
    const sig = `
--
Dhiren Vasa
Buyer — Import & Distribution
Cosper Distribution Inc.
100 Millwick Drive, Toronto, ON M9L 1Y5
Phone: +1 (905) 850-1200
dhiren.vasa@cosper.ca
www.cosper.ca
    `.trim();

    const r = parseSig(sig, "CA");
    expect(r.phones).toContain("+19058501200");
    expect(r.title).toBe("Buyer — Import & Distribution");
    expect(r.website).toBe("https://www.cosper.ca");
    expect(r.linkedin).toBeNull();
  });
});
