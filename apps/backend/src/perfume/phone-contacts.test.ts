/**
 * Owner 2026-11-28 15:12 / 15:45 CT: phone contacts pick list, Leads split My contacts / Research, Deleted tab.
 * Real Postgres, rolled back, as the app role.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { contactPicker, importPhoneContacts } from "./phone-contacts.service.js";
import { addPerson, movePerson } from "./company-people.service.js";
import { contactCounts, listContacts, roleCountsInView } from "./contacts.service.js";
import { deleteContacts } from "./contact-delete.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("phone contacts + lead sections (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    await db.query("SET LOCAL ROLE ih35_app");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  // source_kind is generated from source (perfume.lead_source_kind).
  const mk = async (name: string, source: string) => (await db.query<{ id: string }>(
    `INSERT INTO perfume.contact_companies (name, source) VALUES ($1, $2) RETURNING id::text`, [name, source])).rows[0]!.id;

  it("import is idempotent, a number already on a person is linked, picking stamps the phone contact, move changes company", async () => {
    const known = await mk("ZZ Phone Known Co", "Master Database");
    await db.query(`INSERT INTO perfume.contact_people (company_id, name, phones) VALUES ($1::uuid, 'ZZ Known Person', ARRAY['(956) 555-0101'])`, [known]);
    const rows = [
      { name: "ZZ Phone Known", company: null, phones: ["+1 956 555 0101"], emails: [], country: "USA", section: "USA", why: null, books: "iPhone" },
      { name: "ZZ Phone New", company: "ZZ Acme", phones: ["+52 81 5555 0202"], emails: ["zz.new@example.com"], country: "Mexico", section: "Mexico", why: null, books: "iPhone 2" },
    ];
    const first = await importPhoneContacts(db as never, TEST_OWNER_USER_ID, rows);
    expect(first).toMatchObject({ rows: 2, inserted: 2, updated: 0 });
    expect(first.linked).toBeGreaterThanOrEqual(1);
    const again = await importPhoneContacts(db as never, TEST_OWNER_USER_ID, [...rows, rows[1]!]); // a repeated group in one batch
    expect(again).toMatchObject({ rows: 2, inserted: 0, updated: 2 });
    expect((await db.query(`SELECT count(*)::int n FROM perfume.phone_contacts WHERE name LIKE 'ZZ Phone %'`)).rows[0].n).toBe(2);
    const linked = (await db.query(`SELECT assigned_company_id::text c FROM perfume.phone_contacts WHERE name = 'ZZ Phone Known'`)).rows[0];
    expect(linked.c).toBe(known);

    const pick = await contactPicker(db as never, { q: "5555 0202", source: "phone" });
    const pc = pick.phone.find((x: { name: string }) => x.name === "ZZ Phone New");
    expect(pc).toBeTruthy();
    expect(pick.sections.some((s: { section: string }) => s.section === "Mexico")).toBe(true);

    const target = await mk("ZZ Phone Target Co", "Master Database");
    const { person } = await addPerson(db as never, TEST_OWNER_USER_ID, target, { name: "ZZ Phone New", phones: ["+52 81 5555 0202"], phone_contact_id: pc.id });
    const st = (await db.query(`SELECT assigned_person_id::text p, assigned_company_id::text c, assigned_by::text b FROM perfume.phone_contacts WHERE id = $1`, [pc.id])).rows[0];
    expect(st).toEqual({ p: person.id, c: target, b: TEST_OWNER_USER_ID });

    const knownPerson = (await db.query(`SELECT id::text FROM perfume.contact_people WHERE name = 'ZZ Known Person'`)).rows[0].id;
    expect(await movePerson(db as never, TEST_OWNER_USER_ID, knownPerson, target)).toEqual({ moved: true });
    expect((await db.query(`SELECT company_id::text c FROM perfume.contact_people WHERE id = $1`, [knownPerson])).rows[0].c).toBe(target);
  });

  it("Leads split: an email origin is My contacts, a research company is Research; Deleted lists the deleted and counts match", async () => {
    const mine = await mk("ZZ Section Mine", "BBB research (US)");
    await db.query(`INSERT INTO perfume.contact_origins (company_id, how, source) VALUES ($1::uuid, 'Email', 'Mailbox jorge@tioperfumes.com')`, [mine]);
    const research = await mk("ZZ Section Research", "BBB research (US)");
    const ids = async (q: Parameters<typeof listContacts>[1]) => (await listContacts(db as never, { q: "ZZ Section", limit: 50, ...q })).rows.map((r: { id: string }) => r.id);
    expect(await ids({ stage: "lead", origin: "mine" })).toEqual([mine]);
    expect(await ids({ stage: "lead", origin: "research" })).toEqual([research]);
    const before = await contactCounts(db as never);
    expect(before.leads_mine + before.leads_research).toBe(before.leads);
    const mineView = await roleCountsInView(db as never, { stage: "lead", origin: "mine" });
    const resView = await roleCountsInView(db as never, { stage: "lead", origin: "research" });
    expect(mineView.all).toBe(before.leads_mine); // the role buttons count the list you are in
    expect(mineView.all + resView.all).toBe(before.leads);

    await deleteContacts(db as never, TEST_OWNER_USER_ID, [research]);
    expect(await ids({ stage: "lead" })).toEqual([mine]);
    expect(await ids({ stage: "deleted" })).toEqual([research]);
    const after = await contactCounts(db as never);
    expect(after.deleted).toBe(before.deleted + 1);
  });
});
