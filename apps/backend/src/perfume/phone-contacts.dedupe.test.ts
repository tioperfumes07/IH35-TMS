/**
 * Owner 2026-11-28 19:48 CT: the same person entered twice in his phones becomes ONE phone contact; people who only share an office
 * line stay apart; two contacts on different companies are never merged. Real Postgres, rolled back, as the app role.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { mergeDuplicatePhoneContacts, samePhoneName } from "./phone-contacts.service.js";

describe("samePhoneName", () => {
  it("one person / not one person", () => {
    expect(samePhoneName("Sr Luis López", "Luis Lopez")).toBe(true);
    expect(samePhoneName("Luis Lopez", "Sr Luis Gerardo Lopez Pulga Rio")).toBe(true);
    expect(samePhoneName("Vinni Shabra", "Vinnie Shabra")).toBe(true);
    expect(samePhoneName("Sunny Malhotra", "Sunny Malhotra")).toBe(true);
    expect(samePhoneName("Max", "M&r Max")).toBe(false);
    expect(samePhoneName("Rafiq Meherali", "Perfumes of the World")).toBe(false);
    expect(samePhoneName("Ajay Singh", "Sunny Malhotra")).toBe(false);
  });
});

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("phone contact duplicates (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    await db.query("SET LOCAL ROLE ih35_app");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  const pc = async (name: string, phones: string[], books: string, company: string | null = null) => (await db.query<{ id: string }>(
    `INSERT INTO perfume.phone_contacts (name, phones, emails, books, import_key, assigned_company_id, imported_by)
     VALUES ($1, $2::text[], '{}', $3, $4, $5::uuid, $6::uuid) RETURNING id::text`, [name, phones, books, `zzdedupe|${name}|${phones.join(",")}|${books}`, company, TEST_OWNER_USER_ID])).rows[0]!.id;
  const co = async (name: string) => (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ($1, 'Master Database') RETURNING id::text`, [name])).rows[0]!.id;

  it("folds the same person into one, keeps office-line neighbours and different companies apart", async () => {
    const a = await pc("ZZ Luis Lopez", ["+52 81 9064 7161"], "iPhone");
    const b = await pc("Sr ZZ Luis López", ["+52 81 9064 7161", "+52 81 9000 0001"], "iPhone; Mac");
    const c = await pc("ZZ Max", ["+1 (305) 919-0500"], "iPhone");
    const d = await pc("ZZ Danny Benoliel", ["+1 (305) 919-0500"], "iPhone");
    const x = await co("ZZ Dedupe Co One"), y = await co("ZZ Dedupe Co Two");
    const e = await pc("ZZ Sunny Malhotra", ["+1 (732) 515-0601"], "iPhone", x);
    const f = await pc("ZZ Sunny Malhotra", ["+1 (732) 515-0601"], "Mac", y);

    const r = await mergeDuplicatePhoneContacts(db as never, TEST_OWNER_USER_ID);
    expect(r.removed).toBeGreaterThanOrEqual(1);
    const live = (await db.query<{ id: string; phones: string[]; books: string }>(
      `SELECT id::text, phones, books FROM perfume.phone_contacts WHERE id = ANY($1::uuid[]) AND archived_at IS NULL ORDER BY id`, [[a, b, c, d, e, f]])).rows;
    const ids = live.map((l) => l.id);
    // Luis: one left (b — in more address books), with both numbers and both books.
    expect(ids).toContain(b); expect(ids).not.toContain(a);
    const kept = live.find((l) => l.id === b)!;
    expect(kept.phones).toHaveLength(2);
    expect(kept.books.split("; ").sort()).toEqual(["Mac", "iPhone"]);
    // Office line: both stay. Different companies: both stay.
    for (const id of [c, d, e, f]) expect(ids).toContain(id);
    expect((await db.query(`SELECT archive_reason FROM perfume.phone_contacts WHERE id = $1::uuid`, [a])).rows[0].archive_reason).toMatch(/duplicate of/);
    // Run again: nothing more.
    expect((await mergeDuplicatePhoneContacts(db as never, TEST_OWNER_USER_ID)).merged.some((m) => m.kept === b)).toBe(false);
  });
});
