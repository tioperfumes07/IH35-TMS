import { describe, expect, it } from "vitest";
import { ownDomainCompany, ownHostIndex } from "./contact-match.rules.js";
import { cardCompanyName, planOwnDomain } from "./own-domain-assign.service.js";

// ROUND 172.1a / c — owner law: an email at a company's own domain is certain: written, never queued (11 @acme-lux.com were suggestions).
const companies = [
  { id: "acme", domain: null, website: "https://www.acme-lux.com/contact", emails: ["zach@acme-lux.com"] },
  { id: "bs", domain: "bsfragrances.com", website: null, emails: ["sales@gmail.com"] },
  { id: "sisA", domain: "group.test", emails: [] }, { id: "sisB", domain: null, website: "group.test", emails: [] },
];
const ix = ownHostIndex(companies);

describe("ownDomainCompany", () => {
  it("own domain from website, domain or an email on file", () => {
    expect(ownDomainCompany("ana@acme-lux.com", ix)).toBe("acme");
    expect(ownDomainCompany("Info@ACME-LUX.COM", ix)).toBe("acme");
    expect(ownDomainCompany("x@bsfragrances.com", ix)).toBe("bs");
  });
  it("free mail, unknown hosts and a host two companies share are never certain", () => {
    expect(ownDomainCompany("someone@gmail.com", ix)).toBeNull();
    expect(ix.has("gmail.com")).toBe(false);
    expect(ownDomainCompany("a@other.test", ix)).toBeNull();
    expect(ownDomainCompany("a@group.test", ix)).toBeNull();
    expect(ownDomainCompany("not an email", ix)).toBeNull();
  });
});

describe("planOwnDomain", () => {
  const pending = Array.from({ length: 11 }, (_, i) => ({ id: `p${i}`, email: `person${i}@acme-lux.com` })).concat([{ id: "free", email: "joe@gmail.com" }]);
  const cards = [
    { id: "k1", name: "Zach", company_text: "Acme", emails: ["zach2@acme-lux.com"] },
    { id: "k2", name: "Ana Ruiz", company_text: "Ruiz Perfumes SA", emails: ["ana@ruizperfumes.mx"] },
    { id: "k3", name: "Luis", company_text: "", emails: ["luis@ruizperfumes.mx"] },
    { id: "k4", name: "Pedro", company_text: "", emails: ["pedro@unknown.mx"] },
    { id: "k5", name: "Eva", company_text: "eva.com", emails: ["eva@eva.com"] },
    { id: "k6", name: "Gmail person", company_text: "Big Store", emails: ["x@gmail.com"] },
  ];
  const plan = planOwnDomain(ix, pending, cards);
  it("the 11 Acme Lux addresses are written to Acme, not suggested", () => {
    expect(plan.people.map((p) => p.company_id)).toEqual(Array(11).fill("acme"));
  });
  it("cards: own domain assigned; a business host no company owns creates the company from the card text, never from the domain", () => {
    expect(plan.cards).toEqual([{ card_id: "k1", email: "zach2@acme-lux.com", company_id: "acme" }]);
    expect(plan.create).toEqual([{ host: "ruizperfumes.mx", name: "Ruiz Perfumes SA", card_ids: ["k2", "k3"] }]);
    expect(plan.create.some((g) => g.host === "unknown.mx" || g.host === "eva.com")).toBe(false);
  });
  it("cardCompanyName refuses emails, domains and the person's own name", () => {
    expect(cardCompanyName({ name: "Ana", company_text: "ana@x.com" })).toBeNull();
    expect(cardCompanyName({ name: "Ana", company_text: "acme-lux.com" })).toBeNull();
    expect(cardCompanyName({ name: "Ana Ruiz", company_text: "ana ruiz" })).toBeNull();
    expect(cardCompanyName({ name: "Ana", company_text: "  Ruiz   Perfumes " })).toBe("Ruiz Perfumes");
  });
});
