/**
 * ROUND L.31 M27: vendor ranking — ScentsX's real bills per vendor (createBillInClientTx through a scentsx.vendor_links link) rank and
 * tier the vendors; POs add ordered / received; a draft bill never counts. Real Postgres, rolled back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createBillInClientTx } from "../accounting/bills.service.js";
import { createLink } from "./links.service.js";
import { vendorRanking } from "./vendor-ranking.service.js";
import { reorderToPurchaseOrders } from "../perfume/replenishment.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("vendor ranking (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let co: string;
  const u = TEST_OWNER_USER_ID;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    co = (await db.query<{ id: string }>(`SELECT id::text FROM org.companies WHERE code = 'SCENTSX'`)).rows[0]!.id;
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("ranks by billed on ScentsX's books, ABC tiers, POs ordered / received, drafts excluded", async () => {
    const acct = (await db.query<{ id: string }>(`SELECT id::text FROM catalogs.accounts WHERE operating_company_id = $1::uuid AND account_number = '6990'`, [co])).rows[0]!.id;
    const mkVendor = async (name: string) => {
      const pv = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ($1, 'buy') RETURNING id::text`, [name])).rows[0]!.id;
      const v = (await db.query<{ id: string }>(`INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type) VALUES ($1::uuid, $2, 'Other') RETURNING id::text`, [co, name])).rows[0]!.id;
      await createLink(db, u, "vendor", pv, v);
      return { pv, v };
    };
    const bill = (v: string, no: string, cents: number) => createBillInClientTx(db as never, {
      operatingCompanyId: co, source: "manual", vendorId: v, billNumber: no, autoDisplayId: true, billDate: "2026-11-20", dueDate: "2026-12-20", amountCents: cents,
      lines: [{ amountCents: cents, accountId: acct, description: no }] }, u);
    const big = await mkVendor("ZZ Rank Big Distributor"), mid = await mkVendor("ZZ Rank Mid Distributor"), none = await mkVendor("ZZ Rank Never Bought");
    await bill(big.v, "VR-1", 900000);
    await bill(mid.v, "VR-2", 100000);
    const draft = await bill(none.v, "VR-3", 500000);
    await db.query(`UPDATE accounting.bills SET status = 'draft' WHERE id = $1::uuid`, [draft.id]);
    const po = (await db.query<{ id: string }>(`INSERT INTO perfume.purchase_orders (vendor_id) VALUES ($1::uuid) RETURNING id::text`, [mid.pv])).rows[0]!.id;
    await db.query(`INSERT INTO perfume.purchase_order_lines (po_id, line_no, description, qty, qty_received, unit_cost_cents) VALUES ($1::uuid, 1, 'ZZ EDP', 10, 4, 2500)`, [po]);

    const r = await vendorRanking(db);
    const by = Object.fromEntries(r.rows.map((x) => [x.vendor_id, x]));
    expect(by[big.pv]).toMatchObject({ billed_cents: 900000, billed12_cents: 900000, bills: 1, tier: "A" });
    expect(by[mid.pv]).toMatchObject({ billed_cents: 100000, bills: 1, ordered_cents: 25000, received_cents: 10000, pos: 1 });
    expect(by[none.pv]).toMatchObject({ billed_cents: 0, bills: 0, tier: null, rank: null });
    expect(by[big.pv]!.rank!).toBeLessThan(by[mid.pv]!.rank!);
    expect(r.rows.findIndex((x) => x.vendor_id === big.pv)).toBeLessThan(r.rows.findIndex((x) => x.vendor_id === none.pv));
  });

  it("cheapest_at_count — vendor with lowest price on each item is counted exactly", async () => {
    const suffix = `-ca-${Date.now()}`;
    const mkItem = async (code: string) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key) VALUES ($1, 'CA Brand', $1, $1, $2, $3) RETURNING id::text`,
      [code, `${code}-ident`, `${code}-loose`])).rows[0]!.id;

    const vA = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ($1, 'buy') RETURNING id::text`, [`ZZ CA Vendor A${suffix}`])).rows[0]!.id;
    const vB = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ($1, 'buy') RETURNING id::text`, [`ZZ CA Vendor B${suffix}`])).rows[0]!.id;
    const iX = await mkItem(`CA-X${suffix}`);
    const iY = await mkItem(`CA-Y${suffix}`);
    const iZ = await mkItem(`CA-Z${suffix}`);

    const mkList = async (vendorId: string, listLabel: string) => {
      const l = (await db.query<{ id: string }>(
        `INSERT INTO perfume.price_lists (vendor_id, label, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents, is_current, imported_at) VALUES ($1::uuid, $2, '2026-11-01', $2, 'manual', 3, 3, 0, 0, 0, true, now()) RETURNING id::text`,
        [vendorId, listLabel])).rows[0]!.id;
      return l;
    };
    let rowNo = 0;
    const addRow = async (listId: string, itemId: string, priceCents: number, brand = "CA Brand") => {
      rowNo++;
      await db.query(
        `INSERT INTO perfume.price_list_rows (list_id, row_no, item_id, brand, description, raw, identity_key, loose_key, match_status, suggestions, price_cents) VALUES ($1::uuid, $2, $3::uuid, $4, 'test', '{"d":"test"}'::jsonb, $5, $6, 'matched', '[]'::jsonb, $7)`,
        [listId, rowNo, itemId, brand, `ca-ident-${rowNo}`, `ca-loose-${rowNo}`, priceCents]);
    };

    const lA = await mkList(vA, `CA-List-A${suffix}`);
    const lB = await mkList(vB, `CA-List-B${suffix}`);
    // Item X: A=$100, B=$200 → A is cheapest
    await addRow(lA, iX, 10000);
    await addRow(lB, iX, 20000);
    // Item Y: A=$300, B=$150 → B is cheapest
    await addRow(lA, iY, 30000);
    await addRow(lB, iY, 15000);
    // Item Z: A=$100, B=$100 → both are cheapest (tied)
    await addRow(lA, iZ, 10000);
    await addRow(lB, iZ, 10000);

    // 2026-11-30 (P1): the count is per price-list ROW (the per-row original): a second, still-cheaper row for X counts, and a row with
    // no item counts (nobody can be cheaper); the last list date reads every non-voided list, not only the current one.
    await addRow(lA, iX, 12000);
    rowNo++;
    await db.query(`INSERT INTO perfume.price_list_rows (list_id, row_no, item_id, brand, description, raw, identity_key, loose_key, match_status, suggestions, price_cents)
      VALUES ($1::uuid, $2, NULL, 'CA Brand', 'no item', '{"d":"x"}'::jsonb, $3, $4, 'review', '[]'::jsonb, 5000)`, [lA, rowNo, `ca-ident-${rowNo}`, `ca-loose-${rowNo}`]);
    await db.query(`INSERT INTO perfume.price_lists (vendor_id, label, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents, is_current, imported_at)
      VALUES ($1::uuid, $2, '2026-11-20', $2, 'manual', 0, 0, 0, 0, 0, false, now())`, [vA, `CA-List-A-old${suffix}`]);

    const r = await vendorRanking(db);
    const by = Object.fromEntries(r.rows.map((x) => [x.vendor_id, x]));
    expect(by[vA]).toBeDefined();
    expect(by[vB]).toBeDefined();
    // A rows: X $100, X $120 (both < B's 200), Z (tied), and the no-item row → 4; Y $300 is not.
    expect(by[vA]!.cheapest_at_count).toBe(4);
    // B is cheapest on Y (150 < 300) and Z (tied)
    expect(by[vB]!.cheapest_at_count).toBe(2);
    // brands_carried: both have "CA Brand"
    expect(by[vA]!.brands_carried).toBeGreaterThanOrEqual(1);
    expect(by[vB]!.brands_carried).toBeGreaterThanOrEqual(1);
    // last_list_date populated
    expect(by[vA]!.last_list_date).toBe("2026-11-20");
    expect(by[vB]!.last_list_date).toBe("2026-11-01");
  });

  it("reorderToPurchaseOrders — 2 vendors produce 2 POs with correct item lines", async () => {
    const suffix = `-reo-${Date.now()}`;
    const mkItem = async (code: string) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key) VALUES ($1, 'REO Brand', $1, $1, $2, $3) RETURNING id::text`,
      [code, `${code}-ident`, `${code}-loose`])).rows[0]!.id;

    const vC = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ($1, 'buy') RETURNING id::text`, [`ZZ REO Vendor C${suffix}`])).rows[0]!.id;
    const vD = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ($1, 'buy') RETURNING id::text`, [`ZZ REO Vendor D${suffix}`])).rows[0]!.id;
    const iA = await mkItem(`REO-A${suffix}`);
    const iB = await mkItem(`REO-B${suffix}`);

    const mkList = async (vendorId: string, label: string) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.price_lists (vendor_id, label, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents, is_current, imported_at) VALUES ($1::uuid, $2, '2026-11-01', $2, 'manual', 1, 1, 0, 0, 0, true, now()) RETURNING id::text`,
      [vendorId, label])).rows[0]!.id;

    const lC = await mkList(vC, `REO-List-C${suffix}`);
    const lD = await mkList(vD, `REO-List-D${suffix}`);
    await db.query(
      `INSERT INTO perfume.price_list_rows (list_id, row_no, item_id, brand, description, raw, identity_key, loose_key, match_status, suggestions, price_cents) VALUES ($1::uuid, 1, $2::uuid, 'REO Brand', 'REO Item A', '{"d":"REO Item A"}'::jsonb, $3, $4, 'matched', '[]'::jsonb, 5000)`,
      [lC, iA, `reo-ident-a${suffix}`, `reo-loose-a${suffix}`]);
    await db.query(
      `INSERT INTO perfume.price_list_rows (list_id, row_no, item_id, brand, description, raw, identity_key, loose_key, match_status, suggestions, price_cents) VALUES ($1::uuid, 1, $2::uuid, 'REO Brand', 'REO Item B', '{"d":"REO Item B"}'::jsonb, $3, $4, 'matched', '[]'::jsonb, 7500)`,
      [lD, iB, `reo-ident-b${suffix}`, `reo-loose-b${suffix}`]);

    // Location for the POs
    const loc = `REO${suffix.slice(-6).replace(/-/g, "")}`;
    await db.query(`INSERT INTO perfume.locations (code, name, sort_order, active, kind, own) VALUES ($1, $1, 999, true, 'warehouse', true) ON CONFLICT (code) DO NOTHING`, [loc]);
    // Items must be below their minimum stock level for reorder to pick them up
    for (const itemId of [iA, iB]) {
      await db.query(
        `INSERT INTO perfume.item_stock (item_id, location_code, qty, min_qty) VALUES ($1::uuid, $2, 0, 10) ON CONFLICT (item_id, location_code) DO UPDATE SET qty = 0, min_qty = 10`,
        [itemId, loc]);
    }

    const result = await reorderToPurchaseOrders(db as never, u, { location_code: loc, item_ids: [iA, iB] });
    expect(result.purchase_orders).toHaveLength(2);

    const poIds = result.purchase_orders.map((p: { id: string; number: string; vendor_id: string; lines: number }) => p.id);
    for (const poId of poIds) {
      const lines = (await db.query<{ item_id: string; price_list_row_id: string | null }>(
        `SELECT item_id::text, price_list_row_id::text FROM perfume.purchase_order_lines WHERE po_id = $1::uuid`, [poId])).rows;
      expect(lines.length).toBeGreaterThan(0);
      expect(lines[0]!.price_list_row_id).not.toBeNull();
    }

    // Each PO is for a different vendor
    const vendors = (await db.query<{ vendor_id: string }>(
      `SELECT vendor_id::text FROM perfume.purchase_orders WHERE id = ANY($1::uuid[])`, [poIds])).rows.map((r) => r.vendor_id);
    const uniqueVendors = new Set(vendors);
    expect(uniqueVendors.size).toBe(2);
  });
});
