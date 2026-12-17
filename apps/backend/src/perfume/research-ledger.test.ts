/** Contact Match Engine ledger (ROUND 133.3): insert, duplicate skip, append-only refusal. */
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { SAME_AS_ON_FILE,
  AppendOnlyViolation, attemptsBody, BULK_MAX, candidatesBody, SOURCE_TYPES, decideCandidate, insertAttempts, insertCandidates, ledgerSummary, listForCompany,
  type AttemptInput, type CandidateInput,
} from "./research-ledger.service.js";

const CO = "11111111-1111-4111-8111-111111111111";
const GONE = "22222222-2222-4222-8222-222222222222";

/** A stand-in database: remembers every statement and keeps the ledger's uniqueness rule, nothing else. */
function fakeDb(known: string[] = [CO]) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const facts = new Set<string>(), attempts = new Set<string>();
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params });
    if (/FROM perfume\.contact_companies WHERE id = ANY/.test(sql)) return { rows: (params[0] as string[]).filter((id) => known.includes(id)).map((id) => ({ id })), rowCount: 0 };
    if (/FROM perfume\.contact_people WHERE id = ANY/.test(sql)) return { rows: [], rowCount: 0 };
    if (/INSERT INTO perfume\.research_candidates/.test(sql)) {
      let n = 0;
      for (const r of JSON.parse(params[0] as string) as Array<Record<string, string | null>>) {
        const k = [r.company_id, r.person_id, r.kind, r.value, r.source_url].join("|"); if (!facts.has(k)) { facts.add(k); n++; }
      }
      return { rows: [], rowCount: n };
    }
    if (/INSERT INTO perfume\.research_attempts/.test(sql)) {
      let n = 0;
      for (const r of JSON.parse(params[0] as string) as Array<Record<string, string | null>>) {
        const k = [r.company_id, r.method, r.query, r.at].join("|"); if (!attempts.has(k)) { attempts.add(k); n++; }
      }
      return { rows: [], rowCount: n };
    }
    if (/^UPDATE perfume\.research_candidates/.test(sql.trim())) return { rows: [], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  return { db: { query } as never, calls };
}

const phone = (over: Partial<CandidateInput> = {}): CandidateInput => ({
  company_id: CO, kind: "phone", value: "787-269-2656", source_type: "own_site", source_url: "https://example.test/contact",
  evidence_file: `${CO}/01-example.test.txt`, found_by: "cc3", decision: "queued", ...over,
});

describe("research ledger service (no database)", () => {
  it("inserts candidates and reports what it stored", async () => {
    const { db, calls } = fakeDb();
    const r = await insertCandidates(db, [phone(), phone({ kind: "website", value: "https://example.test" })], "u1");
    expect(r).toEqual({ received: 2, inserted: 2, duplicates: 0, unknown_company: [], unknown_person: [] });
    const ins = calls.find((c) => /INSERT INTO perfume\.research_candidates/.test(c.sql))!;
    expect(ins.sql).toMatch(/ON CONFLICT DO NOTHING/);
    expect(ins.sql).not.toMatch(/DO UPDATE/);
  });

  it("ROUND 167.1: a queued value equal to the one on file is stored as a confirmation, never queued", async () => {
    let stored: Array<Record<string, unknown>> = [];
    const db = { query: async (sql: string, params: unknown[] = []) => {
      if (/SELECT id::text, name, phone/.test(sql)) return { rows: [{ id: CO, name: "Rosa", phone: "+1 (787) 269-2656", other_phones: [], address: "1 Wall Street", city: "New York" }], rowCount: 1 };
      if (/FROM perfume\.contact_companies WHERE id = ANY/.test(sql)) return { rows: [{ id: CO }], rowCount: 1 };
      if (/INSERT INTO perfume\.research_candidates/.test(sql)) { stored = JSON.parse(params[0] as string); return { rows: [], rowCount: stored.length }; }
      return { rows: [], rowCount: 0 };
    } } as never;
    const r = await insertCandidates(db, [phone(), phone({ kind: "address", value: "125 New Field Ave, Edison NJ" }), phone({ kind: "city", value: "NEW YORK" })], "u1");
    expect(r.confirmed).toBe(2);
    expect(stored.map((x) => [x.kind, x.decision])).toEqual([["phone", "applied"], ["address", "queued"], ["city", "applied"]]);
    expect(stored[0]!.reason).toBe(SAME_AS_ON_FILE);
  });

  it("skips a fact already stored: the second run of the same batch inserts nothing", async () => {
    const { db } = fakeDb();
    const batch = [phone(), phone({ value: "787-756-8074" })];
    expect((await insertCandidates(db, batch, "u1")).inserted).toBe(2);
    expect(await insertCandidates(db, batch, "u1")).toMatchObject({ received: 2, inserted: 0, duplicates: 2 });
    // The same value from a different page is a different fact.
    expect((await insertCandidates(db, [phone({ source_url: "https://example.test/about" })], "u1")).inserted).toBe(1);
  });

  it("reports a company that is not on file instead of dropping the row silently", async () => {
    const { db, calls } = fakeDb();
    const r = await insertCandidates(db, [phone(), phone({ company_id: GONE })], "u1");
    expect(r).toMatchObject({ received: 2, inserted: 1, unknown_company: [GONE] });
    const sent = JSON.parse(calls.find((c) => /INSERT INTO perfume\.research_candidates/.test(c.sql))!.params[0] as string) as unknown[];
    expect(sent).toHaveLength(1);
  });

  it("inserts attempts once per company + method + query + moment", async () => {
    const { db } = fakeDb();
    const a: AttemptInput = { company_id: CO, method: "exa_exact_email", query: '"someone@example.test"', result_count: 6, at: "2026-12-14T03:00:00Z" };
    expect((await insertAttempts(db, [a])).inserted).toBe(1);
    expect(await insertAttempts(db, [a])).toMatchObject({ inserted: 0, duplicates: 1 });
    expect((await insertAttempts(db, [{ ...a, at: "2026-12-15T03:00:00Z" }])).inserted).toBe(1);
  });

  it("refuses to change a stored value or source (append-only) and never sends that statement", async () => {
    const { db, calls } = fakeDb();
    for (const field of ["value", "source_url", "source_type", "evidence_file", "kind", "company_id", "found_by", "score"]) {
      await expect(decideCandidate(db, CO, { decision: "applied", [field]: "x" }, "u1")).rejects.toBeInstanceOf(AppendOnlyViolation);
    }
    expect(calls).toHaveLength(0);
    expect(await decideCandidate(db, CO, { decision: "rejected", reason: "country mismatch: record San Marino, person Russia" }, "u1")).toEqual({ updated: 1 });
    const upd = calls[0]!.sql;
    expect(upd).toMatch(/SET decision = \$2, reason = \$3, decided_at = now\(\), decided_by = \$4/);
    expect(upd).not.toMatch(/\bvalue\b|source_url|evidence_file/);
  });

  it("caps a call at 500 rows and validates kinds, sources and the company/person key", async () => {
    const { db } = fakeDb();
    await expect(insertCandidates(db, Array.from({ length: BULK_MAX + 1 }, (_, i) => phone({ value: `55500${i}` })), "u1")).rejects.toThrow(/at most 500/);
    expect(candidatesBody.safeParse({ candidates: Array.from({ length: BULK_MAX + 1 }, () => phone()) }).success).toBe(false);
    expect(candidatesBody.safeParse({ candidates: [phone({ kind: "fax" as never })] }).success).toBe(false);
    expect(candidatesBody.safeParse({ candidates: [phone({ source_type: "billboard" as never })] }).success).toBe(false);
    expect(SOURCE_TYPES).toHaveLength(15);
    for (const source_type of SOURCE_TYPES) expect(candidatesBody.safeParse({ candidates: [phone({ source_type })] }).success).toBe(true);
    expect(candidatesBody.safeParse({ candidates: [phone({ company_id: null })] }).success).toBe(false);
    expect(candidatesBody.safeParse({ candidates: [phone({ value: "   " })] }).success).toBe(false);
    expect(candidatesBody.safeParse({ candidates: [phone()] }).success).toBe(true);
    expect(attemptsBody.safeParse({ attempts: [{ company_id: CO, method: "" }] }).success).toBe(false);
  });
});

// Real Postgres (CI, or locally with DATABASE_URL pointing at a throwaway database). Everything is rolled back.
describe.skipIf(process.env.GITHUB_ACTIONS !== "true" && process.env.RESEARCH_LEDGER_PG !== "1")("research ledger (real Postgres, rolled back)", () => {
  let db: pg.Client; let co: string;
  beforeAll(async () => {
    if (process.env.GITHUB_ACTIONS === "true") await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    co = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ('ZZLedger Perfumes', 'ZZLEDGERTEST') RETURNING id::text`)).rows[0]!.id;
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  const refused = async (sql: string, params: unknown[]): Promise<string> => {
    await db.query("SAVEPOINT s");
    try { await db.query(sql, params); await db.query("RELEASE SAVEPOINT s"); return "allowed"; }
    catch (e) { await db.query("ROLLBACK TO SAVEPOINT s"); return (e as Error).message; }
  };

  it("stores facts once, lists them, counts them", async () => {
    const batch: CandidateInput[] = [
      { company_id: co, kind: "phone", value: "787-269-2656", source_type: "own_site", source_url: "https://zzledger.test/", evidence_file: "x/01.txt", found_by: "cc3", decision: "queued" },
      { company_id: co, kind: "website", value: "https://zzledger.test", source_type: "own_site", source_url: "https://zzledger.test/", found_by: "cc3", decision: "applied" },
    ];
    expect(await insertCandidates(db, batch, "tester")).toMatchObject({ inserted: 2, duplicates: 0 });
    expect(await insertCandidates(db, batch, "tester")).toMatchObject({ inserted: 0, duplicates: 2 });
    const at = "2026-12-14T03:00:00Z";
    expect((await insertAttempts(db, [{ company_id: co, method: "exa_exact_email", query: '"zz@zzledger.test"', result_count: 6, at }])).inserted).toBe(1);
    expect((await insertAttempts(db, [{ company_id: co, method: "exa_exact_email", query: '"zz@zzledger.test"', result_count: 6, at }])).inserted).toBe(0);
    const l = await listForCompany(db, co);
    expect(l.candidates).toHaveLength(2); expect(l.attempts).toHaveLength(1);
    expect(l.candidates.find((r) => r.kind === "website")).toMatchObject({ decision: "applied", decided_by: "tester" });
    expect(l.candidates.find((r) => r.kind === "phone")).toMatchObject({ decision: "queued", decided_by: null });
    const s = await ledgerSummary(db);
    expect(s.by_decision.applied).toBeGreaterThanOrEqual(1); expect(s.by_method.exa_exact_email).toBeGreaterThanOrEqual(1);
  });

  it("stores one candidate for each of the 13 source types, and the database refuses a 14th", async () => {
    const rows: CandidateInput[] = SOURCE_TYPES.map((source_type) => ({
      company_id: co, kind: "phone", value: `source-type ${source_type}`, source_type, source_url: `https://zzledger.test/${source_type}`, found_by: "cc3",
      decision: "rejected", reason: "one row per source type",
    }));
    expect(await insertCandidates(db, rows, "tester")).toMatchObject({ received: 13, inserted: 13, duplicates: 0 });
    const stored = (await db.query<{ source_type: string }>(`SELECT DISTINCT source_type FROM perfume.research_candidates WHERE company_id = $1::uuid AND value LIKE 'source-type %'`, [co])).rows.map((r) => r.source_type).sort();
    expect(stored).toEqual([...SOURCE_TYPES].sort());
    expect(await refused(`INSERT INTO perfume.research_candidates (company_id, kind, value, source_type, found_by) VALUES ($1::uuid, 'phone', 'x', 'billboard', 'cc3')`, [co])).toMatch(/source_type_check/);
  });

  it("the database refuses a changed value, a changed source, and any delete; a decision is allowed", async () => {
    const id = (await db.query<{ id: string }>(`SELECT id::text FROM perfume.research_candidates WHERE company_id = $1::uuid AND kind = 'phone'`, [co])).rows[0]!.id;
    expect(await refused(`UPDATE perfume.research_candidates SET value = '000' WHERE id = $1::uuid`, [id])).toMatch(/append-only/);
    expect(await refused(`UPDATE perfume.research_candidates SET source_url = 'https://other.test' WHERE id = $1::uuid`, [id])).toMatch(/append-only/);
    expect(await refused(`DELETE FROM perfume.research_candidates WHERE id = $1::uuid`, [id])).toMatch(/append-only/);
    expect(await refused(`UPDATE perfume.research_attempts SET result_count = 0 WHERE company_id = $1::uuid`, [co])).toMatch(/append-only/);
    expect(await refused(`DELETE FROM perfume.research_attempts WHERE company_id = $1::uuid`, [co])).toMatch(/append-only/);
    expect(await decideCandidate(db, id, { decision: "rejected", reason: "place disagrees" }, "tester")).toEqual({ updated: 1 });
    const row = (await db.query(`SELECT value, decision, reason, decided_by FROM perfume.research_candidates WHERE id = $1::uuid`, [id])).rows[0];
    expect(row).toEqual({ value: "787-269-2656", decision: "rejected", reason: "place disagrees", decided_by: "tester" });
  });
});

// The append-only guard runs with the backend tests (CC-3 is a seat that authors no verify-step files).
describe("research-ledger-append-only (static guard)", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
  const run = (args: string[]): string => execFileSync("node", ["tools/guards/research-ledger-append-only.mjs", ...args], { cwd: root, encoding: "utf8" });
  it("catches every planted violation and passes on the live tree", () => {
    expect(run(["--selftest"])).toMatch(/selftest OK \(10 plants caught, 4 source-type plants caught, 5 backfill plants caught\)/);
    expect(run([])).toMatch(/research-ledger-append-only OK/);
  });
});

// ROUND 137.3 — the backfill loader's six decision rules (Python unit tests; skipped where python3 is not installed).
const hasPython = (() => { try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();
describe.skipIf(!hasPython)("backfill_ledger.py decision rules", () => {
  it("applied only when the value is on file; conflicts queued; rejected pages kept", () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_backfill_ledger.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  });
});
