import { describe, expect, it } from "vitest";
import { applyBlocker, judge, registrable, type DrainCand, type DrainCompany } from "./drain-queue.service.js";

// ROUND 179.1 — drain the queue: apply only blank + own source + evidence on the company's own domain; reject gone / same / duplicate.
const co = (over: Partial<DrainCompany> = {}): DrainCompany => ({ id: "c1", archived: false, merged: false, name: "Acme Perfumes", legal_name: null,
  website: "https://www.acme.com", domain: null, fields: { phone: null, address: null, city: null, state: null, country: null, website: "https://www.acme.com" }, ...over });
const cand = (over: Partial<DrainCand> = {}): DrainCand => ({ id: "k1", company_id: "c1", kind: "phone", value: "+1 305 555 0100", source_type: "own_site",
  source_url: "https://acme.com/contact", score: 80, found_at: "2026-12-01", ...over });
const run = (cs: DrainCand[], cos: DrainCompany[]) => judge(cs, new Map(cos.map((c) => [c.id, c])));

describe("registrable host", () => {
  it("strips www and sub-domains; keeps two-part country suffixes", () => {
    expect(registrable("https://www.shop.acme.com/x")).toBe("acme.com");
    expect(registrable("acme.com.mx")).toBe("acme.com.mx");
    expect(registrable("https://facebook.com/acme")).toBe("facebook.com");
    expect(registrable(null)).toBeNull();
  });
});

describe("auto-apply: all four conditions", () => {
  it("blank field, own site, evidence on the company's own domain -> apply", () => {
    expect(run([cand()], [co()]).get("k1")).toMatchObject({ decision: "apply" });
  });
  it("each failing condition keeps it queued with its reason", () => {
    expect(applyBlocker(cand({ kind: "person_name" }), co())).toMatch(/not auto-applied/);
    expect(applyBlocker(cand(), co({ fields: { phone: "+1 999 999 9999" } }))).toMatch(/never overwritten/);
    expect(applyBlocker(cand({ source_type: "directory" }), co())).toMatch(/source directory/);
    expect(applyBlocker(cand({ source_url: "" }), co())).toBe("no evidence_url");
    expect(applyBlocker(cand({ source_url: "https://yelp.com/acme" }), co())).toMatch(/not on the company's own domain/);
    expect(applyBlocker(cand({ source_type: "own_social", source_url: "https://facebook.com/acme" }), co())).toMatch(/not on the company's own domain/);
    expect(applyBlocker(cand(), co({ website: null, domain: null, fields: { phone: null } }))).toMatch(/no own website or domain/);
  });
  it("the company's domain counts when the website is blank; a website candidate needs that domain", () => {
    const c = co({ website: null, domain: "acme.com", fields: { website: null } });
    expect(applyBlocker(cand({ kind: "website", value: "https://acme.com" }), c)).toBeNull();
  });
  it("a company name fills a BLANK legal name only", () => {
    expect(applyBlocker(cand({ kind: "company_name", value: "ACME INTERNATIONAL LLC" }), co())).toBeNull();
    expect(applyBlocker(cand({ kind: "company_name", value: "ACME INTERNATIONAL LLC" }), co({ legal_name: "Other Holdings SA" }))).toMatch(/never overwritten/);
  });
});

describe("auto-reject with a reason", () => {
  it("gone: missing, archived, merged", () => {
    const v = run([cand({ id: "a", company_id: "zz" }), cand({ id: "b", company_id: "c2" }), cand({ id: "c", company_id: "c3" })],
      [co({ id: "c2", archived: true }), co({ id: "c3", merged: true, archived: true })]);
    expect(v.get("a")).toMatchObject({ decision: "rejected", why: "gone" });
    expect(v.get("b")).toMatchObject({ decision: "rejected", why: "gone", reason: expect.stringMatching(/archived/) });
    expect(v.get("c")).toMatchObject({ decision: "rejected", why: "gone", reason: expect.stringMatching(/merged/) });
  });
  it("same as on file", () => {
    const v = run([cand({ kind: "website", value: "acme.com" })], [co()]);
    expect(v.get("k1")).toMatchObject({ decision: "rejected", why: "same" });
  });
  it("duplicates: one kept (the applicable one), the rest rejected naming it", () => {
    const v = run([cand({ id: "x", source_url: "https://yelp.com/a", score: 99 }), cand({ id: "y" }), cand({ id: "z", value: "+13055550100" })], [co()]);
    expect(v.get("y")).toMatchObject({ decision: "apply" });
    expect(v.get("x")).toMatchObject({ decision: "rejected", why: "duplicate", reason: expect.stringMatching(/ y /) });
    expect(v.get("z")).toMatchObject({ decision: "rejected", why: "duplicate" });
  });
  it("two different values for one blank field: one applied, the other waits", () => {
    const v = run([cand({ id: "p", score: 90 }), cand({ id: "q", value: "+1 305 555 0199", score: 70 })], [co()]);
    expect(v.get("p")).toMatchObject({ decision: "apply" });
    expect(v.get("q")).toMatchObject({ decision: "queued", why: expect.stringMatching(/applied first/) });
  });
});
