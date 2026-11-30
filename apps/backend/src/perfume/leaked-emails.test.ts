/** Owner 2026-11-28 20:04 / 20:05 CT: Leaked emails view, All contacts A–Z, assign one or several to a company. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { assignPeopleSchema, assignPeopleToCompany, listContactsView } from "./leaked-emails.service.js";

describe("assign input", () => {
  it("needs a company and at least one person or phone card", () => {
    const co = "00000000-0000-4000-8000-000000000001";
    expect(assignPeopleSchema.safeParse({ ids: [co], company_id: co }).success).toBe(true);
    expect(assignPeopleSchema.safeParse({ phone_card_ids: [co], company_id: co }).success).toBe(true);
    expect(assignPeopleSchema.safeParse({ company_id: co }).success).toBe(false);
  });
});

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("contacts view + assign (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  const co = async (name: string) => (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ($1, 'ZZLEAK') RETURNING id::text`, [name])).rows[0]!.id;
  const person = async (company: string, email: string, name: string | null = null) =>
    (await db.query<{ id: string }>(`INSERT INTO perfume.contact_people (company_id, email, name) VALUES ($1, $2, $3) RETURNING id::text`, [company, email, name])).rows[0]!.id;
  const leak = (company: string, person: string | null, list: string) => db.query(
    `INSERT INTO perfume.contact_origins (company_id, person_id, occurred_on, how, source, sender_email)
     VALUES ($1, $2, '2024-05-01', 'Copied on vendor email', $3, 'seller@zzleak.com')`, [company, person, list]);

  // Live 2026-11-30 16:19 CT contacts/view 2,215–3,688 ms: the undo look-up ran once per person × origin row. Now read once as a set —
  // still the LATEST person_moved_in whose from-company is a live email-only record, and nothing for any other move.
  it("undo link = the person's latest move out of a live email-only record; none for other moves", async () => {
    const from = await co("zz-undo@zzleak-mail.com"); const other = await co("ZZLeak Real Co"); const to = await co("ZZLeak Undo Target");
    const pA = await person(to, "zz-a@zzleakundo.com", "A"); const pB = await person(to, "zz-b@zzleakundo.com", "B");
    const ev = async (pid: string, fromCo: string, at: string) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by, created_at)
       VALUES ('person', $1::uuid, $2::uuid, 'person_moved_in', jsonb_build_object('from_company', $3::text), $4::uuid, $5::timestamptz) RETURNING id::text`,
      [pid, to, fromCo, TEST_OWNER_USER_ID, at])).rows[0]!.id;
    await ev(pA, from, "2026-11-01T10:00:00Z"); const latest = await ev(pA, from, "2026-11-02T10:00:00Z");
    await ev(pB, other, "2026-11-02T10:00:00Z");
    const rows = (await listContactsView(db as never)).rows;
    expect(rows.find((r) => r.id === pA)?.undo_event_id).toBe(latest);
    expect(rows.find((r) => r.id === pB)?.undo_event_id ?? null).toBeNull();
  });

  it("one row per leaked email with its status; All contacts adds unassigned phone cards; assign merges an email-only record and moves a person with its leak list", async () => {
    const target = await co("ZZLeak Target Perfumes");
    const solo = await co("zz-solo@zzleak-gmail.com"); const soloP = await person(solo, "zz-solo@zzleak-gmail.com"); await leak(solo, null, "ZZ list 1");
    const lead = await co("ZZLeak Lead Co"); const keepP = await person(lead, "zz-keep@zzleakco.com", "Keep"); const moveP = await person(lead, "zz-move@zzleakco.com", "Move");
    await leak(lead, moveP, "ZZ list 2");
    await db.query(`INSERT INTO perfume.phone_contacts (name, phones, import_key) VALUES ('ZZLeak Card', ARRAY['+1 (956) 555-0199'], 'zzleak|1|')`);
    const leaked = await listContactsView(db as never, "leaked");
    const mine = leaked.rows.filter((r) => (r.email ?? "").includes("zzleak"));
    expect(mine.map((r) => [r.email, r.status]).sort()).toEqual([["zz-move@zzleakco.com", "lead"], ["zz-solo@zzleak-gmail.com", "pending"]]);
    expect(mine.find((r) => r.email === "zz-move@zzleakco.com")).toMatchObject({ lists: "ZZ list 2", sources: ["Leaked"] });
    const all = await listContactsView(db as never);
    expect(all.rows.find((r) => r.name === "ZZLeak Card")).toMatchObject({ kind: "phone_card", status: "pending", sources: ["Phone"] });
    expect(all.rows.some((r) => r.email === "zz-keep@zzleakco.com")).toBe(true);
    // A–Z, case-insensitive, people and phone cards in one order (one shared collator, owner 20:05 CT "alphabetical order").
    const key = (r: { name: string | null; email: string | null }) => r.name ?? r.email ?? "";
    const names = all.rows.map(key);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })));
    const card = all.rows.find((r) => r.name === "ZZLeak Card")!.id;
    const res = await assignPeopleToCompany(db as never, TEST_OWNER_USER_ID, [soloP, moveP], target, [card]);
    expect(res).toMatchObject({ merged_records: 1, moved: 1, already_there: 0 });
    const at = async (id: string) => (await db.query(`SELECT company_id::text FROM perfume.contact_people WHERE id = $1`, [id])).rows[0].company_id;
    expect(await at(soloP)).toBe(target); expect(await at(moveP)).toBe(target); expect(await at(keepP)).toBe(lead);
    expect((await db.query(`SELECT source FROM perfume.contact_origins WHERE company_id = $1 AND source_kind = 'Leaked email' ORDER BY source`, [target])).rows.map((r) => r.source))
      .toEqual(["ZZ list 1", "ZZ list 2"]);
    expect((await db.query(`SELECT assigned_company_id::text FROM perfume.phone_contacts WHERE id = $1`, [card])).rows[0].assigned_company_id).toBe(target);
    expect((await db.query(`SELECT archived_at IS NOT NULL a FROM perfume.contact_companies WHERE id = $1`, [solo])).rows[0].a).toBe(true);
  });
});
