/**
 * L.60.6 CC2 — ScentsX returns/credit memo chain per-step proof (real Postgres, rolled back).
 *
 * Full chain: buy → sell → RMA → credit memo → customer refund
 *
 * BUY CHAIN:   PO (10 × $15) → receive → bill → bill payment
 * SELL CHAIN:  quote → SO → ship → invoice → customer payment
 * RETURN CHAIN (R):
 *   R1 — createReturn (3 units, restock=true):
 *           credit memo issued → Dr 4800 Sales Returns / Cr 1100 A/R (apply_to_invoice=false, invoice already paid)
 *           stock move kind='return' staged at PRF-STORE
 *       + postPendingStockMoves → Dr 1200 Inventory / Cr 5000 COGS (3 × 1500 = 4500)
 *   R2 — createCustomerRefundInClientTx → Dr 1100 A/R / Cr 1000 Cash
 *
 * Final state: A/R=0, Cash=-15000, Inventory=15000 (all 10 units back), COGS=0, 4800=+7500
 * Every tie-out 0.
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
import { allSubledgerTieOuts } from "./subledger-tieout.service.js";
import { billPurchaseOrder } from "./purchase-bill.service.js";
import { payBillInClientTx } from "../accounting/bills.service.js";
import { createQuote, addLine } from "../perfume/quotes.service.js";
import { orderFromQuote, shipOrder } from "../perfume/orders.service.js";
import { invoiceSalesOrder } from "./sales-invoice.service.js";
import { postInvoiceGlIfEnabled } from "../accounting/invoice-gl.service.js";
import { recordCustomerPaymentInClientTx } from "../accounting/payment-writer.service.js";
import { inventoryTieOut } from "./inventory-tieout.service.js";
import { createReturn } from "./returns.service.js";
import { createCustomerRefundInClientTx } from "../accounting/customer-refunds.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("ScentsX returns + credit memo chain proof (real Postgres, rolled back)", () => {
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

  const stockQty = async (itemId: string, locationCode: string) =>
    Number((await db.query<{ n: string }>(
      `SELECT COALESCE(SUM(qty), 0)::text n FROM perfume.stock_moves WHERE item_id = $1::uuid AND location_code = $2`, [itemId, locationCode])).rows[0]!.n);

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

  it("returns chain: each step proves MECHANICAL qty, ECONOMIC cost, FINANCIAL JE lines", async () => {
    /* ── fixtures ──────────────────────────────────────────────────── */
    await db.query(
      `INSERT INTO perfume.locations (code, name, sort_order, active, kind, own)
       VALUES ('PRF-STORE', 'Proof Store', 970, true, 'store', true)
       ON CONFLICT (code) DO UPDATE SET active = true`);
    // The site's own sales tax (migration 202617520100): Texas, Laredo combined 8.25 % — every sale names its store's rate.
    await db.query(`UPDATE perfume.locations SET state = 'TX', tax_jurisdiction = 'Laredo, TX (test)', sales_tax_rate_pct = 8.25 WHERE code = ANY ($1::text[])`, [['PRF-STORE']]);

    const itemId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key)
       VALUES ('RMA-CHAIN-EDP', 'Proof Brand', 'RMA Chain EDP', 'RMA Chain EDP 100ml', 'proof-rma-edp-l60-6', 'proof-rma-edp-l60')
       RETURNING id::text`)).rows[0]!.id;

    const pVendor = (await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (name, kind) VALUES ('RMA Supplier', 'buy') RETURNING id::text`)).rows[0]!.id;
    const mVendor = (await db.query<{ id: string }>(
      `INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type) VALUES ($1::uuid, 'RMA Supplier', 'Other') RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "vendor", pVendor, mVendor);
    await loadSanctionsList(db, u, fixtureFetcher);
    await screenParty(db, u, { kind: "vendor", id: mVendor });

    const pCompany = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, state, country) VALUES ('RMA Buyer', 'test', 'OK', 'US') RETURNING id::text`)).rows[0]!.id;
    const mCustomer = (await db.query<{ id: string }>(
      `INSERT INTO mdata.customers (customer_name, operating_company_id, is_sample_data)
       VALUES ('RMA Buyer', $1::uuid, false) RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "customer", pCompany, mCustomer);
    await screenParty(db, u, { kind: "customer", id: mCustomer });

    const bank = (await db.query<{ id: string }>(
      `SELECT b.id::text FROM banking.bank_accounts b
         JOIN catalogs.accounts a ON a.id = b.ledger_account_id
        WHERE b.operating_company_id = $1::uuid AND a.account_number = '1000' AND b.deactivated_at IS NULL LIMIT 1`, [co])).rows[0]!.id;

    /* ── BUY CHAIN ──────────────────────────────────────────────────── */
    const po = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_orders (vendor_id, location_code, terms)
       VALUES ($1::uuid, 'PRF-STORE', 'Net 30') RETURNING id::text`, [pVendor])).rows[0]!;
    const poLine = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_order_lines (po_id, line_no, item_id, description, qty, unit_cost_cents)
       VALUES ($1::uuid, 1, $2::uuid, 'RMA Chain EDP 100ml', 10, 1500) RETURNING id::text`, [po.id, itemId])).rows[0]!.id;

    // B1 — RECEIVE
    await receivePurchase(db as never, u, po.id, {});
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    expect(await stockQty(itemId, "PRF-STORE")).toBe(10);
    expect(await net("1200")).toBe(15000);
    expect(await net("2050")).toBe(-15000);
    expect(await pendingMoves(itemId)).toBe(0);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    // B2 — BILL
    const b1 = await billPurchaseOrder(db as never, u, po.id, {
      vendor_invoice_number: "RMA-INV-001", bill_date: TODAY,
      lines: [{ po_line_id: poLine, qty: 10, unit_price_cents: 1500 }], charges: [],
    });
    expect(b1).toMatchObject({ amount_cents: 15000, variance_cents: 0 });
    expect(await net("2050")).toBe(0);
    expect(await net("2000")).toBe(-15000);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    // B3 — BILL PAYMENT (full $150)
    await payBillInClientTx(db as never, { operatingCompanyId: co, billId: b1.bill_id, paymentDate: TODAY, amountCents: 15000, paymentMethod: "check", fromBankAccountId: bank, checkNumber: "RMA-5001" }, u);
    expect(await net("2000")).toBe(0);
    expect(await net("1000")).toBe(-15000);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    /* ── SELL CHAIN ─────────────────────────────────────────────────── */
    // S1 — QUOTE (3 units × $25.00 = $75.00)
    const quote = await createQuote(db as pg.PoolClient, u, {
      company_id: pCompany, customer_name: "RMA Buyer", customer_email: null, customer_phone: null,
    });
    await addLine(db as pg.PoolClient, u, quote.id, {
      item_id: itemId, description: "RMA Chain EDP 100ml", upc: "", qty: 3, unit_price_cents: 2500,
    });

    // S2 — SO from quote
    const so = await orderFromQuote(db as pg.PoolClient, u, quote.id);
    expect(so).toMatchObject({ created: true });

    // S3 — SHIP (3 units from PRF-STORE)
    const shipResult = await shipOrder(db as pg.PoolClient, u, so.id, { location_code: "PRF-STORE" });
    expect(shipResult).toMatchObject({ lines: 1, cost_cents: 4500 });
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    expect(await stockQty(itemId, "PRF-STORE")).toBe(7);
    expect(await net("5000")).toBe(4500);
    expect(await net("1200")).toBe(10500);
    expect(await pendingMoves(itemId)).toBe(0);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    // S4 — INVOICE (untaxed)
    const inv = await invoiceSalesOrder(db, u, so.id);
    expect(inv).toMatchObject({ lines: 1, units: 3 });
    await db.query(`UPDATE accounting.invoices SET status = 'sent', sent_at = now() WHERE id = $1::uuid`, [inv.invoice_id]);
    await postInvoiceGlIfEnabled(db, co, inv.invoice_id, { userId: u });
    expect(await net("1100")).toBe(7500);
    expect(await net("4000")).toBe(-7500);
    expect(await net("2100")).toBe(0);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    // S5 — CUSTOMER PAYMENT (full $75.00)
    await recordCustomerPaymentInClientTx(db, {
      row: {
        operating_company_id: co, customer_id: mCustomer, payment_method: "check",
        payment_date: TODAY, reference: "RMA-CHK-001", amount_cents: 7500,
        deposited_to_account_id: await acct("1000"), notes: null,
        created_by_user_id: u, is_sample_data: false,
      },
      applications: [{ invoice_id: inv.invoice_id, amount_cents: 7500 }],
      validate_application: async () => null,
      skip_context: {},
      audit: { action: "accounting.payment.create", module: "accounting" },
      spine: { event_type: "payment.recorded" as never, entity_type: "payment" },
    } as never);
    // FINANCIAL: A/R (1100) = 0; Cash (1000) = -7500 (net: paid $150 vendor, got $75 customer)
    expect(await net("1100")).toBe(0);
    expect(await net("1000")).toBe(-7500);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    /* ── RETURN CHAIN ───────────────────────────────────────────────── */
    // Get the SO line id needed for the return
    const soLineId = (await db.query<{ id: string }>(
      `SELECT id::text FROM perfume.sales_order_lines WHERE order_id = $1::uuid LIMIT 1`, [so.id])).rows[0]!.id;

    // R1 — SALES RETURN (3 units, restock=true)
    // createReturn: issues credit memo (Dr 4800 / Cr 1100); creates return stock move; apply_to_invoice=false (invoice already paid)
    const ret = await createReturn(db as pg.PoolClient, u, {
      invoice_id: inv.invoice_id,
      return_date: TODAY,
      reason: "customer_changed_mind",
      lines: [{ so_line_id: soLineId, qty: 3, restock: true, location_code: "PRF-STORE" }],
    });
    expect(ret.merchandise_cents).toBe(7500);
    expect(ret.tax_cents).toBe(0);
    expect(ret.credit_memo_ids).toHaveLength(1);
    const cmId = ret.credit_memo_ids[0]!;

    // FINANCIAL after credit memo: 4800 Dr +7500; A/R (1100) Cr -7500 (unapplied customer credit)
    expect(await net("4800")).toBe(7500);
    expect(await net("1100")).toBe(-7500);

    // Post the return stock move: Dr 1200 Inv / Cr 5000 COGS (3 × 1500 = 4500)
    await postPendingStockMoves(db, { userId: u, role: "Owner" });

    // MECHANICAL: PRF-STORE qty back to 10 (10 − 3 shipped + 3 returned)
    expect(await stockQty(itemId, "PRF-STORE")).toBe(10);
    // ECONOMIC: return move unit_cost = 1500 (original FIFO lot cost)
    const returnMoveCost = Number((await db.query<{ n: string }>(
      `SELECT unit_cost_cents::text n FROM perfume.stock_moves
        WHERE item_id = $1::uuid AND kind = 'return' LIMIT 1`, [itemId])).rows[0]!.n);
    expect(returnMoveCost).toBe(1500);
    // FINANCIAL: Inventory (1200) Dr +4500 → 15000; COGS (5000) reversed → 0
    expect(await net("1200")).toBe(15000);
    expect(await net("5000")).toBe(0);
    expect(await pendingMoves(itemId)).toBe(0);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    // R2 — CUSTOMER REFUND (full $75.00 — clears the credit memo)
    // Posts: Dr A/R (1100) +7500 / Cr Cash (1000) -7500
    const refundResult = await createCustomerRefundInClientTx(db as never, {
      operatingCompanyId: co, userId: u,
      input: { credit_memo_id: cmId, bank_account_id: bank, amount_cents: 7500, method: "check" },
    });
    expect((refundResult as { code: number }).code).toBe(201);

    // FINANCIAL after refund: A/R (1100) = 0; Cash (1000) = -15000 (paid $150 vendor, got $75, refunded $75)
    expect(await net("1100")).toBe(0);
    expect(await net("1000")).toBe(-15000);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    /* ── GLOBAL ASSERTIONS ──────────────────────────────────────────── */
    const tbFinal = await tbSnapshot();
    expect(tbFinal.dr).toBe(tbFinal.cr);
    expect(tbFinal.dr).toBeGreaterThan(0);

    // 4800 Sales Returns & Allowances: Dr +7500 (sale fully returned; contra-revenue net P&L = 0)
    expect(await net("4800")).toBe(7500);
    expect(await net("4000")).toBe(-7500);

    // Inventory subledger ties to GL 12xx (all 10 units back at $1500/unit = $15000)
    const tieout = await inventoryTieOut(db);
    expect(tieout.difference_cents).toBe(0);
    expect(tieout.ties).toBe(true);

    // Every JE is scoped to ScentsX
    const foreign = await db.query<{ n: string }>(
      `SELECT count(*)::text n FROM accounting.journal_entries
        WHERE operating_company_id != $1::uuid
          AND id IN (SELECT id FROM accounting.journal_entries WHERE created_at = now() /* this test's own transaction only — parallel tests' committed JEs are not this test's */)`, [co]);
    expect(Number(foreign.rows[0]!.n)).toBe(0);

    // No pending stock moves for this item
    expect(await pendingMoves(itemId)).toBe(0);

    // All subledger tie-outs (A/R, A/P, Inventory, Sales Tax, etc.) are 0
    const tie = await allSubledgerTieOuts(db as never);
    for (const r of tie.rows) expect({ key: r.key, diff: r.difference_cents }).toEqual({ key: r.key, diff: 0 });
  });
});
