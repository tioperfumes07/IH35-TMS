/**
 * L.62.0 — receive from the vendor invoice (no PO): stock in at invoice cost, bill = the vendor invoice, duplicate refused.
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
import { receiveVendorInvoice } from "./receive-vendor-invoice.service.js";
import { allSubledgerTieOuts } from "./subledger-tieout.service.js";
import { billPurchaseOrder } from "./purchase-bill.service.js";
import { payBillInClientTx } from "../accounting/bills.service.js";
import { createQuote, addLine } from "../perfume/quotes.service.js";
import { orderFromQuote, shipOrder } from "../perfume/orders.service.js";
import { invoiceSalesOrder } from "./sales-invoice.service.js";
import { postInvoiceGlIfEnabled } from "../accounting/invoice-gl.service.js";
import { recordCustomerPaymentInClientTx } from "../accounting/payment-writer.service.js";
import { inventoryTieOut } from "./inventory-tieout.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("ScentsX receive from vendor invoice, no PO (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let co: string;
  const u = TEST_OWNER_USER_ID;
  const TODAY = "2026-11-29";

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

  it("receives + bills a vendor invoice in one save; refuses the same invoice twice", async () => {
    await db.query(`INSERT INTO perfume.locations (code, name, sort_order, active, kind, own) VALUES ('RVI-STORE', 'RVI Store', 971, true, 'store', true) ON CONFLICT (code) DO UPDATE SET active = true`);
    const itemId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key)
       VALUES ('RVI-EDP', 'RVI Brand', 'RVI EDP', 'RVI EDP 100ml', 'rvi-edp-l62-0', 'rvi-edp-l62') RETURNING id::text`)).rows[0]!.id;
    const pVendor = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ('RVI Supplier', 'buy') RETURNING id::text`)).rows[0]!.id;
    const mVendor = (await db.query<{ id: string }>(
      `INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type) VALUES ($1::uuid, 'RVI Supplier', 'Other') RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "vendor", pVendor, mVendor);
    await loadSanctionsList(db, u, fixtureFetcher);
    await screenParty(db, u, { kind: "vendor", id: mVendor });

    // Vendor invoice INV-7781: 12 × $18.40 = $220.80, freight $12.00 (landed)
    const r = await receiveVendorInvoice(db as never, u, {
      vendor_id: pVendor, vendor_invoice_number: "INV-7781", invoice_date: TODAY, location_code: "RVI-STORE",
      lines: [{ item_id: itemId, qty: 12, unit_cost_cents: 1840 }],
      charges: [{ description: "Freight", amount_cents: 1200, landed: "freight_in" }],
    });
    expect(r).toMatchObject({ units: 12, lines: 1 });
    expect(r.bill).toMatchObject({ amount_cents: 22080 + 1200 });
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    // MECHANICAL: 12 units at the store, at the invoice cost
    expect(await stockQty(itemId, "RVI-STORE")).toBe(12);
    // FINANCIAL: A/P (2000) Cr 232.80 = the vendor invoice; GRNI cleared; TB balanced
    expect(await net("2000")).toBe(-23280);
    expect(await net("2050")).toBe(0);
    const tb = await tbSnapshot();
    expect(tb.dr).toBe(tb.cr);
    // the purchase record says where it came from
    const po = (await db.query<{ notes: string; status: string }>(`SELECT notes, status FROM perfume.purchase_orders WHERE id = $1::uuid`, [r.purchase_order_id])).rows[0]!;
    expect(po.notes).toMatch(/^Received from vendor invoice INV-7781/);
    // the same invoice from the same vendor is refused
    await expect(receiveVendorInvoice(db as never, u, {
      vendor_id: pVendor, vendor_invoice_number: "INV-7781", invoice_date: TODAY, location_code: "RVI-STORE",
      lines: [{ item_id: itemId, qty: 1, unit_cost_cents: 1840 }], charges: [],
    })).rejects.toThrow(/already received/);
  });
});
