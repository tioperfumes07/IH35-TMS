/**
 * L.46.2: inventory file import wires avg_cost_cents into item_costs for every matched item
 * with a price. The desk grid reads avg_cost only from item_costs; without this write the grid
 * showed $0 until the owner typed it manually. Real Postgres, rolled back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { importList, invalidateGridCache, buildGrid, rolesOfKind } from "./desk.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
describeIntegration("L.46.2 desk wiring: avg cost from inventory import (real Postgres, rolled back)", () => {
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

  it("inventory import writes avg_cost_cents to item_costs; second import updates the cost and appends history", async () => {
    const mk = async (name: string, kind: string) =>
      (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind, roles) VALUES ($1, $2, $3::text[]) RETURNING id`, [name, kind, rolesOfKind(kind as never)])).rows[0].id;
    const inv = await mk("ZZWIRE INV", "inventory");
    const sup = await mk("ZZWIRE SUP", "buy");

    // Rows that the import helper expects
    const a = { row_no: 1, upc: "9000000000001", brand: "ZZWIRE", description: "ZZWIRE ALPHA (W) EDP SP 3.4oz" };
    const b = { row_no: 2, upc: "9000000000002", brand: "ZZWIRE", description: "ZZWIRE BETA (W) EDP SP 3.4oz" };
    const c_no_price = { row_no: 3, upc: "9000000000003", brand: "ZZWIRE", description: "ZZWIRE GAMMA (W) EDP SP 3.4oz" };

    // Supplier import creates the items
    await importList(db as never, TEST_OWNER_USER_ID, {
      vendor_id: sup, list_date: "2026-11-28", file_name: "sup.xlsx", source_kind: "xlsx",
      rows_read: 3, file_price_total_cents: 4500,
      rows: [{ ...a, price: "20.00" }, { ...b, price: "15.00" }, { ...c_no_price, price: "10.00" }],
    });

    const id = async (upc: string) => (await db.query<{ item_id: string }>(`SELECT item_id FROM perfume.item_upcs WHERE upc = $1`, [upc])).rows[0].item_id;
    const ia = await id(a.upc), ib = await id(b.upc), ic = await id(c_no_price.upc);

    // Inventory import at $4.80 for ALPHA, $3.50 for BETA; GAMMA has price=0 (excluded)
    const inv1 = await importList(db as never, TEST_OWNER_USER_ID, {
      vendor_id: inv, list_date: "2026-11-28", file_name: "inv.xlsx", source_kind: "xlsx",
      rows_read: 3, file_price_total_cents: 830,
      rows: [{ ...a, price: "4.80" }, { ...b, price: "3.50" }, { ...c_no_price, price: "0.00" }],
    });

    expect(inv1.check.avg_costs_wired).toBe(2); // ALPHA + BETA; GAMMA's $0 excluded
    const costs = await db.query<{ item_id: string; avg_cost_cents: number; edits: Array<{ source: string; to: number }> }>(
      `SELECT item_id, avg_cost_cents, edits FROM perfume.item_costs WHERE item_id = ANY($1::uuid[]) ORDER BY item_id`,
      [[ia, ib, ic]]);
    // ALPHA and BETA have avg costs from inventory
    const ca = costs.rows.find((r) => r.item_id === ia)!;
    expect(ca.avg_cost_cents).toBe(480);
    expect(ca.edits[0]).toMatchObject({ source: "inventory_file", to: 480 });
    const cb = costs.rows.find((r) => r.item_id === ib)!;
    expect(cb.avg_cost_cents).toBe(350);
    // GAMMA: price was $0, no row in item_costs
    expect(costs.rows.some((r) => r.item_id === ic)).toBe(false);

    // Second inventory import at $5.20 for ALPHA — overwrites and appends history
    await importList(db as never, TEST_OWNER_USER_ID, {
      vendor_id: inv, list_date: "2026-11-29", file_name: "inv2.xlsx", source_kind: "xlsx",
      rows_read: 1, file_price_total_cents: 520,
      rows: [{ ...a, price: "5.20" }],
    });
    const ca2 = (await db.query<{ avg_cost_cents: number; edits: Array<{ from: number; to: number; source: string }> }>(
      `SELECT avg_cost_cents, edits FROM perfume.item_costs WHERE item_id = $1`, [ia])).rows[0];
    expect(ca2.avg_cost_cents).toBe(520);
    expect(ca2.edits).toHaveLength(2);
    expect(ca2.edits[1]).toMatchObject({ from: 480, to: 520, source: "inventory_file" });

    // Grid reads avg_cost from item_costs — confirm it shows the updated value
    invalidateGridCache();
    const grid = await buildGrid(db as never);
    const rowA = grid.rows.find((r) => r.id === ia)!;
    expect(rowA.my_avg_cost).toBe(520);
  });
});
