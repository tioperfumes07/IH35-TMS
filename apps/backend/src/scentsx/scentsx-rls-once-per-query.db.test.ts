/**
 * Migration 202617610200 (LEAD 2026-11-30): every scentsx policy evaluates its identity checks once per query — and still
 * isolates. Real Postgres. (1) No scentsx policy calls identity.is_lucia_bypass / current_user_role / current_user_id or
 * current_setting('app.operating_company_id') bare (a NEW policy written the slow way fails here). (2) The same rule still
 * holds: as the app role, rows of the ScentsX company are visible only with ScentsX's company scope, and a write needs an
 * Owner/Administrator.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";

const run = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
const BARE = /(identity\.(is_lucia_bypass|current_user_role|current_user_id)\(\)|current_setting\('app\.operating_company_id'::text, true\))/;
const stripWrapped = (t: string | null) => (t ?? "").replace(/SELECT (identity\.\w+\(\)|current_setting\('app\.operating_company_id'::text, true\))/g, "");

run("scentsx RLS once per query (real Postgres)", () => {
  let db: pg.Client;
  beforeAll(async () => { await ensureIntegrationPrerequisites(); db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!)); await db.connect(); });
  afterAll(async () => { await db?.end().catch(() => {}); });

  it("no scentsx policy calls an identity function per row", async () => {
    // pg_policies deparses a function WITHOUT its schema when that schema is on the search_path (the migrate runner's search_path
    // includes identity — that is how 202617610200's identity wraps silently matched nothing on prod). Pin the search_path so every
    // call is printed schema-qualified and the check below can never be blind.
    await db.query("BEGIN");
    let rows: Array<{ t: string; p: string; qual: string | null; with_check: string | null }>;
    try {
      await db.query("SET LOCAL search_path = pg_catalog");
      rows = (await db.query<{ t: string; p: string; qual: string | null; with_check: string | null }>(
        `SELECT tablename AS t, policyname AS p, qual, with_check FROM pg_policies WHERE schemaname = 'scentsx'`)).rows;
    } finally { await db.query("ROLLBACK"); }
    expect(rows.some((r) => /identity\.\w+\(\)/.test(`${r.qual ?? ""} ${r.with_check ?? ""}`))).toBe(true); // printed qualified
    expect(rows.length).toBeGreaterThan(20);
    const slow = rows.filter((r) => BARE.test(stripWrapped(r.qual)) || BARE.test(stripWrapped(r.with_check))).map((r) => `${r.t}.${r.p}`);
    expect(slow).toEqual([]);
  });

  it("the rule is unchanged: ScentsX rows need ScentsX's company scope; a write needs Owner/Administrator", async () => {
    await db.query("BEGIN");
    try {
      await db.query("SET LOCAL app.bypass_rls = 'lucia'");
      const co = (await db.query<{ id: string }>(`SELECT id::text FROM org.companies WHERE code = 'SCENTSX' LIMIT 1`)).rows[0]?.id;
      expect(co).toBeTruthy();
      const owner = (await db.query<{ id: string }>(`SELECT id::text FROM identity.users WHERE role = 'Owner' AND deactivated_at IS NULL LIMIT 1`)).rows[0]!.id;
      const other = (await db.query<{ id: string }>(`SELECT id::text FROM org.companies WHERE id <> $1::uuid LIMIT 1`, [co])).rows[0]!.id;
      const cat = (await db.query<{ id: string }>(
        `INSERT INTO catalogs.items (item_name, item_type, operating_company_id) VALUES ('ZZ RLS probe', 'Inventory', $1::uuid) RETURNING id::text`, [co])).rows[0]!.id;
      const item = (await db.query<{ id: string }>(
        `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, identity_key, loose_key, display_name)
         VALUES ('ZZRLS', 'PROBE', 100, 'EDP', 'M', 'ZZRLS|PROBE|100|EDP|M|', 'x', 'ZZRLS PROBE') RETURNING id::text`)).rows[0]!.id;
      const link = (await db.query<{ id: string }>(
        `INSERT INTO scentsx.item_links (operating_company_id, perfume_item_id, catalog_item_id) VALUES ($1::uuid, $2::uuid, $3::uuid) RETURNING id::text`, [co, item, cat])).rows[0]!.id;
      await db.query(`SELECT set_config('app.bypass_rls', '', true)`);
      await db.query("SET LOCAL ROLE ih35_app");
      const seen = async (company: string, user: string) => {
        await db.query(`SELECT set_config('app.operating_company_id', $1, true), set_config('app.current_user_id', $2, true)`, [company, user]);
        return (await db.query(`SELECT 1 FROM scentsx.item_links WHERE id = $1::uuid`, [link])).rowCount;
      };
      expect(await seen(co!, owner)).toBe(1);
      expect(await seen(other, owner)).toBe(0); // another company's scope sees nothing
      // no user → no role → the write policy refuses (the read policy alone does not let it through)
      await db.query(`SELECT set_config('app.operating_company_id', $1, true), set_config('app.current_user_id', '', true)`, [co]);
      await db.query("SAVEPOINT w");
      const upd = await db.query(`UPDATE scentsx.item_links SET void_reason = NULL WHERE id = $1::uuid`, [link]);
      expect(upd.rowCount).toBe(0);
      await db.query("RELEASE SAVEPOINT w");
    } finally {
      await db.query("ROLLBACK");
    }
  });
});
