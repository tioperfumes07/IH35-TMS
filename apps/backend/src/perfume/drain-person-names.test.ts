import { ownPageProofAnswer } from "./own-page-proof.fake.js";
import { describe, expect, it } from "vitest";
import { AUTO_KINDS, AUTO_SOURCES, applyBlocker, judge, personNameRefusal, type DrainCand, type DrainCompany, type DrainPerson } from "./drain-queue.service.js";
import { decideQueueCandidate, QueueDecideError } from "./research-ledger.service.js";

// ROUND 179.5 — person_name, person_title, zip, google_place_id, maps_uri join AUTO_KINDS; every other condition unchanged.
const co = (over: Partial<DrainCompany> = {}): DrainCompany => ({ id: "c1", archived: false, merged: false, name: "Acme Perfumes", legal_name: null,
  website: "https://www.acme.com", domain: null, fields: { zip: null, google_place_id: null, maps_uri: null, website: "https://www.acme.com" }, ...over });
const cand = (over: Partial<DrainCand> = {}): DrainCand => ({ id: "k1", company_id: "c1", person_id: "p1", kind: "person_name", value: "Maria Lopez",
  source_type: "own_site", source_url: "https://acme.com/team", score: 80, found_at: "2026-12-01", ...over });
const per = (over: Partial<DrainPerson> = {}): DrainPerson => ({ id: "p1", company_id: "c1", name: null, title: null, ...over });
const run = (cs: DrainCand[], p: DrainPerson[] = [per()], cos: DrainCompany[] = [co()]) =>
  judge(cs, new Map(cos.map((c) => [c.id, c])), new Map(p.map((x) => [x.id, x])));

describe("AUTO_KINDS 179.5", () => {
  it("adds exactly the five kinds; sources: no owner_mail", () => {
    for (const k of ["person_name", "person_title", "zip", "google_place_id", "maps_uri"]) expect(AUTO_KINDS.has(k)).toBe(true);
    expect([...AUTO_SOURCES].sort()).toEqual(["google_place", "linkedin", "own_site", "own_social", "registry"]); // 179.6 adds google_place; owner_mail never
  });
});

describe("person_name / person_title: onto the named person's BLANK field only", () => {
  it("a real name onto a nameless person -> apply", () => {
    expect(run([cand()]).get("k1")).toMatchObject({ decision: "apply" });
  });
  it("person already named -> never overwritten; same name -> rejected same", () => {
    expect(run([cand()], [per({ name: "Ana Ruiz" })]).get("k1")).toMatchObject({ decision: "queued", why: expect.stringMatching(/never overwritten/) });
    expect(run([cand()], [per({ name: "MARIA LOPEZ" })]).get("k1")).toMatchObject({ decision: "rejected", why: "same" });
  });
  it("no person_id, archived/unknown person, or a person at another company -> queued", () => {
    expect(run([cand({ person_id: null })]).get("k1")).toMatchObject({ decision: "queued", why: expect.stringMatching(/no person on file/) });
    expect(run([cand()], []).get("k1")).toMatchObject({ decision: "queued" });
    expect(run([cand()], [per({ company_id: "c9" })]).get("k1")).toMatchObject({ decision: "queued" });
  });
  it("a title fills a blank title only", () => {
    expect(run([cand({ kind: "person_title", value: "Purchasing Manager" })]).get("k1")).toMatchObject({ decision: "apply" });
    expect(run([cand({ kind: "person_title", value: "Purchasing Manager" })], [per({ title: "CEO" })]).get("k1")).toMatchObject({ decision: "queued" });
  });
  it("own source and own-domain evidence still required", () => {
    expect(run([cand({ source_type: "owner_mail" })]).get("k1")).toMatchObject({ decision: "queued" });
    expect(run([cand({ source_url: "https://linkedin.com/in/maria" , source_type: "linkedin" })]).get("k1")).toMatchObject({ decision: "queued" });
    expect(run([cand({ source_url: null })]).get("k1")).toMatchObject({ decision: "queued" });
  });
  it("two names for one person: only one applies", () => {
    const v = run([cand({ id: "a", score: 90 }), cand({ id: "b", value: "Ana Ruiz", score: 50 })]);
    expect(v.get("a")).toMatchObject({ decision: "apply" });
    expect(v.get("b")?.decision).not.toBe("apply");
  });
  it("two names for two people at one company: both apply", () => {
    const v = run([cand({ id: "a" }), cand({ id: "b", person_id: "p2", value: "Ana Ruiz" })], [per(), per({ id: "p2" })]);
    expect(v.get("a")).toMatchObject({ decision: "apply" });
    expect(v.get("b")).toMatchObject({ decision: "apply" });
  });
});

describe("178.3 department stoplist: rejected with the reason, never applied", () => {
  for (const [name, re] of [["Ventas", /department/], ["Compras Dir", /department/], ["Info Office", /department/], ["Acme Perfumes", /company's own name/],
    ["Maria Acme", /word of the company/], ["Atencion Clientes", /department/]] as const) {
    it(`"${name}" -> rejected stoplist`, () => {
      const v = run([cand({ value: name })]).get("k1")!;
      expect(v).toMatchObject({ decision: "rejected", why: "stoplist" });
      expect((v as { reason: string }).reason).toMatch(re);
    });
  }
  it("a person name is checked even when the person is already named (never applied either way)", () => {
    expect(run([cand({ value: "Ventas" })], [per({ name: "Ana Ruiz" })]).get("k1")).toMatchObject({ decision: "rejected", why: "stoplist" });
  });
  it("real names pass; titles are not run through the name stoplist", () => {
    expect(personNameRefusal("José Ángel García", co())).toBeNull();
    expect(run([cand({ kind: "person_title", value: "Gerente de Compras" })]).get("k1")).toMatchObject({ decision: "apply" });
  });
});

describe("zip / google_place_id / maps_uri: company fields, blank only", () => {
  it("blank -> apply; filled -> never overwritten", () => {
    expect(run([cand({ kind: "zip", value: "78041", person_id: null })]).get("k1")).toMatchObject({ decision: "apply" });
    expect(run([cand({ kind: "zip", value: "78041", person_id: null })], [], [co({ fields: { zip: "78045" } })]).get("k1"))
      .toMatchObject({ decision: "queued", why: expect.stringMatching(/never overwritten/) });
    expect(applyBlocker(cand({ kind: "google_place_id", value: "ChIJabcdefghij", person_id: null }), co())).toBeNull();
    expect(applyBlocker(cand({ kind: "maps_uri", value: "https://maps.google.com/?cid=1", person_id: null }), co({ fields: { maps_uri: "https://maps.google.com/?cid=2" } })))
      .toMatch(/never overwritten/);
  });
});

describe("decideQueueCandidate person branch (the write path the drain uses)", () => {
  const fake = (person: { name: string | null; title: string | null; company_id: string } | null) => {
    const writes: string[] = [];
    const query = async (s: string) => {
      const proof = ownPageProofAnswer(s, "acme.com"); if (proof) return proof;
      if (/FROM perfume\.research_candidates WHERE id = \$1::uuid FOR UPDATE/.test(s))
        return { rows: [{ id: "k1", company_id: "c1", person_id: "p1", kind: "person_name", value: "Maria Lopez", decision: "queued", source_type: "own_site", source_url: "https://acme.com/team" }] };
      if (/FROM perfume\.contact_people WHERE id = \$1::uuid AND archived_at IS NULL FOR UPDATE/.test(s)) return { rows: person ? [person] : [] };
      writes.push(s.slice(0, 60));
      throw new Error("stop: write attempted");
    };
    return { c: { query } as never, writes };
  };
  it("a named person is refused field_not_blank even with overwrite, nothing written", async () => {
    const f = fake({ name: "Ana Ruiz", title: null, company_id: "c1" });
    const err = await decideQueueCandidate(f.c, "u", "k1", { decision: "applied", overwrite: true } as never).catch((e) => e);
    expect(err).toBeInstanceOf(QueueDecideError);
    expect((err as QueueDecideError).code).toBe("field_not_blank");
    expect(f.writes).toEqual([]);
  });
  it("no person / a person at another company -> not_applicable, nothing written", async () => {
    for (const p of [null, { name: null, title: null, company_id: "c9" }]) {
      const f = fake(p);
      const err = await decideQueueCandidate(f.c, "u", "k1", { decision: "applied" } as never).catch((e) => e);
      expect((err as QueueDecideError).code).toBe("not_applicable");
      expect(f.writes).toEqual([]);
    }
  });
});
