import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { judge, type DrainCompany } from "./drain-queue.service.js";
import { fillFromMail } from "./mail-fill.service.js";
import { loadOurIdentity, ourOwnRefusal, type OurIdentity } from "./our-identity.service.js";
import { engineFillBlank, ENGINE_ACTOR } from "./research-engine.service.js";
import { decideQueueCandidate, QueueDecideError } from "./research-ledger.service.js";

// ROUND 180.3c — (956) 725-5557 is our own line; it is on file as the main phone of two counterparties.
const OURS: OurIdentity = { phones: ["(956) 725-5557"], emails: [], domains: ["ours-example.com"] };
const SETTINGS = /SELECT rules->'our_identity' AS v FROM perfume\.settings WHERE id = 1/;

describe("ourOwnRefusal — the identity comes from config, the rule from contact-match.rules.ts", () => {
  it("THE REGRESSION: our line in any format is refused for a counterparty", () => {
    for (const v of ["(956) 725-5557", "+1 956 725 5557", "+52 956 725 5557", "9567255557"]) expect(ourOwnRefusal("phone", v, OURS)).toMatch(/our own phone/);
  });
  it("our domain as a website is refused; their values pass; unpoliced kinds pass", () => {
    expect(ourOwnRefusal("website", "https://www.ours-example.com/contact", OURS)).toMatch(/our own/);
    expect(ourOwnRefusal("phone", "(305) 633-6650", OURS)).toBeNull();
    expect(ourOwnRefusal("website", "https://theirs.com", OURS)).toBeNull();
    expect(ourOwnRefusal("address", "(956) 725-5557", OURS)).toBeNull();
  });
  it("no identity on file refuses nothing", () => expect(ourOwnRefusal("phone", "(956) 725-5557", {})).toBeNull());
  it("loadOurIdentity reads perfume.settings rules -> our_identity, and nothing when it is absent", async () => {
    const db = (v: unknown) => ({ query: async (s: string) => (SETTINGS.test(s) ? { rows: [{ v }] } : { rows: [] }) }) as never;
    expect(await loadOurIdentity(db({ phones: ["(956) 725-5557", 7], domains: ["ours-example.com"] }))).toEqual({ phones: ["(956) 725-5557"], emails: [], domains: ["ours-example.com"] });
    expect(ourOwnRefusal("phone", "9567255557", await loadOurIdentity(db(null)))).toBeNull();
  });
});

/** One counterparty and one queued phone that is our own line. */
function db(over: Record<string, unknown> = {}) {
  const writes: string[] = [];
  const cand = { id: "k1", company_id: "c1", person_id: null, kind: "phone", value: "(956) 725-5557", decision: "queued", score: 95, found_by: ENGINE_ACTOR,
    source_type: "registry", source_url: "https://registry.example/x", ...over };
  const query = async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, " ").trim();
    if (SETTINGS.test(s)) return { rows: [{ v: OURS }], rowCount: 1 };
    if (/FROM perfume\.research_candidates WHERE id = \$1::uuid FOR UPDATE/.test(s)) return { rows: [cand], rowCount: 1 };
    if (/^SELECT co\.id::text AS id|FROM perfume\.contact_people p JOIN|WHERE p\.email = ANY/.test(s)) return { rows: [{ id: "c1" }], rowCount: 1 };
    if (/^SELECT address, city, state, zip, country, phone, website FROM perfume\.contact_companies/.test(s)) return { rows: [{}], rowCount: 1 };
    writes.push(`${s} ${JSON.stringify(params)}`);
    return { rows: [], rowCount: 1 };
  };
  return { c: { query } as never, writes };
}

describe("every write path asks it", () => {
  it("the owner's Apply: refused our_own_value even with overwrite, nothing written", async () => {
    const f = db({ found_by: "cc2" });
    const e = await decideQueueCandidate(f.c, "u", "k1", { decision: "applied", overwrite: true }).catch((x) => x);
    expect(e).toBeInstanceOf(QueueDecideError);
    expect((e as QueueDecideError).code).toBe("our_own_value");
    expect(f.writes).toEqual([]);
  });
  it("the engine's fill-blank: rejected with the reason, the company untouched", async () => {
    const f = db();
    const out = await engineFillBlank(f.c, "u", "k1");
    expect(out).toMatchObject({ decision: "rejected", wrote: false });
    expect(f.writes.filter((w) => /contact_companies/.test(w))).toEqual([]);
    expect(f.writes.some((w) => /UPDATE perfume\.research_candidates SET decision/.test(w) && /our own phone/.test(w))).toBe(true);
  });
  it("the drain: rejected as ours, never applied", () => {
    const co: DrainCompany = { id: "c1", archived: false, merged: false, name: "Counterparty", legal_name: null, website: null, domain: null, fields: { phone: null } };
    const c = { id: "k1", company_id: "c1", person_id: null, kind: "phone", value: "956.725.5557", source_type: "own_site", source_url: "u", score: 95, found_at: null };
    expect(judge([c], new Map([["c1", co]]), new Map(), OURS).get("k1")).toMatchObject({ decision: "rejected", why: "ours" });
    expect(judge([c], new Map([["c1", co]])).get("k1")).not.toMatchObject({ why: "ours" });
  });
  it("mail-fill: our line read in the thread is counted, never written", async () => {
    const f = db();
    const t = await fillFromMail(f.c, "u", [{ emails: ["a@theirs.com"], phone: "(956) 725-5557", how: "Email signature", evidence: "Tel (956) 725-5557" }]);
    expect(t).toMatchObject({ ours: 1, phone: 0 });
    expect(f.writes.filter((w) => /UPDATE perfume\.contact_companies/.test(w))).toEqual([]);
  });
  it("source check: no identity value in the rules module or the service; each path asks", () => {
    const src = (f: string) => fs.readFileSync(new URL(f, import.meta.url), "utf8");
    for (const f of ["./contact-match.rules.ts", "./our-identity.service.ts"]) expect(src(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")).not.toMatch(/\d{3}\D{0,2}\d{3}\D?\d{4}|tioperfumes/i);
    expect(src("./research-ledger.service.ts")).toMatch(/await ourOwnRefusalFor\(c, cand\.kind, cand\.value\)/);
    expect(src("./research-engine.service.ts")).toMatch(/await ourOwnRefusalFor\(c, cand\.kind, cand\.value\)/);
    expect(src("./drain-queue.service.ts")).toMatch(/judge\(cands, companies, people, await loadOurIdentity\(c\)\)/);
    expect(src("./mail-fill.service.ts")).toMatch(/!oursPhone/);
  });
});
