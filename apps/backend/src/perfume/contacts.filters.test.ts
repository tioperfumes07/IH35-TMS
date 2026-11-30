/**
 * Owner 2026-11-26 15:56 CT: "the boxes are not drop down filter combobox so i can typ city etc." — the contacts list
 * filters by any of several countries / states / cities / categories / sources, and each box lists its values with counts.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { importRecords, importRecordSchema } from "./contacts.import.js";
import { contactFacets, listContacts } from "./contacts.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
describeIntegration("contacts filter boxes (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    await db.query("UPDATE perfume.contact_companies SET archived_at = now() WHERE archived_at IS NULL");
    const rec = (name: string, city: string, state: string, country: string, cat: string) =>
      importRecordSchema.parse({ people: [], origins: [], company: { name, city, state, country, main_category: cat, source: "FILTERTEST" } });
    await importRecords(db as never, [rec("ZZ Rosa", "Nuevo Laredo", "Tamps.", "MX", "Perfume"), rec("ZZ Sol", "Laredo", "TX", "US", "Duty free"),
      rec("ZZ Luna", "Laredo", "TX", "US", "Perfume")], TEST_OWNER_USER_ID);
  });
  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("each box lists its values with counts; several picks in a box are OR, boxes together are AND", async () => {
    const f = await contactFacets(db as never, {});
    expect(f.city).toEqual(expect.arrayContaining([{ value: "Laredo", count: 2 }, { value: "Nuevo Laredo", count: 1 }]));
    expect(f.category).toEqual(expect.arrayContaining([{ value: "Perfume", count: 2 }]));
    expect((await listContacts(db as never, { cities: ["Laredo", "Nuevo Laredo"] })).total).toBe(3);
    expect((await listContacts(db as never, { cities: ["Laredo"], categories: ["Perfume"] })).rows.map((r) => r.name)).toEqual(["ZZ Luna"]);
    // A box's own pick never narrows its own list (the other cities stay pickable).
    expect((await contactFacets(db as never, { cities: ["Laredo"] })).city.map((x) => x.value)).toEqual(expect.arrayContaining(["Laredo", "Nuevo Laredo"]));
    expect((await contactFacets(db as never, { cities: ["Laredo"] })).country).toEqual([{ value: "US", count: 2 }]);
  });

  it("the rest of the boxes: region, customer type, status, trade show, email / phone (owner 2026-11-26 16:59 CT)", async () => {
    await db.query(`UPDATE perfume.contact_companies SET region = 'Laredo', customer_type = 'Duty free', status = 'active', phone = '9565550100' WHERE name = 'ZZ Sol' AND archived_at IS NULL`);
    const rosa = (await db.query<{ id: string }>(`SELECT id FROM perfume.contact_companies WHERE name = 'ZZ Rosa' AND archived_at IS NULL`)).rows[0].id;
    await db.query(`INSERT INTO perfume.contact_people (company_id, name, email) VALUES ($1, 'Rosa', 'rosa@zz.test')`, [rosa]);
    const show = (await db.query<{ id: string }>(`INSERT INTO perfume.trade_shows (name, starts_on) VALUES ('ZZ Expo', '2027-01-26') RETURNING id`)).rows[0].id;
    await db.query(`INSERT INTO perfume.trade_show_contacts (show_id, company_id) VALUES ($1, $2)`, [show, rosa]);
    const f = await contactFacets(db as never, {});
    expect(f.ctype).toEqual([{ value: "Duty free", count: 1 }]);
    expect(f.show).toEqual([{ value: "ZZ Expo", count: 1 }]);
    expect(f.reach).toEqual(expect.arrayContaining([{ value: "Has email", count: 1 }, { value: "Phone only", count: 1 }, { value: "No email or phone", count: 1 }]));
    expect((await listContacts(db as never, { ctypes: ["Duty free"] })).rows.map((r) => r.name)).toEqual(["ZZ Sol"]);
    expect((await listContacts(db as never, { regions: ["Laredo"], statuses: ["active"] })).rows.map((r) => r.name)).toEqual(["ZZ Sol"]);
    expect((await listContacts(db as never, { shows: ["ZZ Expo"] })).rows.map((r) => r.name)).toEqual(["ZZ Rosa"]);
    expect((await listContacts(db as never, { reach: ["No email or phone"] })).rows.map((r) => r.name)).toEqual(["ZZ Luna"]);
  });

  it("owner 17:46 CT: Leads source tabs — Tel Contacts, TIO Emails, Leaked, Research; a company from two sources is in both; approved is in none", async () => {
    const mk = async (name: string, hows: string[], approved = false) => {
      const id = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source, role, approved_at) VALUES ($1, 'ORIGINTEST', 'customer', $2) RETURNING id::text`,
        [name, approved ? new Date() : null])).rows[0]!.id;
      for (const how of hows) await db.query(`INSERT INTO perfume.contact_origins (company_id, how, source) VALUES ($1, $2, 'ORIGINTEST')`, [id, how]);
      return id;
    };
    await mk("ZZO Phone Only", ["Phone contacts"]);
    await mk("ZZO Phone And Mail", ["Phone contacts", "Email"]);
    await mk("ZZO Signature", ["Email signature"]);
    await mk("ZZO Leaked", ["Copied on vendor email"]);
    await mk("ZZO Kumar", ["Kumar list"]);
    await mk("ZZO Research", ["BBB", "Contact info lookup"]);
    await mk("ZZO Approved Phone", ["Phone contacts"], true);
    // A phone contact assigned later to a person of an email company: that company is from his phones too.
    const mailCo = await mk("ZZO Mail Then Phone", ["Email"]);
    const person = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_people (company_id, name) VALUES ($1, 'Zzo Person') RETURNING id::text`, [mailCo])).rows[0]!.id;
    await db.query(`INSERT INTO perfume.phone_contacts (name, phones, import_key, assigned_person_id, assigned_at) VALUES ('Zzo Person', ARRAY['+15555550123'], 'zzo-key-1', $1, now())`, [person]);
    const names = async (origin: "phone" | "email" | "leaked" | "research") =>
      (await listContacts(db as never, { stage: "lead", origin, sources: ["ORIGINTEST"], limit: 50 })).rows.map((r) => r.name).sort();
    expect(await names("phone")).toEqual(["ZZO Mail Then Phone", "ZZO Phone And Mail", "ZZO Phone Only"]);
    expect(await names("email")).toEqual(["ZZO Mail Then Phone", "ZZO Phone And Mail", "ZZO Signature"]);
    expect(await names("leaked")).toEqual(["ZZO Kumar", "ZZO Leaked"]);
    expect(await names("research")).toEqual(["ZZO Research"]);
  });

  it("L.71.1: batched facets pre-aggregate reach/how/kind via MATERIALIZED JOIN — same values as correlated subqueries", async () => {
    // Insert a company with an origin row so the `how` and `kind` facets have data.
    const id = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role) VALUES ('ZZL71 HowTest', 'L71TEST', 'vendor') RETURNING id::text`)).rows[0]!.id;
    // source_kind is a GENERATED column (perfume.lead_source_kind(how, source)) on both tables — never written.
    await db.query(`INSERT INTO perfume.contact_origins (company_id, how, source) VALUES ($1, 'Trade show', 'L71TEST')`, [id]);
    const kindOf = (await db.query<{ k: string }>(`SELECT source_kind AS k FROM perfume.contact_origins WHERE company_id = $1`, [id])).rows[0]!.k;
    const f = await contactFacets(db as never, { sources: [] });
    // reach: pre-aggregated from contact_people; this company has no people → 'No email or phone'
    expect(f.reach.map((x) => x.value)).toContain("No email or phone");
    // how: pre-aggregated from contact_origins (array_agg(how ORDER BY occurred_on NULLS LAST, created_at)[1])
    expect(f.how.map((x) => x.value)).toContain("Trade show");
    // kind: pre-aggregated as array_agg(DISTINCT source_kind) from contact_origins ∪ contact_companies.source_kind
    expect(f.kind.map((x) => x.value)).toContain(kindOf);
  });
});

