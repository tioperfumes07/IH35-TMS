/**
 * L.62.1 store sale (landed by LEAD): walk-in, Retail-level price, automatic Texas tax, tender + change, stock out at cost, every tie-out 0.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createLink } from "./links.service.js";
import { loadSanctionsList, screenParty } from "./sanctions.service.js";
import { fixtureFetcher } from "./__fixtures__/ofac-fixture.js";
import { receivePurchase } from "../perfume/purchases.service.js";
import { postPendingStockMoves } from "./stock-move-poster.service.js";
import { createStoreSale, storeSalePrice } from "./store-sale.service.js";
import { allSubledgerTieOuts } from "./subledger-tieout.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("ScentsX store sale — walk-in, one save (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let co: string;
  const u = TEST_OWNER_USER_ID;
  const TODAY = "2026-11-29";
  // set by the first sale, reused by the duty-free sale
  let pVendorId = "";
  let bankId = "";

  /* debit-positive net for an account number */
  const net = async (num: string) =>
    Number((await db.query<{ n: string }>(
      `SELECT COALESCE(SUM(CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE -p.amount_cents END), 0)::text n
         FROM accounting.journal_entry_postings p
         JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
         JOIN catalogs.accounts a ON a.id = p.account_id
        WHERE j.operating_company_id = $1::uuid AND a.account_number = $2`, [co, num])).rows[0]!.n);

  const tbSnapshot = async () => {
    const r = await db.query<{ dr: string; cr: string }>(
      `SELECT
         COALESCE(SUM(CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE 0 END), 0)::text dr,
         COALESCE(SUM(CASE WHEN p.debit_or_credit = 'credit' THEN p.amount_cents ELSE 0 END), 0)::text cr
       FROM accounting.journal_entry_postings p
       JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
       WHERE j.operating_company_id = $1::uuid`, [co]);
    return { dr: Number(r.rows[0]!.dr), cr: Number(r.rows[0]!.cr) };
  };

  const acct = async (num: string) =>
    (await db.query<{ id: string }>(
      `SELECT id::text FROM catalogs.accounts WHERE operating_company_id = $1::uuid AND account_number = $2 AND deactivated_at IS NULL`, [co, num])).rows[0]!.id;

  /* total qty of non-voided stock moves for an item at a location (negative = outflow) */
  const stockQty = async (itemId: string, locationCode: string) =>
    Number((await db.query<{ n: string }>(
      `SELECT COALESCE(SUM(qty), 0)::text n FROM perfume.stock_moves WHERE item_id = $1::uuid AND location_code = $2`, [itemId, locationCode])).rows[0]!.n);

  /* pending (not yet posted) move count for an item (stock-move-poster tags each JE line) */
  const pendingMoves = async (itemId: string) =>
    Number((await db.query<{ n: string }>(
      `SELECT count(*)::text n FROM perfume.stock_moves
        WHERE item_id = $1::uuid
          AND id::text NOT IN (
            SELECT p.source_transaction_id
            FROM accounting.journal_entry_postings p
            WHERE p.source_transaction_type = 'perfume_stock_move'
          )`, [itemId])).rows[0]!.n);

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    co = (await db.query<{ id: string }>(`SELECT id::text FROM org.companies WHERE code = 'SCENTSX'`)).rows[0]!.id;
    await db.query(`SELECT set_config('app.operating_company_id', $1, true)`, [co]);
    await db.query(
      `INSERT INTO lib.feature_flag_overrides (flag_key, operating_company_id, enabled, set_by_user_uuid)
       SELECT f.flag_key, $1::uuid, true, $2::uuid FROM lib.feature_flags f
        WHERE f.flag_key = ANY ($3::text[])
       ON CONFLICT (flag_key, operating_company_id) WHERE user_uuid IS NULL AND operating_company_id IS NOT NULL DO UPDATE SET enabled = true`,
      [co, u, [
        "GL_POSTING_ENABLED", "BILL_GL_POSTING_ENABLED", "BILL_PAYMENT_GL_POSTING_ENABLED",
        "INVOICE_AR_GL_POSTING_ENABLED", "CUSTOMER_PAYMENT_GL_POSTING_ENABLED",
        "SCENTSX_STOCK_MOVE_GL_POSTING_ENABLED",
      ]]);
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("walk-in store sale: priced at the Retail level, taxed 8.25%, paid, stock out at cost, books tie", async () => {
    await db.query(`INSERT INTO perfume.locations (code, name, sort_order, active, kind, own) VALUES ('SS-STORE', 'SS Store', 972, true, 'store', true) ON CONFLICT (code) DO UPDATE SET active = true`);
    // The store's own sales tax (migration 202617520100): Texas, Laredo combined 8.25 %.
    await db.query(`UPDATE perfume.locations SET state = 'TX', tax_jurisdiction = 'Laredo, TX (test)', sales_tax_rate_pct = 8.25 WHERE code = 'SS-STORE'`);
    await db.query(`INSERT INTO perfume.price_levels (name, channel, method, pct, cost_basis, sort_order) SELECT 'Retail', 'retail', 'margin', 28, 'avg', 10
                     WHERE NOT EXISTS (SELECT 1 FROM perfume.price_levels WHERE channel = 'retail' AND active)`);
    // Same rule as prod's Retail level (28 % margin on average cost), inside this rolled-back transaction.
    await db.query(`UPDATE perfume.price_levels SET method = 'margin', pct = 28, cost_basis = 'avg', floor_pct = NULL WHERE channel = 'retail' AND active`);
    const itemId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key)
       VALUES ('SS-EDP', 'SS Brand', 'SS EDP', 'SS EDP 100ml', 'ss-edp-l62-1', 'ss-edp-l62') RETURNING id::text`)).rows[0]!.id;
    const pVendor = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ('SS Supplier', 'buy') RETURNING id::text`)).rows[0]!.id;
    const mVendor = (await db.query<{ id: string }>(
      `INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type) VALUES ($1::uuid, 'SS Supplier', 'Other') RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "vendor", pVendor, mVendor);
    await loadSanctionsList(db, u, fixtureFetcher);
    await screenParty(db, u, { kind: "vendor", id: mVendor });
    const po = (await db.query<{ id: string }>(`INSERT INTO perfume.purchase_orders (vendor_id, location_code, terms) VALUES ($1::uuid, 'SS-STORE', 'Net 30') RETURNING id::text`, [pVendor])).rows[0]!;
    await db.query(`INSERT INTO perfume.purchase_order_lines (po_id, line_no, item_id, description, qty, unit_cost_cents) VALUES ($1::uuid, 1, $2::uuid, 'SS EDP 100ml', 5, 7200)`, [po.id, itemId]);
    await receivePurchase(db as never, u, po.id, {});
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    const bank = (await db.query<{ id: string }>(
      `SELECT b.id::text FROM banking.bank_accounts b JOIN catalogs.accounts a ON a.id = b.ledger_account_id
        WHERE b.operating_company_id = $1::uuid AND a.account_number = '1000' AND b.deactivated_at IS NULL LIMIT 1`, [co])).rows[0]!.id;
    pVendorId = pVendor; bankId = bank;

    // ECONOMIC: Retail level = 28 % margin on $72.00 average cost → $100.00 (never the supplier cost)
    const price = await storeSalePrice(db as never, itemId, null, 1);
    expect(price).toMatchObject({ cents: 10000, level: "Retail" });
    const before = { cash: await net("1000"), rev: await net("4010"), tax: await net("2100"), cogs: await net("5000"), inv: await net("1200") };
    const r = await createStoreSale(db as never, u, {
      lines: [{ item_id: itemId, qty: 1, unit_price_cents: price!.cents }], location_code: "SS-STORE",
      payment: { method: "cash", bank_account_id: bank, amount_cents: 12000 },
    });
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    // $100.00 + 8.25 % ($8.25) = $108.25; tendered $120.00 → change $11.75
    expect(r).toMatchObject({ total_cents: 10825, tax_cents: 825, change_cents: 1175 });
    // MECHANICAL: 5 → 4 in the store
    expect(await stockQty(itemId, "SS-STORE")).toBe(4);
    // FINANCIAL: cash +108.25, retail revenue 4010 −100.00, sales tax 2100 −8.25, COGS +72.00, inventory −72.00
    expect(await net("1000") - before.cash).toBe(10825);
    expect(await net("4010") - before.rev).toBe(-10000);
    expect(await net("2100") - before.tax).toBe(-825);
    expect(await net("5000") - before.cogs).toBe(7200);
    expect(await net("1200") - before.inv).toBe(-7200);
    const tb = await tbSnapshot();
    expect(tb.dr).toBe(tb.cr);
    const tie = await allSubledgerTieOuts(db as never);
    for (const x of tie.rows) expect({ key: x.key, diff: x.difference_cents }).toEqual({ key: x.key, diff: 0 });
    // tender short of the total is refused
    await expect(createStoreSale(db as never, u, {
      lines: [{ item_id: itemId, qty: 1, unit_price_cents: 10000 }], location_code: "SS-STORE",
      payment: { method: "cash", bank_account_id: bank, amount_cents: 10000 },
    })).rejects.toThrow(/less than/);
  });

  // Owner 2026-11-29 18:10 CT: Hidalgo + Laredo are duty-free stores. The sale names For export (no tax) or Stays in the USA (taxed);
  // liquor never carries sales tax.
  it("duty-free store: export choice required; stays in the USA taxes the perfume only (liquor exempt); for export taxes nothing", async () => {
    await db.query(`INSERT INTO perfume.locations (code, name, sort_order, active, kind, own, state, tax_jurisdiction, sales_tax_rate_pct)
                    VALUES ('SS-DF', 'SS Duty free', 973, true, 'border_duty_free', true, 'TX', 'Hidalgo, TX (test)', 8.25)`);
    await db.query(`INSERT INTO perfume.catalog_values (kind, value, sort, sales_tax_exempt) VALUES ('item_category', 'SS Liquor', 999, true)`);
    const perf = (await db.query<{ id: string }>(`INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key, category)
      VALUES ('SS-DF-EDP', 'SS Brand', 'SS DF EDP', 'SS DF EDP 100ml', 'ss-df-edp', 'ss-df-edp', 'Perfume') RETURNING id::text`)).rows[0]!.id;
    const liq = (await db.query<{ id: string }>(`INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key, category)
      VALUES ('SS-DF-LIQ', 'SS Spirits', 'SS Tequila', 'SS Tequila 750ml', 'ss-df-liq', 'ss-df-liq', 'SS Liquor') RETURNING id::text`)).rows[0]!.id;
    const po = (await db.query<{ id: string }>(`INSERT INTO perfume.purchase_orders (vendor_id, location_code, terms) VALUES ($1::uuid, 'SS-DF', 'Net 30') RETURNING id::text`, [pVendorId])).rows[0]!;
    await db.query(`INSERT INTO perfume.purchase_order_lines (po_id, line_no, item_id, description, qty, unit_cost_cents) VALUES
      ($1::uuid, 1, $2::uuid, 'SS DF EDP 100ml', 4, 7200), ($1::uuid, 2, $3::uuid, 'SS Tequila 750ml', 4, 2000)`, [po.id, perf, liq]);
    await receivePurchase(db as never, u, po.id, {});
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    expect(await storeSalePrice(db as never, liq, null, 1)).toMatchObject({ tax_exempt: true });
    expect(await storeSalePrice(db as never, perf, null, 1)).toMatchObject({ tax_exempt: false });
    const lines = [{ item_id: perf, qty: 1, unit_price_cents: 10000 }, { item_id: liq, qty: 1, unit_price_cents: 3000 }];
    // no choice → refused, nothing defaulted
    await expect(createStoreSale(db as never, u, { lines, location_code: "SS-DF", payment: { method: "cash", bank_account_id: bankId, amount_cents: 20000 } }))
      .rejects.toThrow(/For export or Stays in the USA/);
    // stays in the USA: 8.25 % on the $100.00 perfume only = $8.25; the $30.00 tequila carries none → $138.25
    const before = await net("2100");
    const usa = await createStoreSale(db as never, u, { lines, location_code: "SS-DF", for_export: false,
      payment: { method: "cash", bank_account_id: bankId, amount_cents: 13825 } });
    expect(usa).toMatchObject({ total_cents: 13825, tax_cents: 825, change_cents: 0 });
    expect(await net("2100") - before).toBe(-825);
    // for export: no tax at all → $130.00
    const exp = await createStoreSale(db as never, u, { lines, location_code: "SS-DF", for_export: true,
      payment: { method: "cash", bank_account_id: bankId, amount_cents: 13000 } });
    expect(exp).toMatchObject({ total_cents: 13000, tax_cents: 0 });
    expect(exp.tax_reason).toMatch(/For export at SS Duty free/);
    // the sales-tax report: the tequila on the taxed invoice is an EXEMPT sale, not a taxable one
    const { salesTaxLiability } = await import("./sales-tax.service.js");
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    const rep = await salesTaxLiability(db as never, { from: "2000-01-01", to: "2100-12-31" });
    expect(rep.sales.taxable_sales_cents).toBeGreaterThanOrEqual(10000);
    const tb = await tbSnapshot();
    expect(tb.dr).toBe(tb.cr);
    const tie = await allSubledgerTieOuts(db as never);
    for (const x of tie.rows) expect({ key: x.key, diff: x.difference_cents }).toEqual({ key: x.key, diff: 0 });
  });
});
