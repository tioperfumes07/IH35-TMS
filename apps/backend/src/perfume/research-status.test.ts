/** ROUND 143.3 — research status per company: found / not public / not finished. */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { METHODS } from "./contact-match.rules.js";
import { contactWhere } from "./contacts.service.js";
import { listResearchStatus, researchStatusCounts, statusQuery } from "./research-status.service.js";
import { METHOD_OF, companyResearchStatus, methodsTried, researchStatusCte } from "./research-status.sql.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
/** The method names in the backfill payload manifest (expected_summary_after_all.by_method). */
const BACKFILLED = ["exa_exact_email", "owner_contacts", "owner_mail", "page_read", "t3_page_read", "web_search"];
/** One attempt name per method: the six backfilled names cover four methods; the other three have only their own name. */
const EVERY = ["owner_mail", "page_read", "exa_exact_email", "web_search", "tenant_pages", "registry", "linkedin"];

describe("research status rule", () => {
  it("the mapping table covers every backfilled method name, and only points at real methods", () => {
    for (const name of BACKFILLED) expect(METHODS).toContain(METHOD_OF[name]);
    for (const m of METHODS) expect(METHOD_OF[m]).toBe(m);
    expect(methodsTried(BACKFILLED)).toEqual(["owner_data", "own_site", "exact_email_search", "name_place_search"]);
    expect(methodsTried(EVERY)).toEqual([...METHODS]);
    expect(methodsTried(["mystery"])).toEqual([]);
  });
  it("found = nothing blank, whatever was tried", () => {
    expect(companyResearchStatus([], []).status).toBe("found");
    expect(companyResearchStatus([], EVERY).status).toBe("found");
  });
  it("not public = something blank and every method tried", () => {
    expect(companyResearchStatus(["phone"], EVERY)).toEqual({ status: "not_public", tried: [...METHODS], pending: [] });
  });
  it("not finished = something blank and a method never tried; zero attempts is never not public", () => {
    expect(companyResearchStatus(["phone"], [])).toMatchObject({ status: "not_finished", pending: [...METHODS] });
    expect(companyResearchStatus(["named person"], BACKFILLED)).toMatchObject({ status: "not_finished", pending: ["tenant_pages", "registry", "linkedin"] });
  });
  it("leaving out any one method is never not public", () => {
    for (const m of METHODS) {
      const r = companyResearchStatus(["address"], EVERY.filter((a) => METHOD_OF[a] !== m));
      expect(r.status, `without ${m}`).toBe("not_finished");
      expect(r.pending).toEqual([m]);
    }
  });
  it("the SQL names every method and every mapped name", () => {
    const sql = researchStatusCte("true");
    for (const m of METHODS) expect(sql).toContain(`'${m}'`);
    for (const name of BACKFILLED) expect(sql).toContain(`('${name}', '${METHOD_OF[name]}')`);
  });
  it("the query accepts the three statuses only", () => {
    expect(statusQuery.safeParse({ status: "not_finished", limit: "50" }).success).toBe(true);
    expect(statusQuery.safeParse({ status: "none" }).success).toBe(false);
    expect(statusQuery.safeParse({}).data).toMatchObject({ limit: 200 });
  });
  it("guard: not_public cannot be returned while a method has no attempt", () => {
    const guard = path.join(ROOT, "tools/guards/research-status-not-public-needs-all-methods.mjs");
    expect(execFileSync("node", [guard], { encoding: "utf8" })).toMatch(/research-status-not-public-needs-all-methods OK/);
    expect(execFileSync("node", [guard, "--selftest"], { encoding: "utf8" })).toMatch(/selftest OK \(7 plants caught\)/);
  });
  it("the Contacts list filter reads the same SQL", () => {
    const { where, args } = contactWhere({ research: ["not_finished"] });
    expect(args).toEqual([["not_finished"]]);
    expect(where.join(" AND ")).toContain(`res.status = ANY($1::text[])`);
    expect(contactWhere({}).where.join(" ")).not.toContain("res.status");
  });
});

describe.skipIf(process.env.GITHUB_ACTIONS !== "true" && process.env.RESEARCH_LEDGER_PG !== "1")("research status (real Postgres, rolled back)", () => {
  let db: pg.Client; const id: Record<string, string> = {};
  const company = async (key: string, cols: Record<string, string | null> = {}) => {
    const c = { name: `ZZStatus ${key}`, source: "ZZSTATUSTEST", ...cols };
    const keys = Object.keys(c);
    id[key] = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (${keys.join(", ")}, approved_at) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}, now()) RETURNING id::text`, Object.values(c))).rows[0]!.id;
  };
  const attempts = (key: string, names: string[]) => db.query(
    `INSERT INTO perfume.research_attempts (company_id, method, query, result_count) SELECT $1::uuid, m, 'q', 0 FROM unnest($2::text[]) m`, [id[key], names]);
  const FULL = { phone: "787-269-2656", address: "1 Calle Sol", website: "https://zzstatus.test" };
  const mine = async (status?: "found" | "not_public" | "not_finished") =>
    (await listResearchStatus(db, { status, limit: 2000 })).rows.filter((r) => r.name.startsWith("ZZStatus "));

  beforeAll(async () => {
    if (process.env.GITHUB_ACTIONS === "true") await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    await company("found", FULL);
    await db.query(`INSERT INTO perfume.contact_people (company_id, name) VALUES ($1::uuid, 'Ana Ruiz')`, [id.found]);
    await company("noperson", FULL);
    await company("notpublic", { ...FULL, phone: null }); await attempts("notpublic", EVERY);
    await company("sixofseven", { ...FULL, phone: "  " }); await attempts("sixofseven", EVERY.filter((a) => a !== "linkedin"));
    await company("zero", {});
    await company("backfilled", { website: "https://zzstatus.test" }); await attempts("backfilled", BACKFILLED);
    await company("mystery", {}); await attempts("mystery", ["mystery"]);
    await company("archived", {}); await db.query(`UPDATE perfume.contact_companies SET archived_at = now() WHERE id = $1::uuid`, [id.archived]);
    await company("target", {}); await attempts("target", EVERY.filter((a) => a !== "linkedin"));
    await company("mergedaway", {}); await attempts("mergedaway", ["linkedin"]);
    await db.query(`UPDATE perfume.contact_companies SET archived_at = now(), merged_into_id = $2::uuid, merged_at = now() WHERE id = $1::uuid`, [id.mergedaway, id.target]);
    await db.query(`INSERT INTO perfume.research_candidates (company_id, kind, value, source_type, found_by, decision)
                    VALUES ($1::uuid, 'phone', '1', 'own_site', 'cc3', 'applied'), ($1::uuid, 'phone', '2', 'own_site', 'cc3', 'queued'), ($2::uuid, 'city', 'Miami', 'own_site', 'cc3', 'rejected')`,
      [id.backfilled, id.mergedaway]);
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("gives each company its status, methods, counts and blanks — the same answer as the rule", async () => {
    const by = Object.fromEntries((await mine()).map((r) => [r.name.slice(9), r]));
    expect(by.found).toMatchObject({ status: "found", blank: [], attempts: 0 });
    expect(by.noperson).toMatchObject({ status: "not_finished", blank: ["named person"], methods_pending: [...METHODS] });
    expect(by.notpublic).toMatchObject({ status: "not_public", blank: ["phone", "named person"], methods_tried: [...METHODS], methods_pending: [] });
    expect(by.sixofseven).toMatchObject({ status: "not_finished", methods_pending: ["linkedin"], attempts: 6 });
    expect(by.zero).toMatchObject({ status: "not_finished", methods_tried: [], blank: ["phone", "address", "website", "named person"] });
    expect(by.backfilled).toMatchObject({ status: "not_finished", methods_tried: ["owner_data", "own_site", "exact_email_search", "name_place_search"],
      methods_pending: ["tenant_pages", "registry", "linkedin"], applied: 1, queued: 1, rejected: 0, blank: ["phone", "address", "named person"] });
    expect(by.mystery).toMatchObject({ status: "not_finished", methods_tried: [], unmapped_methods: ["mystery"], attempts: 1 });
    for (const r of Object.values(by)) expect(companyResearchStatus(r.blank, [...r.methods_tried]).status, r.name).toBe(r.status);
  });
  it("leaves out archived and merged companies; a merged company's attempts and values count for the one it was merged into", async () => {
    const by = Object.fromEntries((await mine()).map((r) => [r.name.slice(9), r]));
    expect(by.archived).toBeUndefined(); expect(by.mergedaway).toBeUndefined();
    expect(by.target).toMatchObject({ status: "not_public", methods_pending: [], attempts: 7, rejected: 1 });
  });
  it("filters by status, pages with a cursor, and counts the same companies", async () => {
    expect((await mine("not_public")).map((r) => r.name.slice(9)).sort()).toEqual(["notpublic", "target"]);
    expect((await mine("found")).map((r) => r.name.slice(9))).toEqual(["found"]);
    const before = await researchStatusCounts(db);
    const all = await listResearchStatus(db, { limit: 2000 });
    expect(before.found + before.not_public + before.not_finished).toBe(all.total);
    const seen: string[] = []; let cursor: string | undefined;
    for (let i = 0; i < 2000; i++) {
      const page = await listResearchStatus(db, { limit: 3, cursor });
      seen.push(...page.rows.map((r) => r.company_id));
      if (!page.next_cursor) break; cursor = page.next_cursor;
    }
    expect(seen).toEqual(all.rows.map((r) => r.company_id));
  });
  it("the Contacts list filter returns the same companies", async () => {
    const { where, args } = contactWhere({ research: ["not_public"], q: "zzstatus" });
    const names = (await db.query<{ name: string }>(`SELECT co.name FROM perfume.contact_companies co WHERE ${where.join(" AND ")} ORDER BY co.name`, args)).rows.map((r) => r.name);
    expect(names).toEqual(["ZZStatus notpublic", "ZZStatus target"]);
  });
  it("answers for 1,202 more companies with 12 attempts each in one statement, under 2 seconds", async () => {
    await db.query(`INSERT INTO perfume.contact_companies (name, source, approved_at, phone) SELECT 'ZZBulk ' || g, 'ZZSTATUSTEST', now(), CASE WHEN g % 3 = 0 THEN '787-000-0000' END FROM generate_series(1, 1202) g`);
    await db.query(`INSERT INTO perfume.research_attempts (company_id, method, query, result_count)
                    SELECT co.id, m, 'q' || n, 0 FROM perfume.contact_companies co, unnest($1::text[]) m, generate_series(1, 2) n WHERE co.name LIKE 'ZZBulk %'`, [BACKFILLED]);
    await db.query(`INSERT INTO perfume.research_candidates (company_id, kind, value, source_type, found_by, decision)
                    SELECT co.id, 'website', 'https://x' || n || '.test', 'own_site', 'cc3', 'rejected' FROM perfume.contact_companies co, generate_series(1, 4) n WHERE co.name LIKE 'ZZBulk %'`);
    const t0 = performance.now();
    const page = await listResearchStatus(db, { limit: 2000 });
    const ms = Math.round(performance.now() - t0);
    const t1 = performance.now(); await researchStatusCounts(db); const ms2 = Math.round(performance.now() - t1);
    console.log(`research status: ${page.rows.length} companies in ${ms} ms (list), counts in ${ms2} ms`);
    expect(page.rows.filter((r) => r.name.startsWith("ZZBulk ")).length).toBe(1202);
    expect(ms).toBeLessThan(2000); expect(ms2).toBeLessThan(2000);
  });
});
