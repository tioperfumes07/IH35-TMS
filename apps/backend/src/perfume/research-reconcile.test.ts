/** ROUND 148.1 — the ledger follows the profile: a queued research value that a write just put on the profile is marked in the same transaction. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { companyDetailsSchema, updateCompanyDetails } from "./company-details.service.js";
import { addPerson, personPatchSchema, personSchema, updatePerson } from "./company-people.service.js";
import { mergeCompanies } from "./company-merge.service.js";
import { deleteContacts, restoreContacts } from "./contact-delete.service.js";
import { GONE_ARCHIVED, goneMerged, isWritten, reconcileCompanyOnWrite, rejectCandidatesOfGone, reopenCandidatesOfBack, splitTitle, type OnProfile } from "./research-reconcile.service.js";

const CO = "11111111-1111-4111-8111-111111111111";
const on = (over: Partial<OnProfile> = {}): OnProfile => ({ fields: {}, other_phones: [], people: [], ...over });
const row = (kind: string, value: string) => ({ id: "x", kind, value });

describe("is this queued value on the profile now? (pure)", () => {
  it("a field: the same value in another spelling is written; a different value, a blank or 'Not verified' is not", () => {
    expect(isWritten(row("phone", "956.555.0100"), on({ fields: { phone: "(956) 555-0100" } }))).toBe(true);
    expect(isWritten(row("phone", "+1 956 555 0199"), on({ fields: { phone: "(956) 555-0100" }, other_phones: ["whatsapp: 956-555-0199"] }))).toBe(true);
    expect(isWritten(row("phone", "956 555 0142"), on({ fields: { phone: "(956) 555-0100" } }))).toBe(false);
    expect(isWritten(row("website", "https://www.acme.com/contact"), on({ fields: { website: "acme.com" } }))).toBe(true);
    expect(isWritten(row("city", "LAREDO"), on({ fields: { city: "Laredo" } }))).toBe(true);
    expect(isWritten(row("city", "Laredo"), on({ fields: { city: null } }))).toBe(false);
    expect(isWritten(row("country", "Not verified"), on({ fields: { country: "Not verified" } }))).toBe(false);
    expect(isWritten(row("company_name", "ACME PERFUMES"), on({ fields: { name: "Acme Perfumes" } }))).toBe(true);
    expect(isWritten(row("belongs_to_company", "Acme"), on({ fields: { name: "Acme" } }))).toBe(false);
  });
  it("a person needs the name; a title needs that person with that title", () => {
    const p = on({ people: [{ name: "Ana Ruiz", title: "Owner" }, { name: null, title: "Buyer" }] });
    expect(isWritten(row("person_name", "ANA RUIZ"), p)).toBe(true);
    expect(isWritten(row("person_name", "Luis Paz"), p)).toBe(false);
    expect(isWritten(row("person_title", "Ana Ruiz — owner"), p)).toBe(true);
    expect(isWritten(row("person_title", "Ana Ruiz — Manager"), p)).toBe(false);
    expect(isWritten(row("person_title", "Ana Ruiz"), p)).toBe(false);
    expect(splitTitle("Ana Ruiz — Owner")).toEqual({ name: "Ana Ruiz", title: "Owner" });
  });
});

/** A stand-in database: answers the three reads and remembers every statement. */
function fakeDb(queued: Array<{ id: string; kind: string; value: string }>, company: Record<string, unknown> | null, people: Array<{ name: string | null; title: string | null }> = []) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const query = async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, " ").trim(); calls.push({ sql: s, params });
    if (/^SELECT id::text, kind, value, source_type FROM perfume\.research_candidates/.test(s)) return { rows: queued, rowCount: queued.length };
    if (/FROM perfume\.contact_companies WHERE id = \$1::uuid AND archived_at IS NULL$/.test(s)) return { rows: company ? [company] : [], rowCount: company ? 1 : 0 };
    if (/^SELECT name, title FROM perfume\.contact_people/.test(s)) return { rows: people, rowCount: people.length };
    if (/^UPDATE perfume\.research_candidates SET /.test(s)) return { rows: [], rowCount: Array.isArray(params[0]) ? (params[0] as unknown[]).length : 0 };
    throw new Error(`unexpected statement: ${s.slice(0, 90)}`);
  };
  return { db: { query } as never, calls };
}

describe("reconcile on write (no database)", () => {
  it("a company with no queued candidate: one read, nothing else", async () => {
    const { db, calls } = fakeDb([], { phone: "1" });
    expect(await reconcileCompanyOnWrite(db, "u1", CO)).toEqual({ applied: 0 });
    expect(calls).toHaveLength(1);
  });
  it("marks only the rows the profile now holds, with the user and the date, and sets decision columns only", async () => {
    const { db, calls } = fakeDb(
      [{ id: "a", kind: "phone", value: "956-555-0100" }, { id: "b", kind: "phone", value: "956-555-0142" }, { id: "c", kind: "person_name", value: "Ana Ruiz" }],
      { name: "Acme", phone: "(956) 555-0100", other_phones: [] }, [{ name: "ANA RUIZ", title: null }]);
    expect(await reconcileCompanyOnWrite(db, "u1", CO)).toEqual({ applied: 2 });
    const up = calls.at(-1)!;
    expect(up.params[0]).toEqual(["a", "c"]);
    expect(up.params[1]).toMatch(/^written on the profile \d{4}-\d{2}-\d{2}$/);
    expect(up.params[2]).toBe("u1");
    expect(up.sql).toBe("UPDATE perfume.research_candidates SET decision = 'applied', reason = $2, decided_at = now(), decided_by = $3 WHERE id = ANY($1::uuid[]) AND decision = 'queued'");
  });
  it("nothing matches: no update is sent; an empty list of gone companies sends nothing", async () => {
    const { db, calls } = fakeDb([{ id: "b", kind: "phone", value: "956-555-0142" }], { phone: "(956) 555-0100", other_phones: [] });
    expect(await reconcileCompanyOnWrite(db, "u1", CO)).toEqual({ applied: 0 });
    expect(calls.some((c) => c.sql.startsWith("UPDATE"))).toBe(false);
    expect(await rejectCandidatesOfGone(db, "u1", [], GONE_ARCHIVED)).toEqual({ rejected: 0 });
    expect(await reopenCandidatesOfBack(db, "u1", [])).toEqual({ reopened: 0 });
    expect(goneMerged(CO)).toBe(`company merged into ${CO}`);
  });
});

describe.skipIf(process.env.GITHUB_ACTIONS !== "true" && process.env.RESEARCH_LEDGER_PG !== "1")("reconcile on write (real Postgres, rolled back)", () => {
  let db: pg.Client; let n = 0;
  beforeAll(async () => {
    if (process.env.GITHUB_ACTIONS === "true") await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  const c = () => db as unknown as pg.PoolClient;
  const company = async (name: string, phone: string | null = null) => (await db.query<{ id: string }>(
    `INSERT INTO perfume.contact_companies (name, source, role, phone) VALUES ($1, 'ZZRECONTEST', 'customer', $2) RETURNING id::text`, [name, phone])).rows[0]!.id;
  const found = async (co: string, kind: string, value: string) => (await db.query<{ id: string }>(
    `INSERT INTO perfume.research_candidates (company_id, kind, value, source_type, source_url, found_by, decision, reason)
     VALUES ($1::uuid, $2, $3, 'registry', $4, 'cc1', 'queued', 'found, not yet written') RETURNING id::text`, [co, kind, value, `https://zzrecon.test/${++n}`])).rows[0]!.id;
  const state = async (id: string) => (await db.query<{ decision: string; reason: string | null; decided_by: string | null; value: string }>(
    `SELECT decision, reason, decided_by, value FROM perfume.research_candidates WHERE id = $1::uuid`, [id])).rows[0]!;

  it("a field write marks the matching row applied and leaves a different value queued", async () => {
    const co = await company("ZZRecon Field Co");
    const same = await found(co, "phone", "956.555.0100"), other = await found(co, "phone", "956-555-0142"), city = await found(co, "city", "Laredo");
    const r = await updateCompanyDetails(c(), TEST_OWNER_USER_ID, co, companyDetailsSchema.parse({ phone: "(956) 555-0100" }));
    expect(r).toEqual({ changed: 1, research_reconciled: 1 });
    expect(await state(same)).toMatchObject({ decision: "applied", decided_by: TEST_OWNER_USER_ID, value: "956.555.0100" });
    expect((await state(same)).reason).toMatch(/^written on the profile \d{4}-\d{2}-\d{2}$/);
    expect(await state(other)).toMatchObject({ decision: "queued", reason: "found, not yet written", decided_by: null });
    expect(await state(city)).toMatchObject({ decision: "queued" });
  });

  it("adding a person marks person_name and person_title; a title edit marks the title that was waiting", async () => {
    const co = await company("ZZRecon People Co");
    const name = await found(co, "person_name", "ANA RUIZ"), title = await found(co, "person_title", "ANA RUIZ — Chairman");
    const stranger = await found(co, "person_name", "Luis Paz"), later = await found(co, "person_title", "Luis Paz — Buyer");
    await addPerson(c(), TEST_OWNER_USER_ID, co, personSchema.parse({ name: "Ana Ruiz", title: "Chairman" }));
    expect((await state(name)).decision).toBe("applied");
    expect((await state(title)).decision).toBe("applied");
    expect((await state(stranger)).decision).toBe("queued");
    const { person } = await addPerson(c(), TEST_OWNER_USER_ID, co, personSchema.parse({ name: "Luis Paz" }));
    expect((await state(stranger)).decision).toBe("applied");
    expect((await state(later)).decision).toBe("queued");
    await updatePerson(c(), TEST_OWNER_USER_ID, person.id, personPatchSchema.parse({ title: "Buyer" }));
    expect(await state(later)).toMatchObject({ decision: "applied", decided_by: TEST_OWNER_USER_ID });
  });

  it("a merge rejects the loser's queued rows and names the survivor; the survivor's rows are not rejected", async () => {
    const keep = await company("ZZRecon Merge Keep"), dup = await company("ZZRecon Merge Dup");
    const lost = await found(dup, "phone", "305-555-0111"), decided = await found(dup, "city", "Miami"), kept = await found(keep, "phone", "305-555-0122");
    await db.query(`UPDATE perfume.research_candidates SET decision = 'applied', reason = 'earlier', decided_at = now(), decided_by = 'x' WHERE id = $1::uuid`, [decided]);
    expect(await mergeCompanies(c(), TEST_OWNER_USER_ID, keep, [dup], "test")).toBe(1);
    expect(await state(lost)).toMatchObject({ decision: "rejected", reason: `company merged into ${keep}`, decided_by: TEST_OWNER_USER_ID });
    expect(await state(decided)).toMatchObject({ decision: "applied", reason: "earlier" });
    expect((await state(kept)).decision).toBe("queued");
  });

  it("a delete rejects the company's queued rows; a restore opens them again", async () => {
    const co = await company("ZZRecon Deleted Co");
    const q = await found(co, "website", "https://zzrecon-deleted.test");
    expect(await deleteContacts(c(), TEST_OWNER_USER_ID, [co])).toMatchObject({ deleted: 1 });
    expect(await state(q)).toMatchObject({ decision: "rejected", reason: "company archived" });
    expect(await restoreContacts(c(), TEST_OWNER_USER_ID, [co])).toEqual({ restored: 1 });
    expect(await state(q)).toMatchObject({ decision: "queued", reason: "found, not yet written: company restored" });
  });

  it("a write on a company with no candidates changes nothing in the ledger", async () => {
    const co = await company("ZZRecon Quiet Co"), bystander = await company("ZZRecon Bystander Co");
    const b = await found(bystander, "phone", "210-555-0100");
    const before = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM perfume.research_candidates WHERE decided_at IS NOT NULL`)).rows[0]!.n;
    expect(await updateCompanyDetails(c(), TEST_OWNER_USER_ID, co, companyDetailsSchema.parse({ phone: "210-555-0100", city: "San Antonio" }))).toEqual({ changed: 2 });
    await addPerson(c(), TEST_OWNER_USER_ID, co, personSchema.parse({ name: "Zed Quiet" }));
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM perfume.research_candidates WHERE decided_at IS NOT NULL`)).rows[0]!.n).toBe(before);
    expect(await state(b)).toMatchObject({ decision: "queued", decided_by: null });   // the same phone on another company is not touched
  });

  it("the table still refuses anything but a decision", async () => {
    const co = await company("ZZRecon Guard Co"); const q = await found(co, "phone", "915-555-0100");
    await db.query("SAVEPOINT s");
    await expect(db.query(`UPDATE perfume.research_candidates SET value = 'x' WHERE id = $1::uuid`, [q])).rejects.toThrow(/append-only/);
    await db.query("ROLLBACK TO SAVEPOINT s");
  });
});
