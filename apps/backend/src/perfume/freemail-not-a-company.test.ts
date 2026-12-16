import { describe, expect, it } from "vitest";
import { freemailNamed, isFreeMail, loadFreeMail } from "./free-mail.js";

// ROUND 178.1 — a freemail address is a PERSON, never a company (owner 12-16-2026 06:08 CT: "you probably created the email as a
// company. this is wrong"). Root cause was leads.service.ts companyNameFor() naming a company after the address.
describe("freemailNamed: the name no ingest may mint as a company", () => {
  it("an address at a freemail domain with no own domain is a person", () => {
    expect(freemailNamed("aasaber2@gmail.com", null)).toBe(true);
    expect(freemailNamed("abibousoum@hotmail.fr", null)).toBe(true);
    expect(freemailNamed("_contabilidad.perfumeria@gmail.com", "")).toBe(true);
    expect(freemailNamed("x@bellsouth.net", null)).toBe(true);
    expect(freemailNamed("y@yahoo.com.ph", null)).toBe(true);
    expect(freemailNamed("z@gmail.com", "gmail.com")).toBe(true);
  });
  it("an own-domain address, a row with its own domain, or a real name is not refused", () => {
    expect(freemailNamed("ventas@acme-perfumes.com", null)).toBe(false);
    expect(freemailNamed("juan@gmail.com", "acme.com")).toBe(false);
    expect(freemailNamed("JPA Duty Free", null)).toBe(false);
    expect(freemailNamed("Perfumes @ Home", null)).toBe(false);
    expect(freemailNamed(null, null)).toBe(false);
  });
});

describe("loadFreeMail: the list is the table perfume.free_mail_domains", () => {
  it("a domain the owner added to the table counts, on top of the built-in list", async () => {
    const seen: string[] = [];
    const free = await loadFreeMail({ query: async (sql: string) => { seen.push(sql); return { rows: [{ domain: "mynewfree.com" }] }; } });
    expect(seen[0]).toMatch(/FROM perfume\.free_mail_domains/);
    expect(isFreeMail("mynewfree.com")).toBe(false);
    expect(free("mynewfree.com")).toBe(true);
    expect(free("gmail.com")).toBe(true);
    expect(free("acme-perfumes.com")).toBe(false);
    expect(freemailNamed("a@mynewfree.com", null, free)).toBe(true);
  });
});
