import { describe, expect, it } from "vitest";
import { coreDomain, gateOwnPageVerdict, ownDomainsOf, siteBelongsToCompany } from "./contact-match.rules.js";

/**
 * R0 — a page must belong to the company before anything on it is own-site evidence.
 * Owner finding 2026-12-17: Miami Perfume (30140) took its address and zip from
 * bestperfumesmiami.com, which is Best Perfumes Miami (10675).
 */

const MIAMI_PERFUME = {
  name: "Miami Perfume",
  emails: ["carlos@miamiperfume.net", "wendy@miamiperfume.net"],
};
const BEST_PERFUMES_PAGE = {
  url: "https://bestperfumesmiami.com/pages/about",
  text: "Best Perfumes Miami. 2410 NW 20th St, Miami, FL 33142. Store phone +1 (786) 275-4002.",
};

describe("coreDomain", () => {
  it("reads the registrable domain from a url, a host and an e-mail", () => {
    expect(coreDomain("https://www.bestperfumesmiami.com/pages/about")).toBe("bestperfumesmiami.com");
    expect(coreDomain("www.miamiperfume.net")).toBe("miamiperfume.net");
    expect(coreDomain("carlos@miamiperfume.net")).toBe("miamiperfume.net");
  });
  it("keeps the second level on a two-part suffix", () => {
    expect(coreDomain("https://www.fraiche.com.mx/contacto")).toBe("fraiche.com.mx");
    expect(coreDomain("https://shop.acme.co.uk")).toBe("acme.co.uk");
  });
  it("returns empty for something that is not a host", () => {
    expect(coreDomain("36 42 34 39 (old)")).toBe("");
    expect(coreDomain("")).toBe("");
    expect(coreDomain(null)).toBe("");
  });
});

describe("ownDomainsOf", () => {
  it("takes the company's own domains from its e-mails", () => {
    expect([...ownDomainsOf(MIAMI_PERFUME)]).toEqual(["miamiperfume.net"]);
  });
  it("ignores free mailboxes — they prove nothing about ownership", () => {
    expect([...ownDomainsOf({ emails: ["jvperfumesmiami@hotmail.com", "beautyworld180@gmail.com"] })]).toEqual([]);
  });
});

describe("siteBelongsToCompany", () => {
  it("THE REGRESSION: another company's site is not this company's page", () => {
    const r = siteBelongsToCompany(MIAMI_PERFUME, BEST_PERFUMES_PAGE);
    expect(r.belongs).toBe(false);
    expect(r.by).toBeNull();
    expect(r.reason).toContain("bestperfumesmiami.com");
    expect(r.reason).toContain("miamiperfume.net");
  });

  it("proves ownership when the page is on a domain the company already uses", () => {
    const r = siteBelongsToCompany(MIAMI_PERFUME, { url: "https://miamiperfume.net/contact", text: "Contact us" });
    expect(r.belongs).toBe(true);
    expect(r.by).toBe("email-domain");
  });

  it("proves ownership when the company's own name is printed on the page", () => {
    const r = siteBelongsToCompany(
      { name: "Best Perfumes Miami", emails: ["ventas@bestperfumesmiami.com"] },
      BEST_PERFUMES_PAGE,
    );
    expect(r.belongs).toBe(true);
  });

  it("a company with only free-mail addresses is proven by its name, not by the domain", () => {
    const c = { name: "La Casa del Perfume Miami", emails: ["jvperfumesmiami@hotmail.com"] };
    expect(siteBelongsToCompany(c, { url: "https://somebodyelse.com", text: "Nothing to do with it" }).belongs).toBe(false);
    expect(siteBelongsToCompany(c, { url: "https://somebodyelse.com", text: "La Casa del Perfume Miami — mayoreo" }).belongs).toBe(true);
  });
});

describe("gateOwnPageVerdict", () => {
  const applied = { decision: "applied", reason: "found on the page", rule: "value:new" } as const;

  it("THE REGRESSION: an applied own_site value from another company's page becomes a question", () => {
    const out = gateOwnPageVerdict("own_site", MIAMI_PERFUME, BEST_PERFUMES_PAGE, applied);
    expect(out.decision).toBe("queued");
    expect(out.rule).toBe("site:not-own");
    expect(out.reason).toContain("not this company's page");
  });

  it("leaves the verdict alone when the page is the company's own", () => {
    const out = gateOwnPageVerdict("own_site", MIAMI_PERFUME, { url: "https://miamiperfume.net/", text: "x" }, applied);
    expect(out).toEqual(applied);
  });

  it("does not touch sources that are not own pages", () => {
    for (const src of ["owner_mail", "registry", "linkedin", "tenant_page", "owner_ruling"]) {
      expect(gateOwnPageVerdict(src, MIAMI_PERFUME, BEST_PERFUMES_PAGE, applied)).toEqual(applied);
    }
  });

  it("never turns a rejection into a question", () => {
    const rejected = { decision: "rejected", reason: "same as on file", rule: "value:same" } as const;
    expect(gateOwnPageVerdict("own_site", MIAMI_PERFUME, BEST_PERFUMES_PAGE, rejected)).toEqual(rejected);
  });
});
