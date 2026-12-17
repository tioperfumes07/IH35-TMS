import { describe, expect, it } from "vitest";
import { findDoubleCodes, homeOf, oneAnswer, storedCode, toCandidate, type PhoneList } from "./double-country-code.service.js";
import { judge, PLAN_QUESTION, type DrainCompany } from "./drain-queue.service.js";
import { isWritten } from "./research-reconcile.service.js";
import { candidateSchema, decideQueueCandidate, insertCandidates, redecideQueue } from "./research-ledger.service.js";

const A = "00000000-0000-4000-8000-00000000000a", B = "00000000-0000-4000-8000-00000000000b";
const list = (o: Partial<PhoneList>): PhoneList => ({ record_type: "person", record_id: B, name: "Jane Roe", company_id: A, company: "Acme", phones: [], ...o });
const US = { e164: "+13055550100", region: "US", decision: "certain", basis: "numbering plan" } as const;
const MX = { e164: "+525555550100", region: "MX", decision: "certain", basis: "numbering plan" } as const;
const AMB = { e164: null, region: null, decision: "ambiguous", basis: "both plans" } as const;

describe("ROUND 180.3 — one number under two country codes", () => {
  it("reads the code a stored form carries", () => {
    expect(["+1 (305) 555-0100", "+52 305 555 0100", "+5213055550100", "00523055550100", "(305) 555-0100", "+44 020 3555 0100"].map(storedCode))
      .toEqual(["1", "52", "52", "52", null, "440"]);
  });
  it("finds it in one list and across two lists, and names every form", () => {
    const one = findDoubleCodes([list({ phones: ["+1 (305) 555-0100", "+52 305 555 0100"] })]);
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ digits: "3055550100", codes: ["1", "52"] });
    const two = findDoubleCodes([list({ record_type: "company", record_id: A, phones: ["+1 (555) 555-0100"] }), list({ phones: ["+525555550100"] })]);
    expect(two[0]!.holders).toHaveLength(2);
  });
  it("a bare number, the old mobile 521 and a trunk 0 are not a second code", () => {
    expect(findDoubleCodes([list({ phones: ["(305) 555-0100", "+1 305 555 0100"] }), list({ phones: ["+5215555550100", "+52 55 5555 0100"] }),
      list({ phones: ["+44 20 3555 0100", "+44020 3555 0100"] }), list({ phones: ["555-0100", "+1 555-0100"] })])).toEqual([]);
  });
  it("sits on the record holding both forms, else on the one whose code differs from the answer", () => {
    const both = findDoubleCodes([list({ record_type: "company", record_id: A, phones: ["+1 305 555 0100"] }), list({ phones: ["+1 305 555 0100", "+52 305 555 0100"] })])[0]!;
    expect(homeOf(both, US).record_id).toBe(B);
    const split = findDoubleCodes([list({ record_type: "company", record_id: A, phones: ["+1 555 555 0100"] }), list({ phones: ["+525555550100"] })])[0]!;
    expect(homeOf(split, MX).record_id).toBe(A);
    expect(homeOf(split, US).record_id).toBe(B);
  });
  it("two holders in two countries -> ambiguous; one certain holder answers for a silent one", () => {
    expect(oneAnswer([US, MX])).toMatchObject({ decision: "ambiguous", e164: null });
    expect(oneAnswer([AMB, US])).toEqual(US);
    expect(oneAnswer([AMB, AMB]).decision).toBe("ambiguous");
  });
  it("the row: always queued, both stored forms verbatim, the resolved number or the bare digits", () => {
    const g = findDoubleCodes([list({ phones: ["+1 (305) 555-0100", "+52 305 555 0100"] })])[0]!;
    const k = candidateSchema.parse(toCandidate(g, US, g.holders[0]!, "cc3"));
    expect(k).toMatchObject({ kind: "phone", value: "+13055550100", source_type: "numbering_plan", source_url: "libphonenumber:US:numbering plan", found_by: "cc3", decision: "queued", person_id: B });
    expect(k.reason).toContain('"+1 (305) 555-0100" and "+52 305 555 0100"');
    const amb = toCandidate(g, AMB, g.holders[0]!, "cc3");
    expect(amb).toMatchObject({ value: "3055550100", decision: "queued" });
    expect(amb.reason).toMatch(/ambiguous .*the owner must pick/);
  });
  it("stays a question: not closed as 'on file', not drained as same or duplicate", () => {
    const on = { fields: { phone: "+13055550100" }, other_phones: [], people: [] };
    expect(isWritten({ id: "", kind: "phone", value: "+13055550100", source_type: "own_site" }, on)).toBe(true);
    expect(isWritten({ id: "", kind: "phone", value: "+13055550100", source_type: "numbering_plan" }, on)).toBe(false);
    const co: DrainCompany = { id: A, archived: false, merged: false, name: "Acme", legal_name: null, website: null, domain: null, fields: { phone: "+13055550100" } };
    const c = { company_id: A, kind: "phone", value: "+13055550100", source_url: "libphonenumber:US:numbering plan", score: null, found_at: null };
    const v = judge([{ ...c, id: "1", source_type: "numbering_plan" }, { ...c, id: "2", source_type: "numbering_plan" }], new Map([[A, co]]));
    expect([...v.values()]).toEqual([{ decision: "queued", why: PLAN_QUESTION }, { decision: "queued", why: PLAN_QUESTION }]);
  });
  it("insert keeps it queued with its reason although the number is on file; redecide leaves it alone", async () => {
    let stored: Array<{ decision: string; reason: string }> = [];
    const wrote: string[] = [];
    const db = { query: async (sql: string, args: unknown[] = []) => {
      const s = sql.replace(/\s+/g, " ").trim();
      if (/^INSERT INTO perfume\.research_candidates/.test(s)) { stored = JSON.parse(String(args[0])); return { rows: [], rowCount: stored.length }; }
      if (/^(UPDATE|DELETE|INSERT)/.test(s)) { wrote.push(s); return { rows: [], rowCount: 1 }; }
      if (/rc\.decision = 'queued'/.test(s)) return { rows: [{ id: "k1", company_id: A, kind: "phone", value: "+13055550100", reason: "why", source_type: "numbering_plan", archived: false, merged_into: null, target_id: A, on_file: "+13055550100", on_file_name: "Acme" }] };
      if (/FROM perfume\.contact_companies WHERE id = ANY/.test(s)) return { rows: [{ id: A, name: "Acme", phone: "+13055550100", other_phones: [] }] };
      return { rows: [{ id: A }, { id: B }] };
    } } as unknown as Parameters<typeof insertCandidates>[0];
    const g = findDoubleCodes([list({ phones: ["+1 (305) 555-0100", "+52 305 555 0100"] })])[0]!;
    const res = await insertCandidates(db, [candidateSchema.parse(toCandidate(g, US, g.holders[0]!, "cc3"))], "u");
    expect([res.inserted, res.confirmed, stored[0]!.decision]).toEqual([1, undefined, "queued"]);
    expect(stored[0]!.reason).toContain("ROUND 180.3");
    expect(await redecideQueue(db, "u", { dry_run: false })).toMatchObject({ changed: 0, unchanged: 1 });
    expect(wrote).toEqual([]);
  });
  it("a person's number is never applied into the company's phone", async () => {
    const wrote: string[] = [];
    const db = { query: async (sql: string) => { if (/^\s*UPDATE/i.test(sql)) wrote.push(sql);
      return { rows: [{ id: "k1", company_id: A, person_id: B, kind: "phone", value: "+13055550100", decision: "queued", source_type: "numbering_plan" }], rowCount: 1 }; } };
    await expect(decideQueueCandidate(db as unknown as Parameters<typeof decideQueueCandidate>[0], "u", "k1", { decision: "applied" } as Parameters<typeof decideQueueCandidate>[3])).rejects.toMatchObject({ code: "not_applicable" });
    expect(wrote).toEqual([]);
  });
});
