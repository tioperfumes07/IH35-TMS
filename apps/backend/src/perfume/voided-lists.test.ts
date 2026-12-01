import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { listVoidedLists } from "./desk.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("listVoidedLists — CTE replaces N+1 (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("returns VoidedList[] with linked count and vendor_has_current flag", async () => {
    const vendorId = "00000000-1234-0000-0000-000000000001";
    const listId = "00000000-1234-0000-0000-000000000002";
    const listId2 = "00000000-1234-0000-0000-000000000003";
    // minimal vendor
    await db.query(`INSERT INTO perfume.vendors (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [vendorId, "ZZ Test Vendor"]);
    // voided list
    await db.query(
      `INSERT INTO perfume.price_lists (id, vendor_id, list_date, rows_saved, voided_at, void_reason, is_current)
       VALUES ($1, $2, current_date, 5, now(), 'replaced', false) ON CONFLICT DO NOTHING`,
      [listId, vendorId]);
    // 3 rows — 2 with item_id, 1 without
    const itemId = "00000000-1234-0000-0000-000000000004";
    const itemId2 = "00000000-1234-0000-0000-000000000005";
    await db.query(`INSERT INTO perfume.items (id, display_name) VALUES ($1, 'ZZ Item A'), ($2, 'ZZ Item B') ON CONFLICT DO NOTHING`, [itemId, itemId2]);
    await db.query(`INSERT INTO perfume.price_list_rows (list_id, item_id, vendor_sku, price_cents) VALUES ($1, $2, 'ZZ-A', 100), ($1, $3, 'ZZ-B', 200), ($1, NULL, 'ZZ-C', 300) ON CONFLICT DO NOTHING`, [listId, itemId, itemId2]);
    // current list for the same vendor (vendor_has_current = true)
    await db.query(
      `INSERT INTO perfume.price_lists (id, vendor_id, list_date, rows_saved, is_current)
       VALUES ($1, $2, current_date, 3, true) ON CONFLICT DO NOTHING`,
      [listId2, vendorId]);

    const rows = await listVoidedLists(db as never, 50);
    const r = rows.find((x) => x.id === listId);
    expect(r).toBeTruthy();
    expect(r!.linked).toBe(2);
    expect(r!.vendor_has_current).toBe(true);
    expect(r!.vendor_name).toBe("ZZ Test Vendor");
    expect(typeof r!.rows_saved).toBe("number");
    expect(r!.voided_at).toBeTruthy();
  });

  it("vendor_has_current is false when no active list", async () => {
    const vendorId = "00000000-9999-0000-0000-000000000001";
    const listId = "00000000-9999-0000-0000-000000000002";
    await db.query(`INSERT INTO perfume.vendors (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [vendorId, "ZZ Test Vendor 2"]);
    await db.query(
      `INSERT INTO perfume.price_lists (id, vendor_id, list_date, rows_saved, voided_at, void_reason, is_current)
       VALUES ($1, $2, current_date, 0, now(), 'test', false) ON CONFLICT DO NOTHING`,
      [listId, vendorId]);
    const rows = await listVoidedLists(db as never, 50);
    const r = rows.find((x) => x.id === listId);
    expect(r).toBeTruthy();
    expect(r!.linked).toBe(0);
    expect(r!.vendor_has_current).toBe(false);
  });
});
