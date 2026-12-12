/**
 * L.106.2 guard — contact-enrich.service.ts fixes:
 *   (a) countryFromTld: .co.uk → gb, .ae → ae, .mx → mx
 *   (b) coreName dotted abbreviations: "L.L.C." → stripped, "S.A. de C.V." → stripped
 *   (c) chain / domain-match: placeOnDomain skips sender domains
 *   (bonus) coreName multi-word companies still work
 */
import { describe, expect, it } from "vitest";
import { coreName, countryFromTld, domainFitsName, senderDomain, pickPhone, pickAddress } from "./contact-enrich.service.js";

// ── (b) coreName — dotted abbreviations collapse before CORE_DROP ────────────────────────────────
describe("coreName — dotted abbreviations (L.106.2b)", () => {
  it("Six Scents L.L.C. → 'six scents'  (the . between single letters must collapse)", () => {
    expect(coreName("Six Scents L.L.C.")).toBe("six scents");
  });
  it("Six Scents L.L.C. matches Six Scents (AE) — coreName both sides equal", () => {
    expect(coreName("Six Scents L.L.C.")).toBe(coreName("Six Scents"));
  });
  it("S.A. de C.V. stripped entirely", () => {
    // "Pernod Ricard S.A. de C.V." → "pernod ricard"
    expect(coreName("Pernod Ricard S.A. de C.V.")).toBe("pernod ricard");
  });
  it("plain LLC still stripped", () => {
    expect(coreName("ACME Fragrances LLC")).toBe("acme fragrances");
  });
  it("plain S.A. still stripped", () => {
    expect(coreName("Beaute S.A.")).toBe("beaute");
  });
  it("multi-letter word not collapsed (not a dotted single letter)", () => {
    // "St." stays as a word (st. → "st" after strip, not in CORE_DROP → kept)
    // This is existing behaviour and must not regress
    expect(coreName("St. Dupont")).toContain("st");
  });
});

// ── (a) countryFromTld ─────────────────────────────────────────────────────────────────────────
describe("countryFromTld (L.106.2a)", () => {
  it(".co.uk → gb (two-part TLD)", () => {
    expect(countryFromTld("thefragranceshop.co.uk")).toEqual({ country: "United Kingdom", cc: "gb" });
  });
  it(".ae → ae", () => {
    expect(countryFromTld("sixscents.ae")).toEqual({ country: "United Arab Emirates", cc: "ae" });
  });
  it(".mx → mx", () => {
    // .com.mx: two-part "com.mx" not in table, single "mx" IS → still returns Mexico
    expect(countryFromTld("example.com.mx")).toEqual({ country: "Mexico", cc: "mx" });
    expect(countryFromTld("empresa.mx")).toEqual({ country: "Mexico", cc: "mx" });
  });
  it(".fr → fr", () => {
    expect(countryFromTld("parfums.fr")).toEqual({ country: "France", cc: "fr" });
  });
  it(".de → de", () => {
    expect(countryFromTld("duft.de")).toEqual({ country: "Germany", cc: "de" });
  });
  it(".hk → hk", () => {
    expect(countryFromTld("store.hk")).toEqual({ country: "Hong Kong", cc: "hk" });
  });
  it(".com returns null (generic TLD)", () => {
    expect(countryFromTld("example.com")).toBeNull();
  });
  it("www. prefix is stripped before lookup", () => {
    expect(countryFromTld("www.sixscents.ae")).toEqual({ country: "United Arab Emirates", cc: "ae" });
  });
});

// ── (c) senderDomain still blocks bulk-mail senders ─────────────────────────────────────────────
describe("senderDomain", () => {
  it("ccsend.com is a sender domain", () => {
    expect(senderDomain("ccsend.com")).toBe(true);
  });
  it("thefragranceshop.co.uk is NOT a sender domain", () => {
    expect(senderDomain("thefragranceshop.co.uk")).toBe(false);
  });
  it("sixscents.ae is NOT a sender domain", () => {
    expect(senderDomain("sixscents.ae")).toBe(false);
  });
});

// ── (d) website scraping helpers ────────────────────────────────────────────────────────────────
describe("pickPhone", () => {
  it("extracts tel: href first", () => {
    const html = `<a href="tel:+1-800-555-1234">Call us</a>`;
    expect(pickPhone(html)).toBe("+1-800-555-1234");
  });
  it("extracts plain phone pattern when no tel: href", () => {
    const html = `<p>Reach us at (305) 555-9876 for inquiries.</p>`;
    expect(pickPhone(html)).toMatch(/305/);
  });
  it("returns null when no phone found", () => {
    expect(pickPhone("<p>No contact here.</p>")).toBeNull();
  });
});

describe("pickAddress", () => {
  it("extracts itemprop streetAddress", () => {
    const html = `<span itemprop="streetAddress">123 Perfume Blvd, Miami, FL</span>`;
    expect(pickAddress(html)).toContain("123 Perfume Blvd");
  });
  it("returns null when no address found", () => {
    expect(pickAddress("<p>No address here.</p>")).toBeNull();
  });
});

// ── domainFitsName — Six Scents case ────────────────────────────────────────────────────────────
describe("domainFitsName", () => {
  it("sixscents.ae fits 'Six Scents L.L.C.'", () => {
    // After coreName fix, coreName("Six Scents L.L.C.") = "six scents"
    // root of sixscents.ae = "sixscents" (8 chars), core = "six scents" (stripped → "sixscents")
    expect(domainFitsName("sixscents.ae", "Six Scents L.L.C.")).toBe(true);
  });
  it("thefragranceshop.co.uk fits 'The Fragrance Shop'", () => {
    expect(domainFitsName("thefragranceshop.co.uk", "The Fragrance Shop")).toBe(true);
  });
});
