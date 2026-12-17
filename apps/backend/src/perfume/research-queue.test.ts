/** ROUND 136.1 (PR-D): the review queue — list, apply (fill-blank), 409 on a filled field, overwrite keeps the old value, reject → re-open. */
import { ownPageProofAnswer } from "./own-page-proof.fake.js";
import { describe, expect, it } from "vitest";
import { decideQueueCandidate, listQueue, mayWriteField, queueDecideBody, queueListQuery, QueueDecideError } from "./research-ledger.service.js";

const CO = "11111111-1111-4111-8111-111111111111";
const C1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

/** A stand-in database holding one company and one candidate; it answers exactly the statements the queue and the details editor send. */
function fakeDb(company: Record<string, unknown>, cand: Record<string, unknown>) {
  const co: Record<string, unknown> = { id: CO, name: "Rosa Perfumes", phone: null, website: null, address: null, city: null, state: null, country: null,
    facebook: null, instagram: null, linkedin: null, ...company };
  const rc: Record<string, unknown> = { id: C1, company_id: CO, kind: "phone", value: "787-269-2656", decision: "queued", reason: null, decided_by: null,
    source_type: "own_site", source_url: "https://rosa.test/contact", score: 70, found_by: "cc1", found_at: "2026-12-14T04:00:00Z", decided_at: null, ...cand };
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const events: unknown[] = [];
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    const s = sql.replace(/\s+/g, " ").trim();
    const proof = ownPageProofAnswer(s, "rosa.test", params); if (proof) return proof;
    if (/^SELECT count\(\*\)::text AS n FROM perfume\.research_candidates rc/.test(s)) return { rows: [{ n: rc.decision === params[0] ? "1" : "0" }], rowCount: 1 };
    if (/^SELECT rc\.id::text, rc\.company_id::text, co\.name AS company/.test(s))
      return { rows: rc.decision === params[0] ? [{ ...rc, company: co.name, on_file: co[String(rc.kind)] ?? null }] : [], rowCount: 1 };
    if (/^SELECT id::text, company_id::text, person_id::text, kind, value, decision, source_type, source_url FROM perfume\.research_candidates WHERE id = \$1::uuid FOR UPDATE/.test(s))
      return { rows: params[0] === rc.id ? [{ id: rc.id, company_id: rc.company_id, kind: rc.kind, value: rc.value, decision: rc.decision, source_type: rc.source_type, source_url: rc.source_url }] : [], rowCount: 1 };
    if (/^SELECT CASE rc\.kind .* AS on_file FROM perfume\.research_candidates rc JOIN perfume\.contact_companies co/.test(s)) return { rows: [{ on_file: co[String(rc.kind)] ?? null }], rowCount: 1 };
    if (/^SELECT phone, other_phones, website, domain, address/.test(s)) return { rows: [co], rowCount: 1 };
    if (/^UPDATE perfume\.contact_companies SET /.test(s)) {
      const sets = s.slice("UPDATE perfume.contact_companies SET ".length).split(", updated_at")[0]!.split(", ");
      for (const set of sets) { const m = /^(\w+) = \$(\d+)/.exec(set)!; co[m[1]!] = params[Number(m[2]) - 1]; }
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT id::text, kind, value, source_type FROM perfume\.research_candidates WHERE company_id/.test(s)) return { rows: [], rowCount: 0 }; // ROUND 148.1: reconcile on write finds no other queued row
    if (/^INSERT INTO perfume\.lead_events/.test(s)) { events.push(params); return { rows: [], rowCount: 1 }; }
    if (/^UPDATE perfume\.research_candidates SET decision = \$2, reason = \$3, decided_at = now\(\), decided_by = \$4 WHERE id = \$1::uuid/.test(s)) {
      rc.decision = params[1]; rc.reason = params[2]; rc.decided_by = params[3]; return { rows: [], rowCount: 1 };
    }
    throw new Error(`unexpected statement: ${s.slice(0, 120)}`);
  };
  return { db: { query } as never, co, rc, calls, events };
}

describe("research review queue (no database)", () => {
  it("the fill-blank rule: blank is writable, a filled field only with overwrite", () => {
    expect(mayWriteField(null, undefined)).toBe(true);
    expect(mayWriteField("  ", false)).toBe(true);
    expect(mayWriteField("956 555 0100", undefined)).toBe(false);
    expect(mayWriteField("956 555 0100", false)).toBe(false);
    expect(mayWriteField("956 555 0100", true)).toBe(true);
  });

  it("lists the queued candidates with the company name and the value now on file", async () => {
    const { db } = fakeDb({ phone: "956 555 0100" }, {});
    const r = await listQueue(db, queueListQuery.parse({ decision: "queued" }));
    expect(r.total).toBe(1);
    expect(r.rows[0]).toMatchObject({ id: C1, company: "Rosa Perfumes", kind: "phone", value: "787-269-2656", on_file: "956 555 0100", score: 70, can_apply: true });
    expect((await listQueue(db, queueListQuery.parse({ decision: "rejected" }))).rows).toEqual([]);
  });

  it("applied on a blank field writes the value through the details editor and marks the ledger row", async () => {
    const { db, co, rc, events, calls } = fakeDb({}, {});
    const r = await decideQueueCandidate(db, "u1", C1, queueDecideBody.parse({ decision: "applied" }));
    expect(r).toMatchObject({ decision: "applied", wrote: true, replaced: null });
    expect(co.phone).toBe("787-269-2656");
    expect(events).toHaveLength(1); // the same history row PATCH /companies/:id/details writes
    expect(rc).toMatchObject({ decision: "applied", decided_by: "u1" });
    const ledgerWrites = calls.filter((c) => /UPDATE\s+perfume\.research_candidates/.test(c.sql));
    expect(ledgerWrites).toHaveLength(1);
    expect(ledgerWrites[0]!.sql).toMatch(/SET decision = \$2, reason = \$3, decided_at = now\(\), decided_by = \$4/);
  });

  it("applied on a filled field is refused with the value on file, and nothing is written", async () => {
    const { db, co, rc, events } = fakeDb({ phone: "956 555 0100" }, {});
    const err = await decideQueueCandidate(db, "u1", C1, queueDecideBody.parse({ decision: "applied" })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(QueueDecideError);
    expect(err).toMatchObject({ code: "field_not_blank", on_file: "956 555 0100" });
    expect(co.phone).toBe("956 555 0100");
    expect(events).toHaveLength(0);
    expect(rc.decision).toBe("queued");
  });

  it("overwrite replaces the value and keeps the old one in the reason", async () => {
    const { db, co, rc } = fakeDb({ phone: "956 555 0100" }, {});
    const r = await decideQueueCandidate(db, "u1", C1, queueDecideBody.parse({ decision: "applied", overwrite: true, reason: "newer number on their site" }));
    expect(r).toMatchObject({ wrote: true, replaced: "956 555 0100" });
    expect(co.phone).toBe("787-269-2656");
    expect(rc.reason).toBe('newer number on their site · replaced value on file: "956 555 0100"');
  });

  it("the same value already on file is marked applied without a write", async () => {
    const { db, events, rc } = fakeDb({ phone: "787-269-2656" }, {});
    expect(await decideQueueCandidate(db, "u1", C1, queueDecideBody.parse({ decision: "applied" }))).toMatchObject({ wrote: false, replaced: null });
    expect(events).toHaveLength(0);
    expect(rc.decision).toBe("applied");
  });

  it("rejected sets it aside with the reason; re-open returns it to the queue", async () => {
    const { db, rc, co } = fakeDb({}, {});
    await decideQueueCandidate(db, "u1", C1, queueDecideBody.parse({ decision: "rejected", reason: "wrong company" }));
    expect(rc).toMatchObject({ decision: "rejected", reason: "wrong company" });
    expect(co.phone).toBeNull();
    await decideQueueCandidate(db, "u1", C1, queueDecideBody.parse({ decision: "queued" }));
    expect(rc.decision).toBe("queued");
  });

  it("re-open is only for a rejected value; a person or name candidate cannot be applied as a company field", async () => {
    const a = fakeDb({}, {});
    await expect(decideQueueCandidate(a.db, "u1", C1, queueDecideBody.parse({ decision: "queued" }))).rejects.toMatchObject({ code: "bad_state" });
    const b = fakeDb({}, { kind: "person_name", value: "Ana Buyer" });
    await expect(decideQueueCandidate(b.db, "u1", C1, queueDecideBody.parse({ decision: "applied" }))).rejects.toMatchObject({ code: "not_applicable" });
    const c = fakeDb({}, {});
    await expect(decideQueueCandidate(c.db, "u1", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", queueDecideBody.parse({ decision: "rejected" }))).rejects.toMatchObject({ code: "not_found" });
  });

  it("the decide body accepts only decision, reason and overwrite", () => {
    expect(queueDecideBody.safeParse({ decision: "applied", value: "x" }).success).toBe(false);
    expect(queueDecideBody.safeParse({ decision: "superseded" }).success).toBe(false);
  });
});

describe("ROUND 145.2 — ledger_only: the decision and reason change, no profile field is touched", () => {
  const touchedCompany = (calls: Array<{ sql: string }>) => calls.some((c) => /contact_companies/.test(c.sql) && !/research_candidates/.test(c.sql));
  it("applied + ledger_only on a field that holds a DIFFERENT value marks the row applied and writes nothing", async () => {
    const { db, co, rc, calls, events } = fakeDb({ phone: "956 555 0100" }, {});
    const r = await decideQueueCandidate(db, "u1", C1, queueDecideBody.parse({ decision: "applied", ledger_only: true, reason: "additional value; stored in other_phones" }));
    expect(r).toMatchObject({ decision: "applied", wrote: false, replaced: null, reason: "additional value; stored in other_phones" });
    expect(co.phone).toBe("956 555 0100");
    expect(rc.decision).toBe("applied");
    expect(events).toEqual([]);
    expect(touchedCompany(calls)).toBe(false);
    expect(calls.some((c) => /UPDATE perfume\.contact_companies/.test(c.sql))).toBe(false);
  });
  it("without ledger_only the same call is still refused with the value on file (the fill-blank rule is unchanged)", async () => {
    const { db } = fakeDb({ phone: "956 555 0100" }, {});
    const err = await decideQueueCandidate(db, "u1", C1, queueDecideBody.parse({ decision: "applied" })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(QueueDecideError);
    expect((err as QueueDecideError).code).toBe("field_not_blank");
  });
  it("queued + ledger_only re-words a queued question; without it a queued row cannot be queued again", async () => {
    const { db, rc, calls } = fakeDb({ phone: "956 555 0100" }, {});
    await decideQueueCandidate(db, "u1", C1, queueDecideBody.parse({ decision: "queued", ledger_only: true, reason: "second number, not yet stored" }));
    expect(rc).toMatchObject({ decision: "queued", reason: "second number, not yet stored" });
    expect(touchedCompany(calls)).toBe(false);
    const err = await decideQueueCandidate(db, "u1", C1, queueDecideBody.parse({ decision: "queued" })).catch((e: unknown) => e);
    expect((err as QueueDecideError).code).toBe("bad_state");
  });
  it("a row that was already applied is never re-decided through ledger_only", async () => {
    const { db } = fakeDb({ phone: "956 555 0100" }, { decision: "applied" });
    for (const decision of ["applied", "queued", "rejected"] as const) {
      const err = await decideQueueCandidate(db, "u1", C1, queueDecideBody.parse({ decision, ledger_only: true, reason: "x" })).catch((e: unknown) => e);
      expect((err as QueueDecideError).code).toBe("bad_state");
    }
  });
  it("ledger_only needs a reason and can never be sent with overwrite", () => {
    expect(queueDecideBody.safeParse({ decision: "applied", ledger_only: true }).success).toBe(false);
    expect(queueDecideBody.safeParse({ decision: "applied", ledger_only: true, reason: "  " }).success).toBe(false);
    expect(queueDecideBody.safeParse({ decision: "applied", ledger_only: true, reason: "confirms", overwrite: true }).success).toBe(false);
    expect(queueDecideBody.safeParse({ decision: "rejected", reason: "name on file is more specific" }).success).toBe(true);
  });
});
