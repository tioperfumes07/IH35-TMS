/**
 * Sales Home + Purchasing Home (LEAD 2026-11-30) — real Postgres, rolled back. Measured defects fixed:
 *  - Purchasing Home joined purchase_orders.vendor_id to contact_companies, but the FK is perfume.vendors → "Top vendors" was always
 *    empty and every recent PO had no vendor name.
 *  - Sales Home "store sales today" joined invoices.customer_id (an mdata customer) straight to contact_companies → always 0.
 *  - Top customers / top vendors carried no id, so nothing could open the customer / supplier.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { purchasingHome } from "./purchasing-home.service.js";
import { salesHome } from "./sales-home.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("sales + purchasing home (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("Purchasing Home names the PO's supplier (perfume.vendors) and carries its id in Top vendors and Recent POs", async () => {
    const v = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ('ZZHOME Supplier', 'buy') RETURNING id::text`)).rows[0]!.id;
    const po = (await db.query<{ id: string }>(`INSERT INTO perfume.purchase_orders (vendor_id, created_by) VALUES ($1::uuid, $2::uuid) RETURNING id::text`, [v, TEST_OWNER_USER_ID])).rows[0]!.id;
    await db.query(`INSERT INTO perfume.purchase_order_lines (po_id, line_no, description, qty, unit_cost_cents) VALUES ($1::uuid, 1, 'ZZ line', 3, 1500)`, [po]);
    const h = await purchasingHome(db as never);
    expect(h.by_vendor.find((r) => r.vendor_id === v)).toMatchObject({ vendor_name: "ZZHOME Supplier", open: 1, total_cents: 4500 });
    expect(h.recent_pos.find((r) => r.id === po)).toMatchObject({ vendor_id: v, vendor_name: "ZZHOME Supplier" });
  });

  it("Sales Home groups top customers by their contact company (one row, its id) even when orders typed the name differently", async () => {
    const cc = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ('ZZHOME Buyer SA', 'test') RETURNING id::text`)).rows[0]!.id;
    for (const typed of ["ZZHOME Buyer SA", "zzhome buyer"]) {
      const o = (await db.query<{ id: string }>(`INSERT INTO perfume.sales_orders (company_id, customer_name) VALUES ($1::uuid, $2) RETURNING id::text`, [cc, typed])).rows[0]!.id;
      await db.query(`INSERT INTO perfume.sales_order_lines (order_id, line_no, description, qty, unit_price_cents) VALUES ($1::uuid, 1, 'ZZ', 10, 1000000)`, [o]);
    }
    const h = await salesHome(db as never);
    const rows = h.top_customers.filter((r) => r.company_id === cc);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ customer_name: "ZZHOME Buyer SA", orders: 2, total_cents: 20000000 });
    expect(typeof h.kpis.pos_today).toBe("number");
  });
});
