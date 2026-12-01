/** Owner 2026-11-27 21:39 CT: delete the selected contacts that are not for the business; a company with business on file is kept. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { deleteContacts, deleteNoCompanyNameEntries, restoreContacts } from "./contact-delete.service.js";
import { listContacts } from "./contacts.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("contact delete (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("deletes the junk contacts with their people, keeps the one with a quote, restores on request", async () => {
    const mk = async (name: string, role: string) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role) VALUES ($1, 'ZZDELTEST', $2) RETURNING id::text`, [name, role])).rows[0]!.id;
    const junk1 = await mk("ZZDel Pizza Place", "vendor"), junk2 = await mk("ZZDel Gym", "customer"), real = await mk("ZZDel Real Shop", "customer");
    await db.query(`INSERT INTO perfume.contact_people (company_id, name) VALUES ($1::uuid, 'Pat'), ($1::uuid, 'Lee')`, [junk1]);
    await db.query(`INSERT INTO perfume.vendors (name, kind, company_id) VALUES ('ZZDel Pizza Place', 'buy', $1::uuid)`, [junk1]);
    await db.query(`INSERT INTO perfume.quotes (company_id, customer_name) VALUES ($1::uuid, 'ZZDel Real Shop')`, [real]);

    const r = await deleteContacts(db, TEST_OWNER_USER_ID, [junk1, junk2, real]);
    expect(r).toMatchObject({ deleted: 2, people: 2, already_deleted: 0 });
    expect(r.kept).toEqual([{ id: real, name: "ZZDel Real Shop", reason: "has quotes" }]);
    const left = await listContacts(db as never, { q: "ZZDel", limit: 50, offset: 0 } as never);
    expect(left.rows.map((x: { id: string }) => x.id)).toEqual([real]);
    expect((await db.query(`SELECT 1 FROM perfume.vendors WHERE company_id = $1::uuid AND archived_at IS NULL`, [junk1])).rowCount).toBe(0);
    const ev = (await db.query<{ detail: { people: number } }>(`SELECT detail FROM perfume.lead_events WHERE company_id = $1::uuid AND action = 'deleted'`, [junk1])).rows;
    expect(ev).toEqual([{ detail: expect.objectContaining({ people: 2 }) }]);

    expect((await deleteContacts(db, TEST_OWNER_USER_ID, [junk1])).already_deleted).toBe(1);

    expect(await restoreContacts(db, TEST_OWNER_USER_ID, [junk1])).toEqual({ restored: 1 });
    expect((await db.query(`SELECT 1 FROM perfume.contact_people WHERE company_id = $1::uuid AND archived_at IS NULL`, [junk1])).rowCount).toBe(2);
    expect((await db.query(`SELECT 1 FROM perfume.vendors WHERE company_id = $1::uuid AND archived_at IS NULL`, [junk1])).rowCount).toBe(1);
  });

  // L.72.5 item 1b: delete entries from the no-company-name list (standalone company + shared-provider person).
  it("deleteNoCompanyNameEntries archives the email company and the shared-provider person separately", async () => {
    const emailCo = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source) VALUES ('zznoname@test.com', 'ZZNMTEST') RETURNING id::text`, [])).rows[0]!.id;
    const provider = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source) VALUES ('Gmail', 'ZZNMTEST') RETURNING id::text`, [])).rows[0]!.id;
    const person = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_people (company_id, name) VALUES ($1::uuid, 'ZZ NM Person') RETURNING id::text`, [provider])).rows[0]!.id;

    // The email-only row carries its top person's id too (that is what the list returns) — the whole email-only company still goes.
    const emailPerson = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_people (company_id, name, email) VALUES ($1::uuid, 'ZZ NM Email', 'zznoname@test.com') RETURNING id::text`, [emailCo])).rows[0]!.id;
    const r = await deleteNoCompanyNameEntries(db, TEST_OWNER_USER_ID, [
      { id: emailCo, person_id: emailPerson, shared_provider: false },
      { id: provider, person_id: person, shared_provider: true },
    ]);
    expect(r).toEqual({ deleted: 2 });
    expect((await db.query(`SELECT 1 FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL`, [emailCo])).rowCount).toBe(0);
    expect((await db.query(`SELECT 1 FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL`, [provider])).rowCount).toBe(1);
    expect((await db.query(`SELECT 1 FROM perfume.contact_people WHERE id = $1::uuid AND archived_at IS NULL`, [person])).rowCount).toBe(0);
    expect((await db.query(`SELECT 1 FROM perfume.lead_events WHERE company_id = $1::uuid AND action = 'deleted'`, [emailCo])).rowCount).toBe(1);
    expect((await db.query(`SELECT 1 FROM perfume.contact_people WHERE id = $1::uuid AND archived_at IS NULL`, [emailPerson])).rowCount).toBe(0);
  });
});
