import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { NOT_OUR_PAGE, judge, type DrainCompany } from "./drain-queue.service.js";
import { engineFillBlank, ENGINE_ACTOR } from "./research-engine.service.js";
import { ownPageRefusal, type PageOwner } from "./own-page-gate.service.js";
import { decideQueueCandidate, QueueDecideError } from "./research-ledger.service.js";

// ROUND 180.3b — Miami Perfume (30140) took Best Perfumes Miami's (10675) address and ZIP from bestperfumesmiami.com.
const MIAMI: PageOwner = { name: "Miami Perfume", legal_name: null, emails: ["office@miamiperfume.net", "sales@miamiperfume.net"], page_names: [] };
const BEST = { source_type: "own_site", source_url: "https://bestperfumesmiami.com/pages/about" };

describe("ownPageRefusal — the page must be the company's", () => {
  it("THE REGRESSION: another company's site is refused, naming both domains", () => {
    expect(ownPageRefusal(BEST, MIAMI)).toMatch(/bestperfumesmiami\.com.*miamiperfume\.net/);
  });
  it("a page on one of its own e-mail domains is the company's", () => {
    expect(ownPageRefusal({ source_type: "own_site", source_url: "https://www.miamiperfume.net/contact" }, MIAMI)).toBeNull();
  });
  it("its own name read on that same page proves it; a longer name that merely contains it does not", () => {
    const co = (value: string, url = BEST.source_url): PageOwner => ({ name: "Perfumes Miami", legal_name: null, emails: [], page_names: [{ value, source_type: "own_site", source_url: url }] });
    expect(ownPageRefusal(BEST, co("Perfumes Miami"))).toBeNull();
    expect(ownPageRefusal(BEST, co("PERFUMES MIAMI, LLC"))).toBeNull();
    expect(ownPageRefusal(BEST, co("Best Perfumes Miami"))).not.toBeNull();
    expect(ownPageRefusal(BEST, co("Perfumes Miami", "https://othersite.com/"))).not.toBeNull();
  });
  it("a social page is one address, not the whole of facebook.com", () => {
    const fb = (u: string) => ({ source_type: "own_social", source_url: u });
    const co: PageOwner = { name: "Acme Lux", legal_name: null, emails: [], page_names: [{ value: "Acme Lux", ...fb("https://facebook.com/acmelux") }] };
    expect(ownPageRefusal(fb("https://facebook.com/acmelux"), co)).toBeNull();
    expect(ownPageRefusal(fb("https://facebook.com/someoneelse"), co)).not.toBeNull();
  });
  it("other sources are not this rule's to judge", () => {
    for (const s of ["registry", "linkedin", "owner_mail", "google_place", "numbering_plan"]) expect(ownPageRefusal({ ...BEST, source_type: s }, MIAMI)).toBeNull();
  });
});

/** One company, Miami Perfume, and one queued own_site address read on Best Perfumes Miami's site. */
function db(over: Record<string, unknown> = {}) {
  const writes: string[] = [];
  const cand = { id: "k1", company_id: "c1", person_id: null, kind: "address", value: "2410 NW 20th St", decision: "queued", score: 90, found_by: ENGINE_ACTOR, ...BEST, ...over };
  const query = async (sql: string) => {
    const s = sql.replace(/\s+/g, " ").trim();
    if (/FROM perfume\.research_candidates WHERE id = \$1::uuid FOR UPDATE/.test(s)) return { rows: [cand], rowCount: 1 };
    if (/CROSS JOIN LATERAL unnest/.test(s)) return { rows: [{ company_id: "c1", emails: MIAMI.emails }], rowCount: 1 };
    if (/kind = 'company_name' AND source_type IN/.test(s)) return { rows: [], rowCount: 0 };
    if (/^SELECT name, legal_name FROM perfume\.contact_companies WHERE id/.test(s)) return { rows: [{ name: MIAMI.name, legal_name: null }], rowCount: 1 };
    if (/AS on_file FROM/.test(s)) return { rows: [{ on_file: null }], rowCount: 1 };
    writes.push(s);
    return { rows: [], rowCount: 1 };
  };
  return { c: { query } as never, writes };
}

describe("every write path asks it", () => {
  it("the owner's Apply: refused site_not_proven, nothing written to the company", async () => {
    const f = db({ found_by: "cc2" });
    const e = await decideQueueCandidate(f.c, "u", "k1", { decision: "applied" }).catch((x) => x);
    expect(e).toBeInstanceOf(QueueDecideError);
    expect((e as QueueDecideError).code).toBe("site_not_proven");
    expect(f.writes).toEqual([]);
  });
  it("the owner's yes (page_confirmed) passes the gate to the one apply path", async () => {
    const f = db({ found_by: "cc2" });
    const err = await decideQueueCandidate(f.c, "u", "k1", { decision: "applied", page_confirmed: true }).catch((x) => x);
    expect((err as QueueDecideError | undefined)?.code).not.toBe("site_not_proven");   // past the gate: the details editor is reached
    expect(f.writes.some((w) => /^SELECT phone, other_phones/.test(w))).toBe(true);
  });
  it("the engine's fill-blank: left queued with the reason, the company untouched", async () => {
    const f = db();
    const out = await engineFillBlank(f.c, "u", "k1");
    expect(out).toMatchObject({ decision: "queued", wrote: false });
    expect(out.reason).toMatch(/not this company's page/);
    expect(f.writes.filter((w) => /perfume\.contact_companies/.test(w))).toEqual([]);
  });
  it("the drain: an own-domain URL by the website field is not enough when the page is not proven", () => {
    const co: DrainCompany = { id: "c1", archived: false, merged: false, name: MIAMI.name, legal_name: null, website: "https://bestperfumesmiami.com", domain: null,
      fields: { address: null }, proof: { emails: MIAMI.emails, page_names: [] } };
    const v = judge([{ id: "k1", company_id: "c1", kind: "address", value: "2410 NW 20th St", score: 90, found_at: null, ...BEST }], new Map([["c1", co]]));
    expect(v.get("k1")).toEqual({ decision: "queued", why: NOT_OUR_PAGE });
    expect(judge([{ id: "k1", company_id: "c1", kind: "address", value: "x", score: 90, found_at: null, ...BEST }],
      new Map([["c1", { ...co, proof: { emails: ["a@bestperfumesmiami.com"], page_names: [] } }]])).get("k1")).toMatchObject({ decision: "apply" });
  });
  it("source check: each write path calls the gate, and the drain loads the proof", () => {
    const src = (f: string) => fs.readFileSync(new URL(f, import.meta.url), "utf8");
    const ledger = src("./research-ledger.service.ts"), engine = src("./research-engine.service.ts"), drain = src("./drain-queue.service.ts");
    expect((ledger.match(/await ownPageRefusalFor\(c, /g) ?? []).length).toBe(2);          // decideQueueCandidate + createPersonFromQueue
    expect((engine.match(/await ownPageRefusalFor\(c, cand\)/g) ?? []).length).toBe(2);   // engineFillBlank + engineAddPerson
    expect(drain).toMatch(/co\.proof && ownPageRefusal\(/);
    expect(drain).toMatch(/await loadPageProof\(c, ids\)/);
    expect(drain).not.toMatch(/page_confirmed/);                                          // only the owner's card sends the yes
  });
});
