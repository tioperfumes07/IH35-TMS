/**
 * LEAD 2026-11-30 — prod Render logs, every 5 minutes on both API instances:
 *   "scenario certify: slice error(s)" · hop.book@ALL: duplicate key … uq_scenario_status_one_current, then every later slice
 *   "current transaction is aborted".
 * Two defects, each proven here on real PostgreSQL:
 *   1. audit.set_scenario_status was not serialised: two writers of the same (scenario, entity) at once both cleared the same
 *      prior row and both inserted → duplicate key. Migration 202617610100 takes an advisory lock per key first.
 *   2. certifyAllScenarios promised "one bad slice must not abort the sweep" with no SAVEPOINT, so the first error aborted the
 *      transaction and the whole tick's certifications rolled back. Each slice now runs under its own savepoint.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../../test-helpers/db-fixture.js";
import { certifyAllScenarios } from "../scenario-certify.service.js";
import { SCENARIO_REGISTRY } from "../scenario-registry.js";

const run = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
const connect = async () => { const c = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!)); await c.connect(); return c; };
const set = (c: pg.Client, key: string, evidence: string) =>
  c.query(`SELECT audit.set_scenario_status($1, NULL::uuid, 'built', 'go', $2, 'CI-PROBE', true)`, [key, evidence]);

run("scenario certifier race (real Postgres)", () => {
  let a: pg.Client; let b: pg.Client;
  beforeAll(async () => { await ensureIntegrationPrerequisites(); a = await connect(); b = await connect(); });
  afterAll(async () => { await a?.end().catch(() => {}); await b?.end().catch(() => {}); });

  it("two writers of the same scenario at once: the second waits, then supersedes — one current row, no duplicate key", async () => {
    const key = `hop.race-test.${randomUUID().slice(0, 8)}`;
    await a.query("BEGIN"); await b.query("BEGIN");
    await set(a, key, "writer A");
    const bDone = set(b, key, "writer B"); // blocks on A's per-key lock (before the fix: proceeds and later hits the unique index)
    await new Promise((r) => setTimeout(r, 300));
    await a.query("COMMIT");
    await expect(bDone).resolves.toBeTruthy();
    await b.query("COMMIT");
    const rows = (await a.query<{ evidence: string; is_current: boolean }>(
      `SELECT evidence, is_current FROM audit.scenario_status WHERE scenario_key = $1 ORDER BY verified_at, evidence`, [key])).rows;
    expect(rows.filter((r) => r.is_current).map((r) => r.evidence)).toEqual(["writer B"]);
    expect(rows).toHaveLength(2);
  });

  it("one failing slice does not abort the sweep: the other slices are still certified and the transaction stays usable", async () => {
    const victim = SCENARIO_REGISTRY.find((d) => d.probe)!.key;
    await a.query("BEGIN");
    await a.query("SET LOCAL app.bypass_rls = 'lucia'");
    // Make exactly one slice fail at write time (the ALL row of one scenario), as the duplicate key did on prod.
    await a.query(`CREATE FUNCTION pg_temp.fail_one() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.scenario_key = '${victim}' AND NEW.operating_company_id IS NULL THEN RAISE EXCEPTION 'planted slice failure'; END IF; RETURN NEW; END $$`);
    await a.query(`CREATE TRIGGER zz_fail_one BEFORE INSERT ON audit.scenario_status FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_one()`);
    try {
      const summary = await certifyAllScenarios(a as never);
      expect(summary.errors).toHaveLength(1);
      expect(summary.errors[0]).toContain(`${victim}@ALL: planted slice failure`);
      expect(summary.certified).toBeGreaterThan(0);
      expect((await a.query("SELECT 1 AS ok")).rows[0].ok).toBe(1); // not "current transaction is aborted"
    } finally {
      await a.query("ROLLBACK");
    }
  }, 120_000);
});
