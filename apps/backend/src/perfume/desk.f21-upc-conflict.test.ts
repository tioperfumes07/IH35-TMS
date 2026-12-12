/**
 * F21 guard: confirmRow must NEVER move a barcode that another product already carries.
 * When a tester/set/mini/refill item is confirmed and the barcode is already on a different item,
 * the barcode must stay on the original holder (upc_kept_on returned, item_upcs unchanged).
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { confirmRow, rolesOfKind } from "./desk.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
describeIntegration("F21: confirmRow never moves a barcode another product carries", () => {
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

  it("tester item confirm: barcode stays on the regular item, upc_kept_on returned", async () => {
    // 9-digit code skips GS1 check-digit validation in normalizeUpc; satisfies item_upcs_upc_check
    const UPC_RAW = "123456789";
    const roles = rolesOfKind("buy" as never);

    const vendorId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (name, kind, roles) VALUES ('ZZF21 SUPPLIER','buy',$1::text[]) RETURNING id`,
      [roles]
    )).rows[0].id;

    const regularItem = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (name, display_name, identity_key, loose_key, product_type)
         VALUES ('ZZF21 EDP 3.4','ZZF21 EDP 3.4','zzf21-edp-34','zzf21 edp 34',NULL) RETURNING id`
    )).rows[0].id;

    const testerItem = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (name, display_name, identity_key, loose_key, product_type)
         VALUES ('ZZF21 EDP 3.4 TESTER','ZZF21 EDP 3.4 TESTER',
                 'zzf21-edp-34-tester','zzf21 edp 34 tester','tester') RETURNING id`
    )).rows[0].id;

    // UPC is on the regular item (direct insert, bypassing normalizeUpc)
    await db.query(`INSERT INTO perfume.item_upcs (upc, item_id) VALUES ($1, $2)`, [UPC_RAW, regularItem]);

    // Create a price list and a tester row for the same UPC
    const listId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.price_lists
         (vendor_id, list_date, file_name, source_kind, is_current,
          price_total_file_cents, price_total_saved_cents, rows_read, rows_saved, rows_skipped)
         VALUES ($1,'2026-12-10','f21.xlsx','xlsx',true,800,800,1,1,0) RETURNING id`,
      [vendorId]
    )).rows[0].id;

    const rowId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.price_list_rows
         (list_id, row_no, description, upc, price_cents,
          identity_key, loose_key, match_status, raw)
         VALUES ($1,1,'ZZF21 EDP SP 3.4oz TESTER',$2,800,
                 'zzf21-edp-34-tester','zzf21 edp 34 tester','unmatched','{}') RETURNING id`,
      [listId, UPC_RAW]
    )).rows[0].id;

    // Confirm the tester row → testerItem; UPC must NOT move from regularItem
    const res = await confirmRow(db as never, TEST_OWNER_USER_ID, rowId, { item_id: testerItem });
    expect(res.action).toBe("linked");

    // upc_kept_on must equal regularItem
    expect((res as Record<string, unknown>).upc_kept_on).toBe(regularItem);

    // UPC must still be on the regular item
    const afterHolder = (await db.query<{ item_id: string }>(
      `SELECT item_id FROM perfume.item_upcs WHERE upc = $1`, [UPC_RAW]
    )).rows[0]?.item_id;
    expect(afterHolder).toBe(regularItem);
    expect(afterHolder).not.toBe(testerItem);
  });

  it("L.117 regular item confirm: a barcode other lines still carry stays on its holder", async () => {
    const UPC = "987654321";
    const vendorId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (name, kind, roles) VALUES ('ZZL117 SUPPLIER','buy',$1::text[]) RETURNING id`,
      [rolesOfKind("buy")])).rows[0].id;
    const mk = async (name: string, key: string) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, display_name, identity_key, loose_key, size_ml) VALUES ('ZZL117',$1,$1,$2,$2,100) RETURNING id`,
      [name, key])).rows[0].id;
    const edp = await mk("ZZL117 EDP", "zzl117-edp");
    const mist = await mk("ZZL117 MIST", "zzl117-mist");
    await db.query(`INSERT INTO perfume.item_upcs (upc, item_id) VALUES ($1,$2)`, [UPC, edp]);
    const listId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.price_lists (vendor_id, list_date, file_name, source_kind, is_current,
         price_total_file_cents, price_total_saved_cents, rows_read, rows_saved, rows_skipped)
       VALUES ($1,'2026-12-10','l117.xlsx','xlsx',true,0,0,2,2,0) RETURNING id`, [vendorId])).rows[0].id;
    const row = async (n: number, d: string, item: string | null) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.price_list_rows (list_id, row_no, description, upc, price_cents, identity_key, loose_key, match_status, raw, item_id)
       VALUES ($1,$2,$3,$4,100,'k','k','matched','{}',$5) RETURNING id`, [listId, n, d, UPC, item])).rows[0].id;
    await row(1, "ZZL117 EDP 100ML", edp);
    const mistRow = await row(2, "ZZL117 MIST 250ML", edp);
    const res = await confirmRow(db as never, TEST_OWNER_USER_ID, mistRow, { item_id: mist });
    expect(res.action).toBe("linked");
    const holder = (await db.query<{ item_id: string }>(`SELECT item_id FROM perfume.item_upcs WHERE upc = $1`, [UPC])).rows[0]?.item_id;
    expect(holder).toBe(edp);
    const linked = (await db.query<{ item_id: string }>(`SELECT item_id FROM perfume.price_list_rows WHERE id = $1`, [mistRow])).rows[0]?.item_id;
    expect(linked).toBe(mist);
  });
});
