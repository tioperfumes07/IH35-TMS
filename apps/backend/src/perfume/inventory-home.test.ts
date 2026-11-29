/** Owner 2026-11-28 20:53 CT: inventory home — KPIs, aging, sites, sales, filters from the HK aging report + sales. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { appendSnapshotLines, appendSnapshotSales, createSnapshot, finishSnapshot, inventoryHome, inventoryHomeQuery } from "./inventory-home.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("inventory home (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("finish runs as the app role (ih35_app): it may link item_id on lines and sales — live 42501 on 11-28", async () => {
    await db.query("SAVEPOINT app_role");
    const s = await createSnapshot(db as never, TEST_OWNER_USER_ID, { as_of: "2026-11-16", label: "ZZ app role", sales_from: "2026-10-01", sales_to: "2026-10-31" });
    await appendSnapshotLines(db as never, s.id, [{ item_number: "ZZR1", product_name: "ZZ R1", site: "008", qty: 1, value_cents: 100, aged: aged([1, 0, 0, 0, 0], [100, 0, 0, 0, 0]) }]);
    await appendSnapshotSales(db as never, s.id, [{ item_number: "ZZR1", site: "008", qty_sold: 1, sales_cents: 200 }]);
    await db.query("SET LOCAL ROLE ih35_app");
    try { await expect(finishSnapshot(db as never, s.id)).resolves.toMatchObject({ lines: 1, sales: 1 }); }
    finally { await db.query("RESET ROLE"); await db.query("ROLLBACK TO SAVEPOINT app_role"); }
  });

  const aged = (q: number[], c: number[]) => q.map((x, i) => [x, c[i]!]) as [[number, number], [number, number], [number, number], [number, number], [number, number]];

  it("KPIs re-add from the lines; aging buckets; sites; days of supply; movement filters; a newer report becomes current", async () => {
    await db.query(`UPDATE perfume.inventory_snapshots SET is_current = false WHERE is_current`);
    const s = await createSnapshot(db as never, TEST_OWNER_USER_ID, { as_of: "2026-11-17", label: "ZZ HK aging", sales_from: "2026-10-01", sales_to: "2026-11-29" });
    await appendSnapshotLines(db as never, s.id, [
      { item_number: "ZZ1", product_name: "ZZ ONE EDP 100ML (M)", site: "008", qty: 60, value_cents: 300000, avg_cost_cents: 5000, aged: aged([10, 10, 10, 10, 20], [50000, 50000, 50000, 50000, 100000]) },
      { item_number: "ZZ1", product_name: "ZZ ONE EDP 100ML (M)", site: "011", qty: 10, value_cents: 50000, avg_cost_cents: 5000, aged: aged([10, 0, 0, 0, 0], [50000, 0, 0, 0, 0]) },
      { item_number: "ZZ2", product_name: "ZZ TWO EDT 50ML (W)", site: "008", qty: 5, value_cents: 10000, avg_cost_cents: 2000, aged: aged([0, 0, 0, 0, 5], [0, 0, 0, 0, 10000]) },
    ]);
    await appendSnapshotSales(db as never, s.id, [{ item_number: "ZZ1", site: "008", qty_sold: 60, sales_cents: 480000 }, { item_number: "ZZ3", site: "011", qty_sold: 2, sales_cents: 20000 }]);
    const fin = await finishSnapshot(db as never, s.id);
    expect(fin).toMatchObject({ lines: 3, sales: 2 });
    const h = await inventoryHome(db as never, inventoryHomeQuery.parse({}));
    expect(h.kpis).toMatchObject({ skus: 2, units: 75, value_cents: 360000, aged_120_cents: 110000, sold_qty: 62, sales_cents: 500000, period_days: 60, no_sale_skus: 1, sold_out_skus: 1 });
    expect(h.kpis!.days_of_supply).toBe(Math.round(75 / (62 / 60)));
    expect(h.aging.map((a) => a.value_cents)).toEqual([100000, 50000, 50000, 50000, 110000]);
    expect(h.sites.find((x: { site: string }) => x.site === "008")).toMatchObject({ skus: 2, value_cents: 310000, sold_qty: 60 });
    expect(h.rows.map((r: { item_number: string }) => r.item_number)).toEqual(["ZZ1", "ZZ2", "ZZ3"]);
    const dead = await inventoryHome(db as never, inventoryHomeQuery.parse({ movement: "aged_no_sales" }));
    expect(dead.rows.map((r: { item_number: string }) => r.item_number)).toEqual(["ZZ2"]);
    const store = await inventoryHome(db as never, inventoryHomeQuery.parse({ sites: "011" }));
    expect(store.kpis).toMatchObject({ units: 10, value_cents: 50000, sold_qty: 2 });
    const search = await inventoryHome(db as never, inventoryHomeQuery.parse({ q: "two" }));
    expect(search.rows.map((r: { item_number: string }) => r.item_number)).toEqual(["ZZ2"]);
    // A current snapshot is closed: a newer report is a new snapshot.
    await expect(appendSnapshotLines(db as never, s.id, [{ item_number: "ZZ9", product_name: "x", site: "008", qty: 1, value_cents: 1, aged: aged([0, 0, 0, 0, 0], [0, 0, 0, 0, 0]) }])).rejects.toThrow(/already current/);
    const s2 = await createSnapshot(db as never, TEST_OWNER_USER_ID, { as_of: "2026-11-24", label: "ZZ HK aging 2" });
    await appendSnapshotLines(db as never, s2.id, [{ item_number: "ZZ1", product_name: "ZZ ONE", site: "008", qty: 1, value_cents: 5000, aged: aged([1, 0, 0, 0, 0], [5000, 0, 0, 0, 0]) }]);
    await finishSnapshot(db as never, s2.id);
    expect((await db.query(`SELECT count(*)::int n FROM perfume.inventory_snapshots WHERE is_current`)).rows[0].n).toBe(1);
    expect((await inventoryHome(db as never, inventoryHomeQuery.parse({}))).kpis).toMatchObject({ units: 1, value_cents: 5000 });
  });
});
