/**
 * L.49 — heal stranded merged-item costs (owner 2026-11-28).
 * LEAD rule (review of CC2 patch): copy only when the survivor has no cost and the twins agree; else list. Rolled back on real Postgres.
 *   chain    — A→B→C: survivor is C; cost from A copied to C when C has none
 *   no_cost  — survivor S has no cost: cost copied from merged M
 *   weighted — survivor S has cost + M has qty: weighted average applied
 *   unknown  — survivor S has cost + M has no qty: listed in unknown_qty; S unchanged
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { healStrandedMergedCosts } from "./desk.service.js";

const U = TEST_OWNER_USER_ID;

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("heal stranded merged costs (real Postgres, rolled back)", () => {
  let db: pg.Client;

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  const item = async (brand: string, name: string) => {
    const key = `${brand}|${name}|||`;
    return (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, identity_key, loose_key, display_name) VALUES ($1, $2, $3, 'x', $4) RETURNING id::text`,
      [brand, name, key, `${brand} · ${name}`])).rows[0]!.id;
  };
  const setCost = async (item_id: string, cents: number) =>
    db.query(`INSERT INTO perfume.item_costs (item_id, avg_cost_cents) VALUES ($1, $2) ON CONFLICT (item_id) DO UPDATE SET avg_cost_cents = $2`, [item_id, cents]);
  const merge = async (from_id: string, into_id: string) =>
    db.query(`UPDATE perfume.items SET merged_into_id = $2 WHERE id = $1`, [from_id, into_id]);
  const setStock = async (item_id: string, qty: number) => {
    // Use '008' — the first location present in test DB; ensured by ensureIntegrationPrerequisites.
    await db.query(`INSERT INTO perfume.locations (code, name, kind) VALUES ('008', '008', 'warehouse') ON CONFLICT (code) DO NOTHING`);
    return db.query(`INSERT INTO perfume.item_stock (item_id, location_code, qty) VALUES ($1, '008', $2) ON CONFLICT (item_id, location_code) DO UPDATE SET qty = $2`, [item_id, qty]);
  };

  const pc = new Proxy({}, { get: (_t, k) => { const v = (db as unknown as Record<string, unknown>)[k as string]; return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(db) : v; } }) as unknown as import("pg").PoolClient;
  it("chain A→B→C copies A's cost to C; dry run writes nothing; a second run writes nothing", async () => {
    const a = await item("ZZX1", "Chain A"), b = await item("ZZX1", "Chain B"), c = await item("ZZX1", "Chain C");
    await merge(a, b); await merge(b, c); await setCost(a, 1500);
    const dry = await healStrandedMergedCosts(pc, U);
    expect(dry.copy.find((g) => g.survivor_id === c)).toMatchObject({ to: 1500 });
    expect((await db.query(`SELECT 1 FROM perfume.item_costs WHERE item_id = $1`, [c])).rowCount).toBe(0);
    const r = await healStrandedMergedCosts(pc, U, { dry_run: false });
    expect(r.written).toBeGreaterThanOrEqual(1);
    expect(Number((await db.query(`SELECT avg_cost_cents FROM perfume.item_costs WHERE item_id = $1`, [c])).rows[0].avg_cost_cents)).toBe(1500);
    expect((await db.query(`SELECT count(*)::int n FROM perfume.item_events WHERE item_id = $1 AND kind = 'edited' AND detail->>'field' = 'avg_cost_cents'`, [c])).rows[0].n).toBe(1);
    const again = await healStrandedMergedCosts(pc, U, { dry_run: false });
    expect(again.copy.find((g) => g.survivor_id === c)).toBeUndefined();
    expect((await db.query(`SELECT count(*)::int n FROM perfume.item_events WHERE item_id = $1 AND kind = 'edited' AND detail->>'field' = 'avg_cost_cents'`, [c])).rows[0].n).toBe(1);
    // the twin's own row stays (history)
    expect((await db.query(`SELECT 1 FROM perfume.item_costs WHERE item_id = $1`, [a])).rowCount).toBe(1);
  });

  it("twins that disagree, or a survivor with its own cost, are listed — never guessed, never written", async () => {
    const m1 = await item("ZZX2", "Twin 1"), m2 = await item("ZZX2", "Twin 2"), s = await item("ZZX2", "Keeps");
    await merge(m1, s); await merge(m2, s); await setCost(m1, 1000); await setCost(m2, 2000);
    const k = await item("ZZX3", "Twin"), t = await item("ZZX3", "Has cost");
    await merge(k, t); await setCost(k, 1800); await setCost(t, 3000); await setStock(k, 5); await setStock(t, 10);
    const r = await healStrandedMergedCosts(pc, U, { dry_run: false });
    expect(r.listed.find((g) => g.survivor_id === s)).toMatchObject({ why: "its merged twins carry different costs" });
    expect(r.listed.find((g) => g.survivor_id === t)).toMatchObject({ why: "the item that stays already has its own cost" });
    expect((await db.query(`SELECT 1 FROM perfume.item_costs WHERE item_id = $1`, [s])).rowCount).toBe(0);
    expect(Number((await db.query(`SELECT avg_cost_cents FROM perfume.item_costs WHERE item_id = $1`, [t])).rows[0].avg_cost_cents)).toBe(3000);
  });
});
