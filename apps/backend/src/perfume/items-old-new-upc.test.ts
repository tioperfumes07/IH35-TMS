/**
 * B19 / 108.3 guard: old-vs-new UPC groups.
 * Guard test: Tous Kids Girl 8436603331029 (NEW) vs 8436038838216.
 * Real Postgres, one transaction rolled back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { listOldNewUpcGroups, applyOldNewUpcNew } from "./items-old-new-upc.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("B19 old-new UPC groups (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let itemId: string;
  let oldListId: string;
  let newListId: string;

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");

    // A minimal vendor (inventory kind = HK stock)
    const vendor = (await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (name, kind) VALUES ('ZZ-TEST-HK-VENDOR', 'inventory') RETURNING id::text`
    )).rows[0]!.id;

    // Old price list (HK Nov)
    oldListId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.price_lists (vendor_id, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents, is_current)
       VALUES ($1::uuid, '2026-11-10', 'hk-nov.xlsx', 'xlsx', 1, 1, 0, 0, 0, false) RETURNING id::text`,
      [vendor]
    )).rows[0]!.id;

    // New price list (HK Dec — a month later)
    newListId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.price_lists (vendor_id, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents, is_current)
       VALUES ($1::uuid, '2026-12-08', 'hk-dec.xlsx', 'xlsx', 1, 1, 0, 0, 0, true) RETURNING id::text`,
      [vendor]
    )).rows[0]!.id;

    // Item: Tous Kids Girl (the guard example)
    itemId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, identity_key, loose_key, display_name)
       VALUES ('TOUS', 'KIDS GIRL', 90, 'EDT', 'W', 'TOUS|KIDS GIRL|90|EDT|W|', 'KIDS GIRL|90|EDT|W|', 'Tous · KIDS GIRL · 90 ml')
       RETURNING id::text`
    )).rows[0]!.id;

    // Old UPC (Nov list)
    await db.query(
      `INSERT INTO perfume.item_upcs (upc, item_id, first_seen_list_id) VALUES ('8436038838216', $1::uuid, $2::uuid)`,
      [itemId, oldListId]
    );
    // New UPC (Dec list — newer barcode)
    await db.query(
      `INSERT INTO perfume.item_upcs (upc, item_id, first_seen_list_id) VALUES ('8436603331029', $1::uuid, $2::uuid)`,
      [itemId, newListId]
    );
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("lists the Tous Kids Girl group as date-proven", async () => {
    const { groups } = await listOldNewUpcGroups(db as never);
    const g = groups.find((x) => x.item_id === itemId);
    expect(g).toBeDefined();
    expect(g!.date_proven).toBe(true);
    expect(g!.already_new).toBe(false);
    expect(g!.oldest_date).toBe("2026-11-10");
    expect(g!.newest_date).toBe("2026-12-08");
    // Both UPCs present
    const upcs = g!.upcs.map((u) => u.upc);
    expect(upcs).toContain("8436038838216");
    expect(upcs).toContain("8436603331029");
    // Newer UPC is on the Dec list
    const newer = g!.upcs.find((u) => u.upc === "8436603331029")!;
    expect(newer.list_date).toBe("2026-12-08");
  });

  it("apply adds (NEW) to the item name and logs an event", async () => {
    const result = await applyOldNewUpcNew(db as never, TEST_OWNER_USER_ID, { ids: [itemId], dry_run: false });
    expect(result.applied).toBe(1);
    expect(result.skipped).toBe(0);
    const sample = result.samples[0]!;
    expect(sample.from).toBe("KIDS GIRL");
    expect(sample.to).toBe("KIDS GIRL (NEW)");
    expect(sample.reason).toBe("date proven");

    // Verify the DB was updated
    const row = (await db.query<{ name: string }>(`SELECT name FROM perfume.items WHERE id = $1::uuid`, [itemId])).rows[0]!;
    expect(row.name).toBe("KIDS GIRL (NEW)");

    // Verify event was logged
    const ev = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM perfume.item_events WHERE item_id = $1::uuid AND kind = 'edited'`, [itemId])).rows[0]!;
    expect(ev.n).toBeGreaterThanOrEqual(1);
  });

  it("dry_run does not change the name", async () => {
    // Reset name first
    await db.query(`UPDATE perfume.items SET name = 'KIDS GIRL', updated_at = now() WHERE id = $1::uuid`, [itemId]);
    const result = await applyOldNewUpcNew(db as never, TEST_OWNER_USER_ID, { ids: [itemId], dry_run: true });
    expect(result.dry_run).toBe(true);
    expect(result.applied).toBe(1);
    const row = (await db.query<{ name: string }>(`SELECT name FROM perfume.items WHERE id = $1::uuid`, [itemId])).rows[0]!;
    // Name unchanged on dry run
    expect(row.name).toBe("KIDS GIRL");
  });

  it("skips items that already have NEW in name", async () => {
    await db.query(`UPDATE perfume.items SET name = 'KIDS GIRL (NEW)', updated_at = now() WHERE id = $1::uuid`, [itemId]);
    const result = await applyOldNewUpcNew(db as never, TEST_OWNER_USER_ID, { ids: [itemId], dry_run: false });
    expect(result.applied).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.samples[0]!.reason).toBe("already has NEW");
  });
});
