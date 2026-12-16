import { describe, expect, it } from "vitest";
import { applyBlocker, judge, type DrainCand, type DrainCompany, type DrainPerson } from "./drain-queue.service.js";
import { createPersonFromQueue, QueueDecideError } from "./research-ledger.service.js";

// ROUND 179.6 — (a) a found name on a company with NO people creates the person; (b) google_place values need the company's listing.
const co = (over: Partial<DrainCompany> = {}): DrainCompany => ({ id: "c1", archived: false, merged: false, name: "Acme Perfumes", legal_name: null,
  website: "https://www.acme.com", domain: null, fields: { phone: null, zip: null, google_place_id: null, maps_uri: null, website: "https://www.acme.com" },
  people: 0, ...over });
const cand = (over: Partial<DrainCand> = {}): DrainCand => ({ id: "n1", company_id: "c1", person_id: null, kind: "person_name", value: "Maria Lopez",
  source_type: "own_site", source_url: "https://acme.com/team", score: 80, found_at: "2026-12-01", ...over });
const run = (cs: DrainCand[], cos: DrainCompany[] = [co()], ps: DrainPerson[] = []) =>
  judge(cs, new Map(cos.map((c) => [c.id, c])), new Map(ps.map((p) => [p.id, p])));

describe("a. create the person on a company with no people", () => {
  it("one own-evidence name -> create, with the company's one title", () => {
    const v = run([cand(), cand({ id: "t1", kind: "person_title", value: "Gerente de Compras" })]);
    expect(v.get("n1")).toMatchObject({ decision: "create", title_id: "t1" });
    expect(v.get("t1")).toMatchObject({ decision: "with_person", name_id: "n1" });
  });
  it("no title -> create without one; two different titles -> no title, both wait", () => {
    expect(run([cand()]).get("n1")).toMatchObject({ decision: "create", title_id: null });
    const v = run([cand(), cand({ id: "t1", kind: "person_title", value: "CEO" }), cand({ id: "t2", kind: "person_title", value: "Buyer" })]);
    expect(v.get("n1")).toMatchObject({ decision: "create", title_id: null });
    expect(v.get("t1")?.decision).toBe("queued");
    expect(v.get("t2")?.decision).toBe("queued");
  });
  it("two different names compete -> neither, both wait 'two names compete'", () => {
    const v = run([cand(), cand({ id: "n2", value: "Ana Ruiz" })]);
    for (const id of ["n1", "n2"]) expect(v.get(id)).toMatchObject({ decision: "queued", why: expect.stringMatching(/two names compete/) });
  });
  it("the same name twice -> one person (the duplicate is rejected)", () => {
    const v = run([cand(), cand({ id: "n2", value: "MARIA  LOPEZ" })]);
    expect([v.get("n1")?.decision, v.get("n2")?.decision].sort()).toEqual(["create", "rejected"]);
  });
  it("a company that already has a person, or whose people were not counted, is untouched", () => {
    expect(run([cand()], [co({ people: 1 })]).get("n1")).toMatchObject({ decision: "queued", why: expect.stringMatching(/no person on file/) });
    expect(run([cand()], [co({ people: undefined })]).get("n1")?.decision).toBe("queued");
  });
  it("own evidence required: other source, no url, url off the own domain, google_place -> no person", () => {
    for (const o of [{ source_type: "directory" }, { source_url: null }, { source_url: "https://yelp.com/acme" },
      { source_type: "google_place", source_url: "https://maps.google.com/?cid=1" }, { source_type: "owner_mail" }] as Partial<DrainCand>[])
      expect(run([cand(o)]).get("n1")?.decision).toBe("queued");
  });
  it("178.3 stoplist still rejects: a department never becomes a person", () => {
    for (const name of ["Ventas", "Compras Dir", "Acme Perfumes", "Info Office"])
      expect(run([cand({ value: name })]).get("n1")).toMatchObject({ decision: "rejected", why: "stoplist" });
  });
  it("a stoplisted name does not make a real name 'compete'", () => {
    const v = run([cand(), cand({ id: "n2", value: "Ventas" })]);
    expect(v.get("n1")?.decision).toBe("create");
    expect(v.get("n2")).toMatchObject({ decision: "rejected", why: "stoplist" });
  });
});

describe("b. google_place needs the company's listing", () => {
  const g = (over: Partial<DrainCand> = {}) => cand({ id: "g1", kind: "phone", value: "+1 956 555 0100", source_type: "google_place",
    source_url: "https://maps.google.com/?cid=123", person_id: null, ...over });
  it("no place id / maps link on file and none applied -> waits", () => {
    expect(run([g()]).get("g1")).toMatchObject({ decision: "queued", why: expect.stringMatching(/no Google place id or maps link/) });
  });
  it("place id or maps link on file -> applies without the own-domain host test", () => {
    expect(run([g()], [co({ fields: { phone: null, google_place_id: "ChIJabcdefghij" } })]).get("g1")?.decision).toBe("apply");
    expect(run([g()], [co({ website: null, fields: { phone: null, maps_uri: "https://maps.google.com/?cid=123" } })]).get("g1")?.decision).toBe("apply");
  });
  it("the listing id applied in the same run carries the company's other Google values", () => {
    const v = run([g(), g({ id: "g2", kind: "google_place_id", value: "ChIJabcdefghij" })]);
    expect(v.get("g2")?.decision).toBe("apply");
    expect(v.get("g1")?.decision).toBe("apply");
  });
  it("the listing id itself needs only evidence_url", () => {
    expect(applyBlocker(g({ kind: "maps_uri", value: "https://maps.google.com/?cid=123" }), co(), undefined, false)).toBeNull();
    expect(applyBlocker(g({ kind: "maps_uri", value: "https://maps.google.com/?cid=123", source_url: null }), co(), undefined, false)).toBe("no evidence_url");
  });
  it("blank field only; own_site keeps the own-domain test", () => {
    expect(applyBlocker(g(), co({ fields: { phone: "+1 111", google_place_id: "ChIJabcdefghij" } }))).toMatch(/never overwritten/);
    expect(applyBlocker(cand({ kind: "phone", source_url: "https://maps.google.com/?cid=1" }), co({ fields: { phone: null, google_place_id: "ChIJabcdefghij" } })))
      .toMatch(/not on the company's own domain/);
  });
});

describe("createPersonFromQueue (owner path) re-checks under the lock", () => {
  const fake = (rows: Array<Record<string, unknown>>, people: number) => {
    const writes: string[] = [];
    const query = async (s: string) => {
      if (/FROM perfume\.research_candidates\s+WHERE id = ANY/.test(s)) return { rows };
      if (/FROM perfume\.contact_companies WHERE id = \$1::uuid AND archived_at IS NULL FOR UPDATE/.test(s)) return { rows: [{ "?column?": 1 }] };
      if (/count\(\*\)::int AS n FROM perfume\.contact_people/.test(s)) return { rows: [{ n: people }] };
      writes.push(s.slice(0, 60)); throw new Error("stop: write attempted");
    };
    return { c: { query } as never, writes };
  };
  const nm = { id: "n1", company_id: "c1", person_id: null, kind: "person_name", value: "Maria Lopez", decision: "queued", source_url: "https://acme.com/team" };
  it("the company already has a person -> field_not_blank, nothing written", async () => {
    const f = fake([nm], 1);
    const e = await createPersonFromQueue(f.c, "u", "n1", null, "r").catch((x) => x);
    expect(e).toBeInstanceOf(QueueDecideError); expect((e as QueueDecideError).code).toBe("field_not_blank"); expect(f.writes).toEqual([]);
  });
  it("a name tied to a person, a decided name, or a title of another company -> refused, nothing written", async () => {
    for (const [rows, tid] of [[[{ ...nm, person_id: "p1" }], null], [[{ ...nm, decision: "applied" }], null],
      [[nm, { ...nm, id: "t1", kind: "person_title", company_id: "c9" }], "t1"]] as const) {
      const f = fake(rows as never, 0);
      const e = await createPersonFromQueue(f.c, "u", "n1", tid, "r").catch((x) => x);
      expect(e).toBeInstanceOf(QueueDecideError); expect(f.writes).toEqual([]);
    }
  });
});
