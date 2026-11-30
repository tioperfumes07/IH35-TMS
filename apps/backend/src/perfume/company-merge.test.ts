/** Owner 16:32 CT: one company, many contacts. Duplicate companies merge into one; the others are kept as its locations. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { companyLocations, duplicateGroups, mergeCompanies, mergeDuplicateGroups, mergeSamePeople, sameMailbox } from "./company-merge.service.js";
import { companyHistory } from "./leads.events.js";
import { unassignPersonPlacements } from "./assigned.service.js";

describe("same mailbox (pure)", () => {
  it("same name before the @ and a domain a typo apart is one mailbox; another name or another TLD is not", () => {
    expect(sameMailbox("mayra@bsfragrances.com", "mayra@bsfragances.com")).toBe(true);
    expect(sameMailbox("rajya@bsfragrances.com", "mayra@bsfragrances.com")).toBe(false);
    expect(sameMailbox("info@acme.com", "info@acme.net")).toBe(false);
    expect(sameMailbox("info@abc.com", "info@xyz.com")).toBe(false);
  });
});

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("company merge (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("3 'ZZ Van Cam' records → one company with all 3 salespeople, vendor + customer = both, 2 locations, history", async () => {
    const mk = async (name: string, role: string, city: string, phone: string | null) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role, city, phone) VALUES ($1, 'test', $2, $3, $4) RETURNING id::text`, [name, role, city, phone])).rows[0]!.id;
    const a = await mk("ZZ Van Cam", "vendor", "Miami", null);
    const b = await mk("ZZ Van Cam LLC", "customer", "Doral", "+1 305 111 2222");
    const c3 = await mk("ZZ VAN CAM, Inc.", "vendor", "Laredo", null);
    for (const [co, person] of [[a, "Ana Sales"], [b, "Beto Sales"], [c3, "Carla Sales"]] as const) {
      await db.query(`INSERT INTO perfume.contact_people (company_id, name) VALUES ($1::uuid, $2)`, [co, person]);
    }
    await db.query(`INSERT INTO perfume.contact_people (company_id, name) VALUES ($1::uuid, 'Ana Two')`, [a]); // a has the most people → stays
    const g = (await duplicateGroups(db)).find((x) => [x.keep.id, ...x.merge.map((m) => m.id)].includes(a))!;
    expect(g).toMatchObject({ companies: 3, keep: { id: a } });
    const r = await mergeDuplicateGroups(db as never, TEST_OWNER_USER_ID, [g.key]);
    expect(r).toMatchObject({ groups: 1, merged: 2, kept: [a] });
    const people = (await db.query(`SELECT name FROM perfume.contact_people WHERE company_id = $1 ORDER BY name`, [a])).rows.map((x) => x.name);
    expect(people).toEqual(["Ana Sales", "Ana Two", "Beto Sales", "Carla Sales"]);
    const keep = (await db.query(`SELECT role, phone, archived_at FROM perfume.contact_companies WHERE id = $1`, [a])).rows[0];
    expect(keep).toMatchObject({ role: "both", phone: "+1 305 111 2222", archived_at: null });
    expect((await companyLocations(db, a)).map((l) => l.city).sort()).toEqual(["Doral", "Laredo"]);
    expect((await db.query(`SELECT count(*)::int n FROM perfume.contact_companies WHERE id = ANY($1::uuid[]) AND archived_at IS NOT NULL AND merged_into_id = $2`, [[b, c3], a])).rows[0]!.n).toBe(2);
    const h = (await db.query(`SELECT action FROM perfume.lead_events WHERE action IN ('merged_into', 'merged_from') AND company_id = $1 ORDER BY action`, [a])).rows.map((x) => x.action);
    expect(h).toEqual(["merged_from", "merged_into", "merged_into"]);
    expect((await duplicateGroups(db)).find((x) => x.key === g.key)).toBeUndefined(); // nothing left to merge
  });

  it("owner 11-28 14:05 CT: merging as the app role (ih35_app) succeeds with an account-event row — append-only logs are not rewritten, the history still shows them", async () => {
    const mk = async (name: string) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role) VALUES ($1, 'test', 'customer') RETURNING id::text`, [name])).rows[0]!.id;
    const keep = await mk("ZZ Oberlender Keep");
    const dup = await mk("ZZ Oberlender Dup");
    await db.query(`INSERT INTO perfume.customer_account_events (company_id, kind, detail, created_by) VALUES ($1::uuid, 'changed', '{"t":"x"}'::jsonb, $2::uuid)`, [dup, TEST_OWNER_USER_ID]);
    await db.query(`INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by) VALUES ('company', $1::uuid, $1::uuid, 'created', '{}'::jsonb, $2::uuid)`, [dup, TEST_OWNER_USER_ID]);
    await db.query("SAVEPOINT as_app");
    await db.query("SET LOCAL ROLE ih35_app");
    const merged = await mergeCompanies(db as never, TEST_OWNER_USER_ID, keep, [dup], "test");
    expect(merged).toBe(1);
    const hist = (await companyHistory(db as never, keep)).map((e: { action: string }) => e.action);
    expect(hist).toContain("created"); // the duplicate's own history shows on the company that stays
    await db.query("RESET ROLE");
    await db.query("RELEASE SAVEPOINT as_app");
    expect((await db.query(`SELECT company_id::text FROM perfume.customer_account_events WHERE company_id = $1`, [dup])).rows).toHaveLength(1); // never rewritten
  });
  it("owner 16:47 CT: merge keeps EVERY phone and all the data — nothing replaced; the same person on both becomes one person", async () => {
    const ins = async (cols: Record<string, unknown>) => {
      const k = Object.keys(cols);
      return (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (${k.join(", ")}) VALUES (${k.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text`, Object.values(cols))).rows[0]!.id;
    };
    const a = await ins({ name: "ZZ Keep All A", source: "test", role: "vendor", phone: "(305) 555-0100", website: "https://a.example", address: "1 Main St", city: "Miami",
      categories: ["Perfume"], relationships: ["Vendor"], notes: "A note" });
    const b = await ins({ name: "ZZ Keep All B", source: "test", role: "customer", phone: "+1 305 555 0200", website: "https://b.example", address: "9 Other Rd", city: "Doral",
      categories: ["Cosmetics"], relationships: ["Customer"], brands: ["DIOR"], notes: "B note", approved_at: new Date().toISOString(), other_phones: ["+1 305 555 0300", "305-555-0100"] });
    // The same person on both companies (same mobile), one with an email, one with a second phone.
    await db.query(`INSERT INTO perfume.contact_people (company_id, name, email, phones) VALUES ($1::uuid, 'Zed Buyer', 'zed@keep-all.example', ARRAY['+1 786 555 0199'])`, [a]);
    await db.query(`INSERT INTO perfume.contact_people (company_id, name, title, phones, other_emails) VALUES ($1::uuid, NULL, 'Buyer', ARRAY['786-555-0199', '+52 81 5555 0101'], ARRAY['zed.home@keep-all.example'])`, [b]);
    await db.query(`INSERT INTO perfume.contact_people (company_id, name, email) VALUES ($1::uuid, 'Other Person', 'other@keep-all.example')`, [b]);

    expect(await mergeCompanies(db as never, TEST_OWNER_USER_ID, a, [b])).toBe(1);
    const k = (await db.query(`SELECT phone, other_phones, website, address, city, categories, relationships, brands, role, notes, approved_at IS NOT NULL AS approved
                                 FROM perfume.contact_companies WHERE id = $1`, [a])).rows[0];
    expect(k.phone).toBe("(305) 555-0100");                                   // A's main line kept, not replaced
    expect([...k.other_phones].sort()).toEqual(["+1 305 555 0200", "+1 305 555 0300"]); // B's lines kept; B's copy of A's line not doubled
    expect(k).toMatchObject({ website: "https://a.example", address: "1 Main St", city: "Miami", role: "both", approved: true });
    expect([...k.categories].sort()).toEqual(["Cosmetics", "Perfume"]);
    expect([...k.relationships].sort()).toEqual(["Customer", "Vendor"]);
    expect(k.brands).toEqual(["DIOR"]);
    expect(k.notes).toContain("A note"); expect(k.notes).toContain("B note");
    expect(k.notes).toContain("Website: https://b.example"); expect(k.notes).toContain("Address: 9 Other Rd, Doral");

    const people = (await db.query(`SELECT name, title, email, other_emails, phones FROM perfume.contact_people WHERE company_id = $1 AND archived_at IS NULL ORDER BY name NULLS LAST`, [a])).rows;
    expect(people).toHaveLength(2);
    expect(people[1]).toMatchObject({ name: "Zed Buyer", title: "Buyer", email: "zed@keep-all.example", other_emails: ["zed.home@keep-all.example"] });
    // Both copies of the same mobile collapse to one (by the last 10 digits) — whichever person row stayed; the Mexican line is added.
    expect(people[1].phones).toHaveLength(2);
    expect(people[1].phones.map((x: string) => x.replace(/\D/g, "").slice(-10)).sort()).toEqual(["7865550199", "8155550101"]);
    expect(people[0]).toMatchObject({ name: "Other Person", email: "other@keep-all.example" });
    const acts = (await companyHistory(db as never, a)).map((e: { action: string }) => e.action);
    expect(acts).toEqual(expect.arrayContaining(["merged_from", "person_merged"]));
    // B itself is untouched as A's location.
    expect((await db.query(`SELECT phone, address, merged_into_id::text m FROM perfume.contact_companies WHERE id = $1`, [b])).rows[0]).toEqual({ phone: "+1 305 555 0200", address: "9 Other Rd", m: a });
  });

  it("owner 16:58 CT: the duplicate's Google place moves to the company that stays (unique place id) — no 23505, history says from where", async () => {
    const mk = async (name: string, place: string | null) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role, google_place_id) VALUES ($1, 'test', 'customer', $2) RETURNING id::text`, [name, place])).rows[0]!.id;
    const keep = await mk("ZZ Kalli Trade BV", null);
    const dup = await mk("ZZ Kalli Trade (distributor)", "zz-place-kalli");
    expect(await mergeCompanies(db as never, TEST_OWNER_USER_ID, keep, [dup])).toBe(1);
    expect((await db.query(`SELECT id::text, google_place_id FROM perfume.contact_companies WHERE id = ANY($1::uuid[]) ORDER BY name`, [[keep, dup]])).rows)
      .toEqual([{ id: dup, google_place_id: null }, { id: keep, google_place_id: "zz-place-kalli" }]);
    const ev = (await db.query<{ detail: Record<string, unknown> }>(`SELECT detail FROM perfume.lead_events WHERE company_id = $1 AND action = 'merged_from'`, [keep])).rows[0]!;
    expect(ev.detail).toMatchObject({ google_place_id: { from_company: dup, value: "zz-place-kalli" } });
  });

  // L.71.3 (2026-11-30): merged_into event must store detail.people with IDs of moved people (email undo fix).
  it("L.71.3 email company merge → merged_into detail.people contains both person IDs", async () => {
    const emailCo = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role) VALUES ('zz.test@emailco.example', 'test', 'lead') RETURNING id::text`)).rows[0]!.id;
    const realCo = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role) VALUES ('ZZ Email Co Real', 'test', 'lead') RETURNING id::text`)).rows[0]!.id;
    const p1 = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_people (company_id, name) VALUES ($1::uuid, 'ZZ Email P1') RETURNING id::text`, [emailCo])).rows[0]!.id;
    const p2 = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_people (company_id, name) VALUES ($1::uuid, 'ZZ Email P2') RETURNING id::text`, [emailCo])).rows[0]!.id;
    await mergeCompanies(db as never, TEST_OWNER_USER_ID, realCo, [emailCo]);
    const ev = (await db.query<{ detail: { into: string; people: string[] } }>(
      `SELECT detail FROM perfume.lead_events WHERE entity_id = $1::uuid AND action = 'merged_into'`, [emailCo])).rows[0];
    expect(ev?.detail.people?.sort()).toEqual([p1, p2].sort());
    expect(ev?.detail.into).toBe(realCo);
    // People actually moved to realCo
    const on = (await db.query(`SELECT id::text FROM perfume.contact_people WHERE company_id = $1::uuid AND id = ANY($2::uuid[]) AND archived_at IS NULL`, [realCo, [p1, p2]])).rows;
    expect(on).toHaveLength(2);
  });

  // L.71.3: person_moved_in undo → person moves back; refuses if person moved again; writes lead_event.
  it("L.71.3 unassignPersonPlacements: person goes back to from_company; refused when moved again; lead_event written", async () => {
    const co1 = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role) VALUES ('ZZ Undo Co1', 'test', 'lead') RETURNING id::text`)).rows[0]!.id;
    const co2 = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role) VALUES ('ZZ Undo Co2', 'test', 'lead') RETURNING id::text`)).rows[0]!.id;
    const co3 = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role) VALUES ('ZZ Undo Co3', 'test', 'lead') RETURNING id::text`)).rows[0]!.id;
    const person = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_people (company_id, name) VALUES ($1::uuid, 'ZZ Undo Person') RETURNING id::text`, [co1])).rows[0]!.id;
    const personMovedAgain = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_people (company_id, name) VALUES ($1::uuid, 'ZZ Already Moved') RETURNING id::text`, [co1])).rows[0]!.id;
    // Write a person_moved_in event manually for `person` (from co1 → co2).
    const ev = (await db.query<{ id: string }>(
      `INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by)
         VALUES ('person', $1::uuid, $2::uuid, 'person_moved_in', jsonb_build_object('name','ZZ Undo Person','from_company',$3::text), $4::uuid)
       RETURNING id::text`, [person, co2, co1, TEST_OWNER_USER_ID])).rows[0]!.id;
    // Actually move the person to co2 so the state matches.
    await db.query(`UPDATE perfume.contact_people SET company_id = $1::uuid WHERE id = $2::uuid`, [co2, person]);
    // Write a person_moved_in event for `personMovedAgain` (from co1 → co2).
    const evMoved = (await db.query<{ id: string }>(
      `INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by)
         VALUES ('person', $1::uuid, $2::uuid, 'person_moved_in', jsonb_build_object('name','ZZ Already Moved','from_company',$3::text), $4::uuid)
       RETURNING id::text`, [personMovedAgain, co2, co1, TEST_OWNER_USER_ID])).rows[0]!.id;
    // But move personMovedAgain to co3 (simulating a second move), so undo should refuse.
    await db.query(`UPDATE perfume.contact_people SET company_id = $1::uuid WHERE id = $2::uuid`, [co3, personMovedAgain]);
    const result = await unassignPersonPlacements(db as never, TEST_OWNER_USER_ID, [ev, evMoved]);
    expect(result.undone).toBe(1);
    expect(result.refused).toBe(1);
    // Person is back on co1
    const cur = (await db.query(`SELECT company_id::text FROM perfume.contact_people WHERE id = $1::uuid AND archived_at IS NULL`, [person])).rows[0];
    expect(cur?.company_id).toBe(co1);
    // A lead_event was written for the undo
    const undoEv = (await db.query(`SELECT action FROM perfume.lead_events WHERE entity_id = $1::uuid AND action = 'person_moved_in' AND company_id = $2::uuid`, [person, co1])).rows;
    expect(undoEv.length).toBeGreaterThanOrEqual(1);
  });

  it("owner 17:53 CT B&S: Mayra twice (typo domain), Rajya twice, Zahid twice → one each; the office line never merges two people; repeats cleaned", async () => {
    const co = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source, role, phone, domain) VALUES ('ZZ BS Fragrances', 'test', 'vendor', '+1 (718) 779-7070', 'zzbsfragrances.com') RETURNING id::text`)).rows[0]!.id;
    const add = async (name: string | null, email: string | null, phones: string[], n = 0) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_people (company_id, name, email, phones, email_count) VALUES ($1, $2, $3, $4, $5) RETURNING id::text`, [co, name, email, phones, n])).rows[0]!.id;
    const mayra = await add("Mayra Pastuizaca", "mayra@zzbsfragrances.com", ["+1 (718) 779-7070"], 175);
    await add("B&S Fragances Mayra", "mayra@zzbsfragances.com", []);
    await add("Rajya", "rajya@zzbsfragrances.com", [], 3);
    await add("Rajya B&S Fragances Facturas", "rajya@zzbsfragances.com", []);
    await add("Zahid", "zahid@zzbsfragrances.com", ["+1 (718) 779-7070"], 8);
    await add("Zahid", null, ["+12129200617"]);
    const saleem = await add("Saleem Khan", "saleem@zzbsfragrances.com", ["(917) 361-7220", "+1 (718) 779-7070", "+19173617220"], 331);
    await add(null, "anita@zzbsfragrances.com", ["+1 (718) 779-7070"], 17);
    await add("Maria", "maria@zzbsfragrances.com", ["+1 (718) 779-7070"], 123);
    await add("Front Desk", null, ["+1 (718) 779-7070"]);
    const merged = await mergeSamePeople(db as never, TEST_OWNER_USER_ID, co);
    expect(merged).toBe(3);
    const live = (await db.query<{ name: string | null; email: string | null; other_emails: string[]; phones: string[] }>(
      `SELECT name, email, other_emails, phones FROM perfume.contact_people WHERE company_id = $1 AND archived_at IS NULL ORDER BY email NULLS LAST, name`, [co])).rows;
    expect(live.map((p) => p.email)).toEqual(["anita@zzbsfragrances.com", "maria@zzbsfragrances.com", "mayra@zzbsfragrances.com", "rajya@zzbsfragrances.com",
      "saleem@zzbsfragrances.com", "zahid@zzbsfragrances.com", null]);
    expect(live.find((p) => p.email === "mayra@zzbsfragrances.com")!.other_emails).toEqual(["mayra@zzbsfragances.com"]);
    expect(live.find((p) => p.email === "zahid@zzbsfragrances.com")!.phones.sort()).toEqual(["+1 (718) 779-7070", "+12129200617"].sort());
    // The office line is on Front Desk, Maria, Anita … — still separate people.
    expect(live.find((p) => p.email === null)!.name).toBe("Front Desk");
    expect((await db.query(`SELECT phones FROM perfume.contact_people WHERE id = $1`, [saleem])).rows[0].phones).toEqual(["(917) 361-7220", "+1 (718) 779-7070"]);
    expect((await db.query(`SELECT archived_at IS NULL AS live FROM perfume.contact_people WHERE id = $1`, [mayra])).rows[0].live).toBe(true);
  });
});

