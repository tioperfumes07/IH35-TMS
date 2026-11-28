/**
 * Company brands (CC-2 L.41): one row per brand — vendor price-list lines, ScentsX customer units, open trades.
 * Integration test: seeded vendor with 2 price-list brands + customer trade 1 brand → 3 rows, right numbers.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { companyBrands } from "./company-brands.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("companyBrands (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let companyId: string;

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");

    // A contact company that is both a vendor and a trade buyer.
    companyId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role) VALUES ('ZZ Brands Co', 'test', 'vendor') RETURNING id::text`)).rows[0]!.id;

    // Vendor record pointing to the contact company.
    const vendorId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (name, company_id, created_by) VALUES ('ZZ Brands Co', $1::uuid, $2::uuid) RETURNING id::text`,
      [companyId, TEST_OWNER_USER_ID])).rows[0]!.id;

    // A current price list for that vendor.
    const listId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.price_lists (vendor_id, list_date, label, file_name, source_kind, rows_read, rows_saved, rows_skipped,
         price_total_file_cents, price_total_saved_cents, is_current, imported_by)
       VALUES ($1::uuid, '2026-11-28', 'ZZ List', 'zz.xlsx', 'xlsx', 3, 3, 0, 5000, 5000, true, $2::uuid) RETURNING id::text`,
      [vendorId, TEST_OWNER_USER_ID])).rows[0]!.id;

    // Two items with distinct brands.
    const itemA = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (name, display_name, internal_code, brand, identity_key, loose_key, created_by) VALUES ('ZZ Item A', 'ZZ Item A', 'ZZA', 'BRAND_ALPHA', 'zz-zza', 'zz-zza', $1::uuid) RETURNING id::text`,
      [TEST_OWNER_USER_ID])).rows[0]!.id;
    const itemB1 = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (name, display_name, internal_code, brand, identity_key, loose_key, created_by) VALUES ('ZZ Item B1', 'ZZ Item B1', 'ZZB1', 'BRAND_BETA', 'zz-zzb1', 'zz-zzb1', $1::uuid) RETURNING id::text`,
      [TEST_OWNER_USER_ID])).rows[0]!.id;
    const itemB2 = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (name, display_name, internal_code, brand, identity_key, loose_key, created_by) VALUES ('ZZ Item B2', 'ZZ Item B2', 'ZZB2', 'BRAND_BETA', 'zz-zzb2', 'zz-zzb2', $1::uuid) RETURNING id::text`,
      [TEST_OWNER_USER_ID])).rows[0]!.id;

    // 1 price_list_row for BRAND_ALPHA, 2 for BRAND_BETA.
    for (const itemId of [itemA]) {
      await db.query(`INSERT INTO perfume.price_list_rows (list_id, row_no, raw, description, identity_key, loose_key, match_status, item_id, price_cents)
         VALUES ($1::uuid, 1, '{}'::jsonb, 'ZZ A', 'zz-a', 'zz-a', 'matched', $2::uuid, 1000)`, [listId, itemId]);
    }
    for (const itemId of [itemB1, itemB2]) {
      await db.query(`INSERT INTO perfume.price_list_rows (list_id, row_no, raw, description, identity_key, loose_key, match_status, item_id, price_cents)
         VALUES ($1::uuid, 2, '{}'::jsonb, 'ZZ B', 'zz-b', 'zz-b', 'matched', $2::uuid, 2000)`, [listId, itemId]);
    }

    // Open trade with brand BRAND_GAMMA, this company is the from_company.
    await db.query(
      `INSERT INTO perfume.trades (item, brand, upc, from_company_id, buy_cents, sell_cents, qty, stage, created_by)
       VALUES ('ZZ Gamma Frag', 'BRAND_GAMMA', '000000000000', $1::uuid, 500, 1000, 100, 'offer_received', $2::uuid)`,
      [companyId, TEST_OWNER_USER_ID]);
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("3 rows: BRAND_ALPHA (1 vendor line) + BRAND_BETA (2 vendor lines) + BRAND_GAMMA (1 open trade)", async () => {
    const result = await companyBrands(db as unknown as pg.PoolClient, companyId);
    expect(result.brands.length).toBe(3);
    const alpha = result.brands.find((r) => r.brand === "BRAND_ALPHA");
    const beta = result.brands.find((r) => r.brand === "BRAND_BETA");
    const gamma = result.brands.find((r) => r.brand === "BRAND_GAMMA");
    expect(alpha).toMatchObject({ vendor_lines: 1, open_trades: 0 });
    expect(beta).toMatchObject({ vendor_lines: 2, open_trades: 0 });
    expect(gamma).toMatchObject({ vendor_lines: 0, open_trades: 1 });
  });

  it("empty result for a company with no brand associations", async () => {
    const noCoId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source) VALUES ('ZZ No Brands', 'test') RETURNING id::text`)).rows[0]!.id;
    const result = await companyBrands(db as unknown as pg.PoolClient, noCoId);
    expect(result.brands).toHaveLength(0);
  });
});
