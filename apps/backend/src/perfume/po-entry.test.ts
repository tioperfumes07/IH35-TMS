/**
 * L.67.1 PO entry (CC-2 #30335, LEAD test): one POST creates the header + every line in ONE transaction; a bad line refuses the whole
 * PO; each line's cost defaults to the item's last cost from inventory, else this vendor's current list price; the approval flag is
 * the same rule the PO page shows (stored total OVER the owner's amount). Real Postgres, rolled back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createPurchaseOrderWithLines, poLineCostHint, setPoApprovalOverCents, PoInvalid } from "./purchases.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
describeIntegration("PO entry: atomic create, cost prefill, approval flag (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  const item = async (name: string) => (await db.query<{ id: string }>(
    `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, identity_key, loose_key, display_name) VALUES ('ZZPO', $1, 100, 'EDP', 'M', $2, 'x', $3) RETURNING id`,
    [name, `ZZPO|${name}|100|EDP|M|`, `ZZPO · ${name} · 100 ml`])).rows[0]!.id;
  const vendor = async (name: string) => (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ($1, 'buy') RETURNING id`, [name])).rows[0]!.id;
  const vendorPrice = async (v: string, itemId: string, cents: number) => {
    const l = (await db.query<{ id: string }>(
      `INSERT INTO perfume.price_lists (vendor_id, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents, is_current)
       VALUES ($1, '2026-11-30', 'po.xlsx', 'xlsx', 1, 1, 0, 0, 0, true) RETURNING id`, [v])).rows[0]!.id;
    await db.query(`INSERT INTO perfume.price_list_rows (list_id, row_no, raw, sku, upc, description, price_cents, identity_key, loose_key, item_id, match_method, match_status)
       VALUES ($1, 1, '{}', 'S1', NULL, 'ZZPO LINE', $2, 'x', 'x', $3, 'upc', 'matched')`, [l, cents, itemId]);
  };
  const lastCost = (itemId: string, cents: number) => db.query(
    `INSERT INTO perfume.item_costs (item_id, last_cost_cents, avg_cost_cents, updated_at) VALUES ($1, $2, $2, now())
     ON CONFLICT (item_id) DO UPDATE SET last_cost_cents = EXCLUDED.last_cost_cents, updated_at = now()`, [itemId, cents]);
  const count = async (sql: string, args: unknown[]) => Number((await db.query<{ n: string }>(sql, args)).rows[0]!.n);

  it("cost hint: the item's last cost first, else this vendor's list price, else none (typed by hand)", async () => {
    const v = await vendor("ZZPO Vendor Hint");
    const a = await item("HINT-A"), b = await item("HINT-B"), z = await item("HINT-Z");
    await lastCost(a, 1250); await vendorPrice(v, a, 1900);
    await vendorPrice(v, b, 2200);
    expect(await poLineCostHint(db as never, a, v)).toEqual({ unit_cost_cents: 1250, source: "last cost" });
    expect(await poLineCostHint(db as never, b, v)).toEqual({ unit_cost_cents: 2200, source: "vendor list" });
    expect(await poLineCostHint(db as never, z, v)).toEqual({ unit_cost_cents: null, source: null });
  });

  it("one call stores header + all lines; a line sent without a cost takes the default; total and approval come from what was stored", async () => {
    const v = await vendor("ZZPO Vendor Ok");
    const a = await item("OK-A"), b = await item("OK-B");
    await lastCost(a, 1000); await vendorPrice(v, b, 3000);
    await setPoApprovalOverCents(db as never, TEST_OWNER_USER_ID, 50_000);
    const po = await createPurchaseOrderWithLines(db as never, TEST_OWNER_USER_ID, { vendor_id: v, lines: [{ item_id: a, qty: 10 }, { item_id: b, qty: 2, unit_cost_cents: 2500 }] } as never);
    expect(await count(`SELECT count(*)::text AS n FROM perfume.purchase_order_lines WHERE po_id = $1 AND archived_at IS NULL`, [po.id])).toBe(2);
    const costs = (await db.query<{ c: string }>(`SELECT unit_cost_cents::text AS c FROM perfume.purchase_order_lines WHERE po_id = $1 ORDER BY line_no`, [po.id])).rows.map((r) => Number(r.c));
    expect(costs).toEqual([1000, 2500]);
    expect(po.total_cents).toBe(10 * 1000 + 2 * 2500);
    expect(po.needs_approval).toBe(false); // $150.00 is not over $500.00
    const big = await createPurchaseOrderWithLines(db as never, TEST_OWNER_USER_ID, { vendor_id: v, lines: [{ item_id: a, qty: 51 }] } as never);
    expect(big.total_cents).toBe(51_000); // priced from the stored default (the request carried no cost)
    expect(big.needs_approval).toBe(true);
  });

  it("a bad line refuses the WHOLE PO — no header, no lines left behind", async () => {
    const v = await vendor("ZZPO Vendor Bad");
    const a = await item("BAD-A"), noCost = await item("BAD-NOCOST");
    await lastCost(a, 500);
    const before = await count(`SELECT count(*)::text AS n FROM perfume.purchase_orders WHERE vendor_id = $1`, [v]);
    await db.query("SAVEPOINT bad_po");
    await expect(createPurchaseOrderWithLines(db as never, TEST_OWNER_USER_ID, { vendor_id: v, lines: [{ item_id: a, qty: 1 }, { item_id: noCost, qty: 1 }] } as never))
      .rejects.toBeInstanceOf(PoInvalid);
    await db.query("ROLLBACK TO SAVEPOINT bad_po"); // what withCurrentUser does with the route's transaction
    expect(await count(`SELECT count(*)::text AS n FROM perfume.purchase_orders WHERE vendor_id = $1`, [v])).toBe(before);
  });
});
