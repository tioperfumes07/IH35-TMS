import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { listVoidedLists } from "./desk.service.js";

/**
 * Voided lists (Lists tab): each voided list with how many of its lines are linked to an item and whether its vendor still has a
 * current list. One indexed count per list (prod 106 ms for 200 lists); real Postgres, rolled back.
 */
describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("listVoidedLists — one indexed count per voided list (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  const vendor = async (name: string) => (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ($1, 'buy') RETURNING id::text`, [name])).rows[0]!.id;
  const list = async (vendorId: string, label: string, current: boolean, voided: boolean) => (await db.query<{ id: string }>(
    `INSERT INTO perfume.price_lists (vendor_id, label, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents,
       is_current, imported_at, voided_at, void_reason)
     VALUES ($1::uuid, $2, '2026-11-01', $2, 'manual', 3, 3, 0, 0, 0, $3, now(), CASE WHEN $4::boolean THEN now() END, CASE WHEN $4::boolean THEN 'replaced' END) RETURNING id::text`,
    [vendorId, label, current, voided])).rows[0]!.id;
  const item = async (key: string) => (await db.query<{ id: string }>(
    `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key) VALUES ($1, 'ZZ VOID', $1, $1, $1, $1) RETURNING id::text`, [key])).rows[0]!.id;
  const row = (listId: string, n: number, itemId: string | null) => db.query(
    `INSERT INTO perfume.price_list_rows (list_id, row_no, item_id, brand, description, raw, identity_key, loose_key, match_status, suggestions, price_cents)
     VALUES ($1::uuid, $2::int, $3::uuid, 'ZZ VOID', 'line', '{"d":"line"}'::jsonb, 'zz-void-' || $2::text, 'zz-void-' || $2::text, CASE WHEN $3::uuid IS NULL THEN 'unmatched' ELSE 'matched' END, '[]'::jsonb, 100)`,
    [listId, n, itemId]);

  it("counts only the linked lines of each voided list; the vendor still having a current list is flagged", async () => {
    const v = await vendor("ZZ Void Vendor A");
    const voided = await list(v, "zz-voided-a.xlsx", false, true);
    const [a, b] = [await item("ZZ-VOID-ITEM-A"), await item("ZZ-VOID-ITEM-B")];
    await row(voided, 1, a); await row(voided, 2, b); await row(voided, 3, null);
    const current = await list(v, "zz-current-a.xlsx", true, false);
    await row(current, 1, a); // a current list's lines are not counted on the voided one

    const r = (await listVoidedLists(db as never, 200)).find((x) => x.id === voided)!;
    expect(r).toMatchObject({ linked: 2, vendor_has_current: true, vendor_name: "ZZ Void Vendor A", void_reason: "replaced" });
    expect((await listVoidedLists(db as never, 200)).some((x) => x.id === current)).toBe(false); // a current list is never on the voided list
  });

  it("a vendor with no current list → vendor_has_current false; a voided list with no linked lines → 0", async () => {
    const v = await vendor("ZZ Void Vendor B");
    const voided = await list(v, "zz-voided-b.xlsx", false, true);
    await row(voided, 1, null);
    const r = (await listVoidedLists(db as never, 200)).find((x) => x.id === voided)!;
    expect(r).toMatchObject({ linked: 0, vendor_has_current: false });
  });
});
