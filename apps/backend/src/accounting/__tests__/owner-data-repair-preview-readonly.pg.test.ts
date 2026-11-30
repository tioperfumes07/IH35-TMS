/**
 * Real PostgreSQL proof for the owner-data-repair PREVIEW routes (LEAD 2026-11-30, owner "i follow your recommendations"):
 * inside the read_only preview scope every transaction withLuciaBypass / withCurrentUser opens is BEGIN READ ONLY, so the database
 * itself refuses a write — and every repair's dry run completes inside that scope (it reads only; a dry run that tried to write,
 * or to take a sequence number, would fail here with "cannot execute … in a read-only transaction").
 */
import pg from "pg";
import { describe, expect, it } from "vitest";
import { inPreviewDatabaseScope, inReadOnlyDatabaseScope, isInReadOnlyDatabaseScope, withLuciaBypass } from "../../auth/db.js";
import { runStatementCardCreditRepair } from "../../fuel/statement-card-credit-repair.service.js";
import { repairStaleSettlementHeadersInClientTx } from "../../driver-finance/settlement-header-repair.service.js";
import { alignExpenseFamiliesInClientTx } from "../expense-family-align-repair.service.js";
import { repairStuckSettlementClose } from "../settlement-stuck-close-repair.service.js";
import { repairStrandedExpenseJes } from "../expense-stranded-je-repair.service.js";
import { restampSettlementHeaderBacklinks } from "../../driver-finance/settlement-header-backlink-restamp.service.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const USMCA = "5c854333-6ea5-4faa-af31-67cb272fef80";
const SYSTEM = "00000000-0000-0000-0000-000000000000";

describe.skipIf(!hasDb)("read-only database scope (real PostgreSQL)", () => {
  it("opens a READ ONLY transaction inside the scope and a read-write one outside it", async () => {
    const inside = await inReadOnlyDatabaseScope(() => withLuciaBypass(async (c) =>
      (await c.query<{ ro: string }>(`SELECT current_setting('transaction_read_only') AS ro`)).rows[0]!.ro));
    const outside = await withLuciaBypass(async (c) =>
      (await c.query<{ ro: string }>(`SELECT current_setting('transaction_read_only') AS ro`)).rows[0]!.ro);
    expect(inside).toBe("on");
    expect(outside).toBe("off");
    expect(isInReadOnlyDatabaseScope()).toBe(false);
  });

  it("PostgreSQL refuses an UPDATE and a sequence draw inside the scope — whatever the code tries", async () => {
    await expect(inReadOnlyDatabaseScope(() => withLuciaBypass((c) =>
      c.query(`UPDATE org.companies SET updated_at = updated_at WHERE false`)))).rejects.toThrow(/read-only transaction/);
    const seq = await withLuciaBypass(async (c) => (await c.query<{ s: string }>(
      `SELECT format('%I.%I', schemaname, sequencename) AS s FROM pg_sequences ORDER BY 1 LIMIT 1`)).rows[0]?.s);
    expect(seq).toBeTruthy();
    await expect(inReadOnlyDatabaseScope(() => withLuciaBypass((c) =>
      c.query(`SELECT nextval($1::regclass)`, [seq])))).rejects.toThrow(/read-only transaction/);
  });

  it("rollback scope: a write inside it runs (so a simulation can check its trial balance) but is never committed", async () => {
    const tag = `preview-rollback-${Date.now()}`;
    const seen = await inPreviewDatabaseScope("rollback", () => withLuciaBypass(async (c) => {
      await c.query(`UPDATE org.companies SET updated_at = updated_at WHERE false`); // allowed in this mode
      return (await c.query<{ ro: string }>(`SELECT current_setting('transaction_read_only') AS ro`)).rows[0]!.ro;
    }));
    expect(seen).toBe("off");
    // a real row written inside the scope is gone afterwards (the probe table is made by the test's own superuser connection)
    const table = `public.preview_probe_${process.pid}`;
    const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await admin.connect();
    try {
      await admin.query(`CREATE TABLE ${table} (v text); GRANT ALL ON ${table} TO PUBLIC`);
      await inPreviewDatabaseScope("rollback", () => withLuciaBypass((c) => c.query(`INSERT INTO ${table} VALUES ($1)`, [tag])));
      expect(Number((await admin.query(`SELECT count(*) FROM ${table} WHERE v = $1`, [tag])).rows[0].count)).toBe(0);
      await withLuciaBypass((c) => c.query(`INSERT INTO ${table} VALUES ($1)`, [tag])); // outside the scope it commits
      expect(Number((await admin.query(`SELECT count(*) FROM ${table} WHERE v = $1`, [tag])).rows[0].count)).toBe(1);
    } finally {
      await admin.query(`DROP TABLE IF EXISTS ${table}`);
      await admin.end();
    }
  });

  it("every repair's dry run completes inside its preview scope (the three read-only ones never write)", async () => {
    const tx = <T>(fn: (c: import("pg").PoolClient) => Promise<T>) => withLuciaBypass(async (c) => {
      await c.query("SELECT set_config('app.operating_company_id', $1::text, true)", [USMCA]);
      return fn(c);
    }, { actorUserId: SYSTEM });
    const runs: Array<[string, () => Promise<unknown>]> = [
      ["card-credit", () => runStatementCardCreditRepair(tx as never, { companyId: USMCA, actorUserId: SYSTEM, dryRun: true, maxBatches: 1 })],
      ["header-boundaries", () => tx((c) => repairStaleSettlementHeadersInClientTx(c, { companyId: USMCA, actorUserId: SYSTEM, dryRun: true, expect: 5 }))],
      ["align", () => tx((c) => alignExpenseFamiliesInClientTx(c, { companyId: USMCA, actorUserId: SYSTEM, dryRun: true }))],
      ["settlement-close", () => repairStuckSettlementClose({ companyId: USMCA, actorUserId: SYSTEM, dryRun: true })],
      ["stranded-expense", () => repairStrandedExpenseJes({ companyId: USMCA, actorUserId: SYSTEM, dryRun: true })],
      ["backlink-restamp", () => restampSettlementHeaderBacklinks({ companyId: USMCA, actorUserId: SYSTEM, dryRun: true })],
    ];
    for (const [name, run] of runs) {
      const mode = ["card-credit", "header-boundaries", "align"].includes(name) ? "rollback" : "read_only";
      const out = await inPreviewDatabaseScope(mode, run).then(() => "ok", (e: Error) => e.message);
      expect(`${name}: ${out}`).toBe(`${name}: ok`);
    }
  });
});
