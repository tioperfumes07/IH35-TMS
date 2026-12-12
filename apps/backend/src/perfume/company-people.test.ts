/** Owner 2026-11-28 14:05 CT: add / change / remove the people of a company from its profile. Real Postgres, rolled back. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { addPerson, assignPhoneContacts, CompanyPeopleError, personPatchSchema, personSchema, removePerson, updatePerson } from "./company-people.service.js";
import { companyHistory } from "./leads.events.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("company people (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    await db.query("SET LOCAL ROLE ih35_app"); // the app's own grants, as production
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("10 people on one company: add, change, refuse a used email, remove — each in the company history", async () => {
    const co = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source, role) VALUES ('ZZ People Co', 'test', 'customer') RETURNING id::text`)).rows[0]!.id;
    const other = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source, role) VALUES ('ZZ Other Co', 'test', 'vendor') RETURNING id::text`)).rows[0]!.id;
    const ids: string[] = [];
    for (let i = 1; i <= 10; i++) {
      const r = await addPerson(db as never, TEST_OWNER_USER_ID, co, personSchema.parse({ name: `Person ${i}`, email: `ZZ.Person${i}@Example.com`, phones: [`(305) 555-01${String(i).padStart(2, "0")}`] }));
      ids.push(r.person.id);
    }
    expect((await db.query(`SELECT count(*)::int n FROM perfume.contact_people WHERE company_id = $1 AND archived_at IS NULL`, [co])).rows[0]!.n).toBe(10);
    expect((await db.query(`SELECT email FROM perfume.contact_people WHERE id = $1`, [ids[0]])).rows[0]!.email).toBe("zz.person1@example.com");

    const up = await updatePerson(db as never, TEST_OWNER_USER_ID, ids[0]!, personSchema.parse({ name: "Brian Oberlender", title: "Buyer", email: "zz.person1@example.com", other_emails: ["zz.brian@yahoo.com"], phones: ["(305) 555-0101"] }));
    expect(up.changed.sort()).toEqual(["name", "other_emails", "title"]);

    const e = await addPerson(db as never, TEST_OWNER_USER_ID, other, personSchema.parse({ name: "Copy", email: "zz.person2@example.com" })).catch((x) => x);
    expect(e).toBeInstanceOf(CompanyPeopleError);
    expect((e as CompanyPeopleError).code).toBe("email_in_use");
    expect((e as Error).message).toContain("ZZ People Co");

    await removePerson(db as never, TEST_OWNER_USER_ID, ids[9]!, "left the company");
    expect((await db.query(`SELECT count(*)::int n FROM perfume.contact_people WHERE company_id = $1 AND archived_at IS NULL`, [co])).rows[0]!.n).toBe(9);
    const acts = (await companyHistory(db as never, co)).map((h: { action: string }) => h.action);
    expect(acts.filter((a) => a === "person_added")).toHaveLength(10);
    expect(acts).toContain("person_changed");
    expect(acts).toContain("person_removed");
    expect(() => personSchema.parse({})).toThrow(); // a person needs a name, an email or a phone
  });

  it("owner 20:57 CT: a PATCH changes only the fields sent — a title-only change keeps name, email, phones and role", async () => {
    const co = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ('ZZ Patch Co', 'test') RETURNING id::text`)).rows[0]!.id;
    const p = await addPerson(db as never, TEST_OWNER_USER_ID, co, personSchema.parse({ name: "Ajay Singh", email: "zz.ajay@zzpatch.com", phones: ["(954) 555-0101"], role: "vendor" }));
    const r = await updatePerson(db as never, TEST_OWNER_USER_ID, p.person.id, personPatchSchema.parse({ title: "President" }));
    expect(r.person).toMatchObject({ name: "Ajay Singh", title: "President", email: "zz.ajay@zzpatch.com", phones: ["(954) 555-0101"], role: "vendor" });
    expect(r.changed).toEqual(["title"]);
    await expect(updatePerson(db as never, TEST_OWNER_USER_ID, p.person.id, personPatchSchema.parse({ name: null, email: null, phones: [] }))).rejects.toThrow(/needs a name/);
  });

  // L.103.1: assignPhoneContacts dedup — if a card's phone already belongs to a live person at the company, merge into that person (0 new people).
  it("L.103.1: assigning a card whose phone a person already has → 0 new people, phones merged", async () => {
    const co = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ('ZZ Dedup Co', 'test') RETURNING id::text`)).rows[0]!.id;
    // Create a person with a known phone
    const existing = await addPerson(db as never, TEST_OWNER_USER_ID, co, personSchema.parse({ name: "Maria Reyes", phones: ["+526641041751"] }));
    const existingId = existing.person.id;
    // Insert a phone card with the same 10-digit tail but slightly different E.164 form (MX)
    const { rows: [pc] } = await db.query<{ id: string }>(
      `INSERT INTO perfume.phone_contacts (name, phones, phone_keys, emails, books, imported_at)
       VALUES ('Maria Reyes-Gomez', ARRAY['+526641041751'], ARRAY['6641041751'], '{}', null, now())
       RETURNING id::text`);
    const result = await assignPhoneContacts(db as never, TEST_OWNER_USER_ID, [pc!.id], co, {});
    // No new person created; phone contact merged into existing person
    expect(result.merged).toBe(1);
    expect(result.assigned).toBe(0);
    const countRow = (await db.query<{ n: number }>(`SELECT count(*)::int n FROM perfume.contact_people WHERE company_id = $1 AND archived_at IS NULL`, [co])).rows[0]!;
    expect(countRow.n).toBe(1); // still exactly 1 person
    // The phone card should be assigned to the existing person
    const pcRow = (await db.query<{ assigned_person_id: string | null }>(`SELECT assigned_person_id::text FROM perfume.phone_contacts WHERE id = $1`, [pc!.id])).rows[0]!;
    expect(pcRow.assigned_person_id).toBe(existingId);
  });

  // L.103.1c: name-match gate — only merge when names share a word.
  it("L.103.1c: card 'Jill Si' + existing 'Erin Lillis' same phone → 1 new person, merged=0", async () => {
    const co = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ('ZZ NameGate Co A', 'test') RETURNING id::text`)).rows[0]!.id;
    await addPerson(db as never, TEST_OWNER_USER_ID, co, personSchema.parse({ name: "Erin Lillis", phones: ["+15614001234"] }));
    const { rows: [pc] } = await db.query<{ id: string }>(
      `INSERT INTO perfume.phone_contacts (name, phones, phone_keys, emails, books, imported_at)
       VALUES ('Jill Si', ARRAY['+15614001234'], ARRAY['5614001234'], '{}', null, now())
       RETURNING id::text`);
    const result = await assignPhoneContacts(db as never, TEST_OWNER_USER_ID, [pc!.id], co, {});
    expect(result.merged).toBe(0);
    expect(result.assigned).toBe(1);
    const n = (await db.query<{ n: number }>(`SELECT count(*)::int n FROM perfume.contact_people WHERE company_id = $1 AND archived_at IS NULL`, [co])).rows[0]!.n;
    expect(n).toBe(2); // Erin Lillis + Jill Si as separate people
  });

  it("L.103.1c: card 'Rodrigo' + existing 'Rodrigo Arevalo' + 'Sandra Martinez' same phone → merged into Rodrigo Arevalo", async () => {
    const co = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ('ZZ NameGate Co B', 'test') RETURNING id::text`)).rows[0]!.id;
    const rodrigo = await addPerson(db as never, TEST_OWNER_USER_ID, co, personSchema.parse({ name: "Rodrigo Arevalo", phones: ["+526641041752"] }));
    await addPerson(db as never, TEST_OWNER_USER_ID, co, personSchema.parse({ name: "Sandra Martinez", phones: ["+526641041752"] }));
    const { rows: [pc] } = await db.query<{ id: string }>(
      `INSERT INTO perfume.phone_contacts (name, phones, phone_keys, emails, books, imported_at)
       VALUES ('Rodrigo', ARRAY['+526641041752'], ARRAY['6641041752'], '{}', null, now())
       RETURNING id::text`);
    const result = await assignPhoneContacts(db as never, TEST_OWNER_USER_ID, [pc!.id], co, {});
    expect(result.merged).toBe(1);
    expect(result.assigned).toBe(0);
    const pcRow = (await db.query<{ assigned_person_id: string | null }>(`SELECT assigned_person_id::text FROM perfume.phone_contacts WHERE id = $1`, [pc!.id])).rows[0]!;
    expect(pcRow.assigned_person_id).toBe(rodrigo.person.id);
  });

  // L.103.1d: same-name match — card finds existing person by name even with no shared phone/email.
  it("L.103.1d: existing 'Jill Si <jsi@lacoste.com>' (no phone) + card 'Jill Si' +852… → merged=1, assigned=0", async () => {
    const co = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ('ZZ NameOnly Co', 'test') RETURNING id::text`)).rows[0]!.id;
    const existing = await addPerson(db as never, TEST_OWNER_USER_ID, co, personSchema.parse({ name: "Jill Si", email: "jsi@lacoste.com" }));
    const { rows: [pc] } = await db.query<{ id: string }>(
      `INSERT INTO perfume.phone_contacts (name, phones, phone_keys, emails, books, imported_at)
       VALUES ('Jill Si', ARRAY['+85212345678'], ARRAY['2345678'], '{}', null, now())
       RETURNING id::text`);
    const result = await assignPhoneContacts(db as never, TEST_OWNER_USER_ID, [pc!.id], co, {});
    expect(result.merged).toBe(1);
    expect(result.assigned).toBe(0);
    const n = (await db.query<{ n: number }>(`SELECT count(*)::int n FROM perfume.contact_people WHERE company_id = $1 AND archived_at IS NULL`, [co])).rows[0]!.n;
    expect(n).toBe(1); // still exactly 1 person
    const pcRow = (await db.query<{ assigned_person_id: string | null }>(`SELECT assigned_person_id::text FROM perfume.phone_contacts WHERE id = $1`, [pc!.id])).rows[0]!;
    expect(pcRow.assigned_person_id).toBe(existing.person.id);
  });
});
