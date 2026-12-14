/**
 * PERFUME owner wall, once per query (migration 202616970100, owner 2026-11-26 23:23 CT "COULDNT LOAD THE ITEM FILE"): the policy is
 * now (SELECT perfume.is_owner()) — the same rule. As the app role, a user who is not the desk owner sees no perfume row and cannot
 * write one; the desk owner sees it. Real Postgres, one transaction rolled back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";

const OTHER = "a0000000-0000-4000-8000-00000000c0e1";
const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
describeIntegration("perfume owner policy (app role, rolled back)", () => {
  let db: pg.Client;
  let item = "";
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    await db.query(`INSERT INTO identity.users (id, email, role, preferred_language) VALUES ($1, 'not.owner@test.invalid', 'Dispatcher', 'en') ON CONFLICT (id) DO NOTHING`, [OTHER]);
    await db.query(`INSERT INTO perfume.desk_users (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [TEST_OWNER_USER_ID]);
    item = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, identity_key, loose_key, display_name) VALUES ('ZZP', 'WALL', 100, 'EDP', 'M', 'ZZP|WALL|100|EDP|M|', 'x', 'ZZP · WALL') RETURNING id`)).rows[0].id;
    await db.query("SET LOCAL app.bypass_rls = ''");
    await db.query("SET LOCAL ROLE ih35_app");
  });
  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  // ROUND 152.3 (owner decision 12-14-2026): the research engine has policies of its own beside the owner's, on five tables, plus the
  // read of its own switch row. They are named here one by one — a policy that is neither the owner's form nor on this list fails.
  const ENGINE_POLICIES = ["contact_companies_engine_fill", "contact_companies_engine_read", "contact_people_engine_add", "contact_people_engine_read",
    "engine_switch_self_read", "lead_events_engine_insert", "research_attempts_engine_insert", "research_candidates_engine_decide",
    "research_candidates_engine_insert", "research_candidates_engine_read"];
  it("the policies are in the once-per-query form", async () => {
    const r = await db.query<{ qual: string; n: number }>(
      `SELECT coalesce(qual, with_check) AS qual, count(*)::int AS n FROM pg_policies
        WHERE schemaname = 'perfume' AND tablename NOT IN ('desk_users', 'integrity_snapshots') AND policyname <> ALL($1::text[]) GROUP BY 1`, [ENGINE_POLICIES]);
    expect(r.rows.map((x) => x.qual)).toEqual(["( SELECT perfume.is_owner() AS is_owner)"]);
    expect(r.rows[0]!.n).toBeGreaterThanOrEqual(57);
  });
  it("the research engine's policies are exactly the ten named, each asks is_research_engine() or the caller's own id, none deletes", async () => {
    const r = await db.query<{ policyname: string; cmd: string; body: string }>(
      `SELECT policyname, cmd, coalesce(qual, '') || ' ' || coalesce(with_check, '') AS body FROM pg_policies
        WHERE schemaname = 'perfume' AND (policyname = ANY($1::text[]) OR coalesce(qual, '') || coalesce(with_check, '') LIKE '%is_research_engine%') ORDER BY 1`, [ENGINE_POLICIES]);
    expect(r.rows.map((x) => x.policyname)).toEqual(ENGINE_POLICIES);
    for (const p of r.rows) {
      expect(["SELECT", "INSERT", "UPDATE"], p.policyname).toContain(p.cmd);
      expect(p.body, p.policyname).toMatch(p.policyname === "engine_switch_self_read" ? /current_user_id\(\)/ : /is_research_engine\(\)/);
      expect(p.body, p.policyname).not.toMatch(/bypass/);
    }
  });
  it("not the desk owner: sees nothing, writes nothing; the desk owner sees the row", async () => {
    await db.query(`SELECT set_config('app.current_user_id', $1, true)`, [OTHER]);
    expect((await db.query(`SELECT id FROM perfume.items WHERE id = $1`, [item])).rowCount).toBe(0);
    await db.query("SAVEPOINT w");
    await expect(db.query(`INSERT INTO perfume.item_events (item_id, kind) VALUES ($1, 'edited')`, [item])).rejects.toThrow();
    await db.query("ROLLBACK TO SAVEPOINT w");
    await db.query(`SELECT set_config('app.current_user_id', $1, true)`, [TEST_OWNER_USER_ID]);
    expect((await db.query(`SELECT id FROM perfume.items WHERE id = $1`, [item])).rowCount).toBe(1);
  });
});
