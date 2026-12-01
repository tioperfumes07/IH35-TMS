/** 2026-12-01 (CC-3 sweep: desk/home 1,254 ms cold): deskHome reads the current lists' lines once. This test proves the one-pass query
 *  returns exactly what the five separate queries returned — KPIs and the per-vendor table, including a current list with no lines. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { importList, rolesOfKind } from "./desk.service.js";
import { deskHome } from "./desk-home.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("perfume desk home (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("one pass = the five separate counts, and a list with no lines still shows", async () => {
    const v = async (name: string, kind: string) => (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind, roles) VALUES ($1, $2, $3::text[]) RETURNING id`, [name, kind, rolesOfKind(kind as never)])).rows[0]!.id;
    const sup = await v("ZZDESKHOME SUP", "buy");
    const empty = await v("ZZDESKHOME EMPTY", "buy");
    const line = (row_no: number, upc: string, d: string, price: string) => ({ row_no, upc, brand: "ZZDH", description: d, price });
    await importList(db as never, TEST_OWNER_USER_ID, { vendor_id: sup, list_date: "2026-11-30", file_name: "s.xlsx", source_kind: "xlsx", rows_read: 2, file_price_total_cents: 2500,
      rows: [line(1, "8100000000912", "ZZDH ONE (W) EDP SP 3.4oz", "15.00"), line(2, "8100000000929", "ZZDH TWO (M) EDT SP 3.4oz", "10.00")] });
    await db.query(`INSERT INTO perfume.price_lists (vendor_id, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents, is_current) VALUES ($1, '2026-10-01', 'e.xlsx', 'xlsx', 0, 0, 0, 0, 0, true)`, [empty]);

    const old = (await db.query(`SELECT (SELECT count(*)::int FROM perfume.price_lists l WHERE l.is_current AND l.voided_at IS NULL) AS current_lists,
            (SELECT count(DISTINCT l.vendor_id)::int FROM perfume.price_lists l WHERE l.is_current AND l.voided_at IS NULL) AS vendors_with_list,
            (SELECT count(*)::int FROM perfume.price_lists l WHERE l.is_current AND l.voided_at IS NULL AND l.list_date < current_date - 30) AS lists_older_30d,
            (SELECT count(*)::int FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id WHERE l.is_current AND l.voided_at IS NULL AND r.match_status = 'matched') AS rows_matched,
            (SELECT count(*)::int FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id WHERE l.is_current AND l.voided_at IS NULL AND r.match_status = 'review') AS rows_review,
            (SELECT count(*)::int FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id WHERE l.is_current AND l.voided_at IS NULL AND r.match_status = 'unmatched') AS rows_unmatched,
            (SELECT count(*)::int FROM perfume.items i WHERE i.merged_into_id IS NULL) AS items,
            (SELECT count(*)::int FROM perfume.items i WHERE i.merged_into_id IS NULL AND EXISTS (SELECT 1 FROM perfume.item_costs ic WHERE ic.item_id = i.id AND coalesce(ic.avg_cost_cents, ic.last_cost_cents, 0) > 0)) AS items_with_cost,
            (SELECT count(DISTINCT r.item_id)::int FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id WHERE l.is_current AND l.voided_at IS NULL AND r.match_status = 'matched') AS items_on_a_list`)).rows[0];
    const oldVendors = (await db.query(`SELECT coalesce(v.short_name, v.name) AS vendor, v.kind, to_char(l.list_date, 'YYYY-MM-DD') AS list_date,
            count(*) FILTER (WHERE r.match_status = 'matched')::int AS matched, count(*) FILTER (WHERE r.match_status = 'review')::int AS review,
            count(*) FILTER (WHERE r.match_status = 'unmatched')::int AS unmatched
       FROM perfume.price_lists l JOIN perfume.vendors v ON v.id = l.vendor_id LEFT JOIN perfume.price_list_rows r ON r.list_id = l.id
      WHERE l.is_current AND l.voided_at IS NULL GROUP BY 1, 2, 3`)).rows;

    const h = await deskHome(db as never);
    expect(h.kpis).toEqual(old);
    const key = (r: { vendor: string; kind: string; list_date: string }) => `${r.vendor}|${r.kind}|${r.list_date}`;
    expect([...h.by_vendor].sort((a, b) => key(a).localeCompare(key(b)))).toEqual([...oldVendors].sort((a, b) => key(a).localeCompare(key(b))));
    expect(h.by_vendor.find((r) => r.vendor === "ZZDESKHOME EMPTY")).toMatchObject({ matched: 0, review: 0, unmatched: 0, list_date: "2026-10-01" });
    expect(h.by_vendor.filter((r) => r.vendor === "ZZDESKHOME SUP").reduce((t, r) => t + r.matched + r.review + r.unmatched, 0)).toBe(2);
  });
});
