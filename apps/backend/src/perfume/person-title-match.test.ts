import { ownPageProofAnswer } from "./own-page-proof.fake.js";
import { describe, expect, it } from "vitest";
import { closeName, matchTitle, TITLE_BUCKET } from "./person-title-match.js";
import { judge, NO_PERSON, type DrainCand, type DrainCompany } from "./drain-queue.service.js";
import { createPersonFromQueue, decideQueueCandidate, QueueDecideError } from "./research-ledger.service.js";

// ROUND 179.9 — a queued title says which person on file it was meant for, or the ambiguity. It is never applied by this.
const P = (id: string, name: string | null, title: string | null = null) => ({ id, name, title });
const ROSTER = [P("p1", "José Pérez", "Purchasing Manager"), P("p2", "Ana Ruiz Lopez"), P("p3", "Luis Mora"), P("p4", "Luis Mora"), P("p5", null)];

describe("matchTitle", () => {
  it("names the one person", () => {
    expect(matchTitle("Ana Ruiz Lopez — Owner", ROSTER)).toMatchObject({ status: "title_blank", person_id: "p2", title: "Owner", reason: expect.stringContaining("Ana Ruiz Lopez") });
    expect(matchTitle("Jose Perez — purchasing manager", ROSTER)).toMatchObject({ status: "title_same", person_id: "p1" });
    expect(matchTitle("José Pérez — CEO", ROSTER)).toMatchObject({ status: "title_differs", person_id: "p1", reason: expect.stringContaining('on file "Purchasing Manager"') });
  });
  it("names the ambiguity and picks nobody", () => {
    expect(matchTitle("Luis Mora — CEO", ROSTER)).toMatchObject({ status: "several_same_name", person_id: null });
    expect(matchTitle("Ana Ruiz — CEO", ROSTER)).toMatchObject({ status: "close_name", person_id: null, people: ["Ana Ruiz Lopez"] });
    expect(matchTitle("Eva Gil — CEO", ROSTER)).toMatchObject({ status: "name_not_on_file", person_id: null });
    expect(matchTitle("General Manager", ROSTER)).toMatchObject({ status: "names_no_person", names: null, person_id: null, reason: expect.stringContaining("José Pérez") });
    expect(matchTitle("Eva Gil — CEO", [])).toMatchObject({ status: "company_no_people" });
  });
  it("one person on file does not make a bare title theirs; one shared word is not a close name", () => {
    expect(matchTitle("CEO", [P("p1", "Eva Gil")])).toMatchObject({ status: "names_no_person", person_id: null });
    expect(closeName("Ana", "Ana Ruiz")).toBe(false);
  });
});

const co = (roster: ReturnType<typeof P>[]): DrainCompany => ({ id: "c1", archived: false, merged: false, name: "Acme Perfumes", legal_name: null, website: "https://acme.com",
  domain: null, fields: {}, people: roster.length, roster });
const cand = (o: Partial<DrainCand>): DrainCand => ({ id: "t1", company_id: "c1", person_id: null, kind: "person_title", value: "Ana Ruiz Lopez — Owner", source_type: "own_site",
  source_url: "https://acme.com/team", score: 1, found_at: "2026-12-01", ...o });
const run = (cs: DrainCand[], c: DrainCompany) => judge(cs, new Map([["c1", c]]));

describe("the drain", () => {
  it("every match stays queued, even a blank title with own evidence", () => {
    for (const value of ["Ana Ruiz Lopez — Owner", "Luis Mora — CEO", "CEO"]) {
      const v = run([cand({ value })], co(ROSTER)).get("t1")!;
      expect(v.decision).toBe("queued");
      expect((v as { why: string }).why).not.toBe(NO_PERSON);
      expect(Object.values(TITLE_BUCKET)).toContain((v as { why: string }).why);
    }
  });
  it("a created person takes only a title that names them", () => {
    const n = cand({ id: "n1", kind: "person_name", value: "Maria Lopez" });
    expect(run([n, cand({ value: "Maria López — Buyer" })], co([])).get("n1")).toMatchObject({ decision: "create", title_id: "t1" });
    expect(run([n, cand({ value: "Eva Gil — Buyer" })], co([])).get("n1")).toMatchObject({ decision: "create", title_id: null });
    expect(run([n, cand({ value: "Eva Gil — Buyer" }), cand({ id: "t2", value: "CEO" })], co([])).get("n1")).toMatchObject({ decision: "create", title_id: null });
  });
});

describe("the write path", () => {
  const fake = (rows: unknown[], person: unknown) => {
    const writes: unknown[][] = [];
    const query = async (s: string, p: unknown[]) => {
      const proof = ownPageProofAnswer(s, "acme.com"); if (proof) return proof;
      if (/FROM perfume\.research_candidates/.test(s)) return { rows };
      if (/^SELECT name, title, company_id::text FROM perfume\.contact_people/.test(s)) return { rows: [person] };
      writes.push([s, p]); throw new Error("stop");
    };
    return { c: { query } as never, writes };
  };
  const row = { id: "t1", company_id: "c1", person_id: "p1", kind: "person_title", value: "Eva Gil — Buyer", decision: "queued", source_type: "own_site", source_url: "https://acme.com/team" };
  it("a title that names another person is refused, nothing written", async () => {
    const f = fake([row], { name: "Ana Ruiz", title: null, company_id: "c1" });
    expect(await decideQueueCandidate(f.c, "u", "t1", { decision: "applied" } as never).catch((e) => e)).toBeInstanceOf(QueueDecideError);
    const g = fake([{ ...row, person_id: null }, { ...row, id: "n1", person_id: null, kind: "person_name", value: "Ana Ruiz" }], null);
    expect(await createPersonFromQueue(g.c, "u", "n1", "t1", "r").catch((e) => e)).toBeInstanceOf(QueueDecideError);
    expect([...f.writes, ...g.writes]).toEqual([]);
  });
  it("the title on file is compared with the title part, not the whole text", async () => {
    const f = fake([row], { name: "Eva Gil", title: "CEO", company_id: "c1" });
    expect(await decideQueueCandidate(f.c, "u", "t1", { decision: "applied" } as never).catch((e) => e)).toMatchObject({ code: "field_not_blank", on_file: "CEO" });
  });
});
