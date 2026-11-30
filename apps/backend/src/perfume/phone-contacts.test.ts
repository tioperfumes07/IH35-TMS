/**
 * Owner 2026-11-28 15:12 / 15:45 CT: phone contacts pick list, Leads split My contacts / Research, Deleted tab.
 * Real Postgres, rolled back, as the app role.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { archivePhoneContacts, contactPicker, importPhoneContacts, restorePhoneContacts, reviewPhoneContacts } from "./phone-contacts.service.js";
import { addPerson, assignPhoneContacts, movePerson } from "./company-people.service.js";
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

  it("import is idempotent, a number already on a person is NOT assigned (owner 2026-11-29 17:53 CT: he confirms), picking stamps the phone contact, move changes company", async () => {
    const known = await mk("ZZ Phone Known Co", "Master Database");
    await db.query(`INSERT INTO perfume.contact_people (company_id, name, phones) VALUES ($1::uuid, 'ZZ Known Person', ARRAY['(956) 555-0101'])`, [known]);
    const rows = [
      { name: "ZZ Phone Known", company: null, phones: ["+1 956 555 0101"], emails: [], country: "USA", section: "USA", why: null, books: "iPhone" },
      { name: "ZZ Phone New", company: "ZZ Acme", phones: ["+52 81 5555 0202"], emails: ["zz.new@example.com"], country: "Mexico", section: "Mexico", why: null, books: "iPhone 2" },
    ];
    const first = await importPhoneContacts(db as never, TEST_OWNER_USER_ID, rows);
    expect(first).toMatchObject({ rows: 2, inserted: 2, updated: 0 });
    expect(first.linked).toBe(0);
    const again = await importPhoneContacts(db as never, TEST_OWNER_USER_ID, [...rows, rows[1]!]); // a repeated group in one batch
    expect(again).toMatchObject({ rows: 2, inserted: 0, updated: 2 });
    expect((await db.query(`SELECT count(*)::int n FROM perfume.phone_contacts WHERE name LIKE 'ZZ Phone %'`)).rows[0].n).toBe(2);
    const linked = (await db.query(`SELECT assigned_company_id::text c FROM perfume.phone_contacts WHERE name = 'ZZ Phone Known'`)).rows[0];
    expect(linked.c).toBeNull();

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
  it("owner 17:24 CT: review tab — unassigned list, delete (archive) / put back, assign several to a company (an email held elsewhere left off)", async () => {
    const holder = await mk("ZZ Review Holder Co", "Master Database");
    await db.query(`INSERT INTO perfume.contact_people (company_id, name, email) VALUES ($1::uuid, 'Held Person', 'held@zz-review.example')`, [holder]);
    await importPhoneContacts(db as never, TEST_OWNER_USER_ID, [
      { name: "ZZ Review One", company: "ZZ R", phones: ["+1 956 555 0901"], emails: [], country: "USA", section: "ZZ-REVIEW", why: null, books: null },
      { name: "ZZ Review Two", company: null, phones: ["+52 81 5555 0902"], emails: ["held@zz-review.example", "two@zz-review.example"], country: "Mexico", section: "ZZ-REVIEW", why: null, books: null },
      { name: "ZZ Review Junk", company: null, phones: ["+1 956 555 0903"], emails: [], country: "USA", section: "ZZ-REVIEW", why: null, books: null },
    ]);
    const list = await reviewPhoneContacts(db as never, { status: "unassigned", section: "ZZ-REVIEW", limit: 50, offset: 0 });
    expect(list.total).toBe(3);
    const id = (n: string) => list.rows.find((r: { name: string }) => r.name === n)!.id as string;
    expect(await archivePhoneContacts(db as never, TEST_OWNER_USER_ID, [id("ZZ Review Junk")], "personal")).toEqual({ deleted: 1 });
    expect((await reviewPhoneContacts(db as never, { status: "unassigned", section: "ZZ-REVIEW", limit: 50, offset: 0 })).total).toBe(2);
    expect((await reviewPhoneContacts(db as never, { status: "deleted", section: "ZZ-REVIEW", limit: 50, offset: 0 })).rows[0]).toMatchObject({ name: "ZZ Review Junk", archive_reason: "personal" });
    expect((await contactPicker(db as never, { q: "ZZ Review Junk", source: "phone" })).phone).toHaveLength(0); // never offered once deleted
    expect(await restorePhoneContacts(db as never, [id("ZZ Review Junk")])).toEqual({ restored: 1 });
    await archivePhoneContacts(db as never, TEST_OWNER_USER_ID, [id("ZZ Review Junk")]);

    const target = await mk("ZZ Review Target Co", "Master Database");
    const r = await assignPhoneContacts(db as never, TEST_OWNER_USER_ID, [id("ZZ Review One"), id("ZZ Review Two")], target);
    expect(r).toMatchObject({ assigned: 2, skipped: 0, email_kept: [{ email: "held@zz-review.example", at: "ZZ Review Holder Co" }] });
    const ppl = (await db.query(`SELECT name, email, other_emails, phones FROM perfume.contact_people WHERE company_id = $1 ORDER BY name`, [target])).rows;
    expect(ppl).toEqual([
      { name: "ZZ Review One", email: null, other_emails: [], phones: ["+1 956 555 0901"] },
      { name: "ZZ Review Two", email: "two@zz-review.example", other_emails: [], phones: ["+52 81 5555 0902"] },
    ]);
    const after = await reviewPhoneContacts(db as never, { status: "assigned", section: "ZZ-REVIEW", limit: 50, offset: 0 });
    expect(after.rows.map((x: { assigned_company: string }) => x.assigned_company)).toEqual(["ZZ Review Target Co", "ZZ Review Target Co"]);
    expect((await reviewPhoneContacts(db as never, { status: "unassigned", section: "ZZ-REVIEW", limit: 50, offset: 0 })).total).toBe(0);
  });
});
