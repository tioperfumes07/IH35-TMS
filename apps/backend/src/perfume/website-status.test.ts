/** ROUND 144.3 — website status beside the website; and a text search finds every company that exists, with its state. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { contactWhere, listContacts } from "./contacts.service.js";
import { setWebsiteStatus, websiteStatusBody, WebsiteStatusError } from "./website-status.service.js";

const ID = "11111111-1111-4111-8111-111111111111";
function fakeDb(row: Record<string, unknown> | undefined) {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const query = async (sql: string, params: unknown[] = []) => { calls.push({ sql, params }); return { rows: /^SELECT website/.test(sql.trim()) && row ? [row] : [], rowCount: 1 }; };
  return { db: { query } as never, calls };
}

describe("website status (no database)", () => {
  it("accepts ok / dead / parked only", () => {
    expect(websiteStatusBody.safeParse({ status: "dead", checked_at: "2026-12-14T07:20:00Z", detail: "the domain does not exist" }).success).toBe(true);
    expect(websiteStatusBody.safeParse({ status: "gone" }).success).toBe(false);
    expect(websiteStatusBody.safeParse({ status: "dead", website: null }).success).toBe(false);   // the website is not this route's to change
    expect(websiteStatusBody.safeParse({ status: "dead", checked_at: "yesterday" }).success).toBe(false);
  });
  it("stores the status beside the website and never touches the website", async () => {
    const { db, calls } = fakeDb({ website: "www.taishico.com", website_status: null, website_checked_at: null, website_status_detail: null });
    const r = await setWebsiteStatus(db, "u1", ID, { status: "dead", checked_at: "2026-12-14T07:20:00Z", detail: "the domain does not exist" });
    expect(r).toEqual({ company_id: ID, website: "www.taishico.com", website_status: "dead", website_checked_at: "2026-12-14T07:20:00.000Z", website_status_detail: "the domain does not exist", changed: true });
    const upd = calls.find((c) => /^UPDATE perfume\.contact_companies/.test(c.sql.trim()))!;
    expect(upd.sql).toMatch(/SET website_status = \$2, website_checked_at = \$3, website_status_detail = \$4, updated_at = now\(\) WHERE id = \$1::uuid/);
    expect(upd.sql).not.toMatch(/\bwebsite = |\bdomain = /);
    expect(calls.some((c) => /INSERT INTO perfume\.lead_events/.test(c.sql) && c.params[3] === "website_status_set")).toBe(true);
    expect(calls.some((c) => /DELETE/i.test(c.sql))).toBe(false);
  });
  it("the same status, time and detail again changes nothing", async () => {
    const { db, calls } = fakeDb({ website: "www.taishico.com", website_status: "dead", website_checked_at: new Date("2026-12-14T07:20:00Z"), website_status_detail: "the domain does not exist" });
    const r = await setWebsiteStatus(db, "u1", ID, { status: "dead", checked_at: "2026-12-14T07:20:00Z", detail: "the domain does not exist" });
    expect(r.changed).toBe(false);
    expect(calls.filter((c) => !/^SELECT/.test(c.sql.trim()))).toHaveLength(0);
  });
  it("refuses a company that is not there, and one with no website", async () => {
    await expect(setWebsiteStatus(fakeDb(undefined).db, "u1", ID, { status: "dead" })).rejects.toMatchObject({ code: "not_found" });
    const e = await setWebsiteStatus(fakeDb({ website: "  ", website_status: null, website_checked_at: null, website_status_detail: null }).db, "u1", ID, { status: "dead" }).catch((x) => x);
    expect(e).toBeInstanceOf(WebsiteStatusError); expect(e.code).toBe("no_website");
  });
});

describe("contacts search: a company that exists is findable", () => {
  const sql = (q: Parameters<typeof contactWhere>[0]) => contactWhere(q).where.join(" AND ");
  it("a text search leaves out neither archived companies nor hidden research leads", () => {
    const found = sql({ q: "peony", any_state: true });
    expect(found).not.toContain("co.archived_at IS NULL"); expect(found).not.toContain("co.approved_at IS NULL AND NOT");
    expect(found).toContain("lower(co.name) LIKE $1");
  });
  it("without a search text, and for a mailing audience, the lists are as before", () => {
    for (const q of [{ any_state: true }, { q: "peony" }, { q: "  ", any_state: true }]) {
      expect(sql(q)).toContain("co.archived_at IS NULL"); expect(sql(q)).toContain("NOT (co.approved_at IS NULL AND NOT");
    }
    expect(sql({ q: "peony", any_state: true, stage: "deleted" })).toContain("co.archived_at IS NOT NULL AND co.merged_into_id IS NULL");
  });
});

describe.skipIf(process.env.GITHUB_ACTIONS !== "true" && process.env.RESEARCH_LEDGER_PG !== "1")("website status and search (real Postgres, rolled back)", () => {
  let db: pg.Client; const id: Record<string, string> = {};
  const company = async (key: string, cols: Record<string, string | null> = {}) => {
    const c = { name: `ZZFind ${key}`, source: "ZZFINDTEST", ...cols }; const keys = Object.keys(c);
    id[key] = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id::text`, Object.values(c))).rows[0]!.id;
  };
  beforeAll(async () => {
    if (process.env.GITHUB_ACTIONS === "true") await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    await company("live", { website: "www.zzfind.test" }); await db.query(`UPDATE perfume.contact_companies SET approved_at = now() WHERE id = $1::uuid`, [id.live]);
    await company("research");                                   // not approved, nothing of the owner's own: hidden from lists
    await company("deleted"); await db.query(`UPDATE perfume.contact_companies SET archived_at = now() WHERE id = $1::uuid`, [id.deleted]);
    await company("merged"); await db.query(`UPDATE perfume.contact_companies SET archived_at = now(), merged_into_id = $2::uuid, merged_at = now() WHERE id = $1::uuid`, [id.merged, id.live]);
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("the list without a search shows the live company only; a search finds all four, each with its state", async () => {
    const plain = (await listContacts(db as never, { limit: 500, any_state: true })).rows as Array<{ name: string }>;
    expect(plain.filter((r) => r.name.startsWith("ZZFind ")).map((r) => r.name)).toEqual(["ZZFind live"]);
    const hit = (await listContacts(db as never, { q: "zzfind", any_state: true })).rows as Array<{ name: string; record_state: string }>;
    expect(Object.fromEntries(hit.map((r) => [r.name.slice(7), r.record_state]))).toEqual({
      live: "live", research: "research lead (hidden from lists)", deleted: "deleted", merged: "merged into ZZFind live" });
    expect(((await listContacts(db as never, { q: "zzfind" })).rows as Array<{ name: string }>).map((r) => r.name)).toEqual(["ZZFind live"]);
  });
  it("marks the site dead, keeps the website, and logs the change; the migration's columns and check exist", async () => {
    const r = await setWebsiteStatus(db, null as never, id.live!, { status: "dead", checked_at: "2026-12-14T07:20:00Z", detail: "the domain does not exist" });
    expect(r.changed).toBe(true);
    const row = (await db.query(`SELECT website, website_status, website_checked_at, website_status_detail FROM perfume.contact_companies WHERE id = $1::uuid`, [id.live])).rows[0];
    expect(row).toMatchObject({ website: "www.zzfind.test", website_status: "dead", website_status_detail: "the domain does not exist" });
    expect((await setWebsiteStatus(db, null as never, id.live!, { status: "dead", checked_at: "2026-12-14T07:20:00Z", detail: "the domain does not exist" })).changed).toBe(false);
    expect((await db.query(`SELECT count(*)::int AS n FROM perfume.lead_events WHERE company_id = $1::uuid AND action = 'website_status_set'`, [id.live])).rows[0].n).toBe(1);
    await db.query("SAVEPOINT s");
    await expect(db.query(`UPDATE perfume.contact_companies SET website_status = 'gone' WHERE id = $1::uuid`, [id.live])).rejects.toThrow(/contact_companies_website_status_chk/);
    await db.query("ROLLBACK TO SAVEPOINT s");
    await expect(setWebsiteStatus(db, null as never, id.deleted!, { status: "dead" })).rejects.toMatchObject({ code: "not_found" });
  });
});
