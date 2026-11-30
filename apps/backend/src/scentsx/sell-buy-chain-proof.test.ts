/**
 * L.60.2 CC2 — ScentsX sell + buy chain per-step proof (real Postgres, rolled back).
 *
 * BUY CHAIN:  PO (10 × $15) → receive (Dr 1200 Inv / Cr 2050 GRNI)
 *             → bill (Dr 2050 GRNI / Cr 2000 A/P)
 *             → bill payment (Dr 2000 A/P / Cr 1000 Cash)
 *
 * SELL CHAIN: quote → SO → ship (Dr 5000 COGS / Cr 1200 Inv)
 *             → invoice + tax (Dr 1100 A/R / Cr 4000 Rev / Cr 2100 Sales Tax)
 *             → payment / deposit (Dr 1000 Cash / Cr 1100 A/R)
 *
 * Each step proves:
 *   MECHANICAL — stock move qty correct, lot's unit_cost_cents carries through
 *   ECONOMIC   — cost at FIFO lot cost (1200¢/unit)
 *   FINANCIAL  — specific GL account numbers net to expected cents
 *
 * FINDING rule: any step that produces a stock move without a posted JE,
 * or posts a JE without the corresponding stock move, is a FINDING.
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

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("ScentsX sell + buy chain proof (real Postgres, rolled back)", () => {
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

  it("sell + buy chain: each step proves MECHANICAL qty, ECONOMIC cost, FINANCIAL JE lines", async () => {
    /* ── fixtures ──────────────────────────────────────────────────── */
    await db.query(
      `INSERT INTO perfume.locations (code, name, sort_order, active, kind, own)
       VALUES ('PRF-STORE', 'Proof Store', 970, true, 'store', true)
       ON CONFLICT (code) DO UPDATE SET active = true`);
    // The store's own sales tax (migration 202617520100): Texas, Laredo combined 8.25 %.
    await db.query(`UPDATE perfume.locations SET state = 'TX', tax_jurisdiction = 'Laredo, TX (test)', sales_tax_rate_pct = 8.25 WHERE code = 'PRF-STORE'`);

    const itemId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key)
       VALUES ('PROOF-CHAIN-EDP', 'Proof Brand', 'Proof Chain EDP', 'Proof Chain EDP 100ml', 'proof-chain-edp-l60-2', 'proof-chain-edp-l60')
       RETURNING id::text`)).rows[0]!.id;

    const pVendor = (await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (name, kind) VALUES ('Proof Supplier', 'buy') RETURNING id::text`)).rows[0]!.id;
    const mVendor = (await db.query<{ id: string }>(
      `INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type) VALUES ($1::uuid, 'Proof Supplier', 'Other') RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "vendor", pVendor, mVendor);
    await loadSanctionsList(db, u, fixtureFetcher);
    await screenParty(db, u, { kind: "vendor", id: mVendor });

    const pCompany = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, state, country) VALUES ('Proof Buyer', 'test', 'TX', 'US') RETURNING id::text`)).rows[0]!.id;
    const mCustomer = (await db.query<{ id: string }>(
      `INSERT INTO mdata.customers (customer_name, operating_company_id, is_sample_data)
       VALUES ('Proof Buyer', $1::uuid, false) RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "customer", pCompany, mCustomer);
    await screenParty(db, u, { kind: "customer", id: mCustomer });

    const bank = (await db.query<{ id: string }>(
      `SELECT b.id::text FROM banking.bank_accounts b
         JOIN catalogs.accounts a ON a.id = b.ledger_account_id
        WHERE b.operating_company_id = $1::uuid AND a.account_number = '1000' AND b.deactivated_at IS NULL LIMIT 1`, [co])).rows[0]!.id;

    /* ── BUY CHAIN ──────────────────────────────────────────────────── */
    // 10 units × $15.00 = $150.00 direct to PRF-STORE (sell chain ships from here)
    const po = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_orders (vendor_id, location_code, terms)
       VALUES ($1::uuid, 'PRF-STORE', 'Net 30') RETURNING id::text`, [pVendor])).rows[0]!;
    const poLine = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_order_lines (po_id, line_no, item_id, description, qty, unit_cost_cents)
       VALUES ($1::uuid, 1, $2::uuid, 'Proof Chain EDP 100ml', 10, 1500) RETURNING id::text`, [po.id, itemId])).rows[0]!.id;

    // B1 — RECEIVE
    await receivePurchase(db as never, u, po.id, {});
    await postPendingStockMoves(db, { userId: u, role: "Owner" });

    // MECHANICAL: 10 units at PRF-STORE
    expect(await stockQty(itemId, "PRF-STORE")).toBe(10);
    // ECONOMIC: lot unit_cost_cents = 1500 ($ 15.00)
    const lotCost = Number((await db.query<{ n: string }>(
      `SELECT unit_cost_cents::text n FROM perfume.stock_moves
        WHERE item_id = $1::uuid AND location_code = 'PRF-STORE' AND qty > 0
        ORDER BY moved_at LIMIT 1`, [itemId])).rows[0]!.n);
    expect(lotCost).toBe(1500);
    // FINANCIAL: inventory (1200) Dr +15000, GRNI (2050) Cr -15000
    expect(await net("1200")).toBe(15000);
    expect(await net("2050")).toBe(-15000);
    // No pending moves after postPendingStockMoves
    expect(await pendingMoves(itemId)).toBe(0);
    // TB balanced
    const tbAfterReceive = await tbSnapshot();
    expect(tbAfterReceive.dr).toBe(tbAfterReceive.cr);

    // B2 — BILL
    const b1 = await billPurchaseOrder(db as never, u, po.id, {
      vendor_invoice_number: "PROOF-INV-001", bill_date: TODAY,
      lines: [{ po_line_id: poLine, qty: 10, unit_price_cents: 1500 }], charges: [],
    });
    expect(b1).toMatchObject({ amount_cents: 15000, variance_cents: 0 });
    // FINANCIAL: GRNI (2050) Dr cleared → 0; A/P (2000) Cr -15000
    expect(await net("2050")).toBe(0);
    expect(await net("2000")).toBe(-15000);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    // B3 — BILL PAYMENT (full $150)
    await payBillInClientTx(db as never, { operatingCompanyId: co, billId: b1.bill_id, paymentDate: TODAY, amountCents: 15000, paymentMethod: "check", fromBankAccountId: bank, checkNumber: "PROOF-5001" }, u);
    // FINANCIAL: A/P (2000) cleared to 0; Cash (1000) Cr -15000
    expect(await net("2000")).toBe(0);
    expect(await net("1000")).toBe(-15000);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    /* ── SELL CHAIN ─────────────────────────────────────────────────── */
    // S1 — QUOTE (3 units × $25.00 = $75.00)
    const quote = await createQuote(db as pg.PoolClient, u, {
      company_id: pCompany, customer_name: "Proof Buyer", customer_email: null, customer_phone: null,
    });
    await addLine(db as pg.PoolClient, u, quote.id, {
      item_id: itemId, description: "Proof Chain EDP 100ml", upc: "", qty: 3, unit_price_cents: 2500,
    });

    // S2 — SO from quote
    const so = await orderFromQuote(db as pg.PoolClient, u, quote.id);
    expect(so).toMatchObject({ created: true });
    // No GL impact at quote/SO creation
    expect(await net("1100")).toBe(0);
    expect(await net("5000")).toBe(0);

    // S3 — SHIP (3 units from PRF-STORE; stock-move poster fires)
    const shipResult = await shipOrder(db as pg.PoolClient, u, so.id, { location_code: "PRF-STORE" });
    expect(shipResult).toMatchObject({ lines: 1, cost_cents: 4500 }); // ECONOMIC: 3 units × lot cost $15.00
    await postPendingStockMoves(db, { userId: u, role: "Owner" });

    // MECHANICAL: PRF-STORE qty drops to 7 (10 - 3 shipped)
    expect(await stockQty(itemId, "PRF-STORE")).toBe(7);
    // ECONOMIC: ship move cost = 3 × 1500 = 4500 (cost_cents at lot's FIFO cost)
    const shipCost = Number((await db.query<{ n: string }>(
      `SELECT ABS(SUM(qty * unit_cost_cents))::text n
         FROM perfume.stock_moves
        WHERE item_id = $1::uuid AND location_code = 'PRF-STORE' AND qty < 0`, [itemId])).rows[0]!.n);
    expect(shipCost).toBe(4500);
    // FINANCIAL: COGS (5000) Dr +4500; Inventory (1200) Cr -4500 → net 1200 = 15000 - 4500 = 10500
    expect(await net("5000")).toBe(4500);
    expect(await net("1200")).toBe(10500);
    expect(await pendingMoves(itemId)).toBe(0);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    // S4 — INVOICE from SO. Texas buyer, no resale certificate / sales tax ID → Texas sales tax is added automatically
    // (owner 2026-11-29 14:59 CT): 8.25% of $75.00 = $6.1875 → $6.19.
    const inv = await invoiceSalesOrder(db, u, so.id);
    expect(inv).toMatchObject({ lines: 1, units: 3, tax_cents: 619 });
    await db.query(`UPDATE accounting.invoices SET status = 'sent', sent_at = now() WHERE id = $1::uuid`, [inv.invoice_id]);
    await postInvoiceGlIfEnabled(db, co, inv.invoice_id, { userId: u });
    // FINANCIAL: A/R (1100) Dr 8119; Revenue (4000) Cr 7500; Sales tax payable (2100) Cr 619
    expect(await net("1100")).toBe(8119);
    expect(await net("4000")).toBe(-7500);
    expect(await net("2100")).toBe(-619);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    // S5 — CUSTOMER PAYMENT / DEPOSIT (full $81.19 to Operating Checking 1000)
    const payment = await recordCustomerPaymentInClientTx(db, {
      row: {
        operating_company_id: co, customer_id: mCustomer, payment_method: "check",
        payment_date: TODAY, reference: "PROOF-CHK-001", amount_cents: 8119,
        deposited_to_account_id: await acct("1000"), notes: null,
        created_by_user_id: u, is_sample_data: false,
      },
      applications: [{ invoice_id: inv.invoice_id, amount_cents: 8119 }],
      validate_application: async () => null,
      skip_context: {},
      audit: { action: "accounting.payment.create", module: "accounting" },
      spine: { event_type: "payment.recorded" as never, entity_type: "payment" },
    } as never);
    expect(payment).toBeTruthy();
    // FINANCIAL: A/R (1100) = 0 (cleared); Cash (1000): -15000 (paid vendor) + 8119 (received) = -6881
    expect(await net("1100")).toBe(0);
    expect(await net("1000")).toBe(-6881);
    expect((await tbSnapshot()).dr).toBe((await tbSnapshot()).cr);

    /* ── GLOBAL ASSERTIONS ──────────────────────────────────────────── */
    // TB balanced end-to-end
    const tbFinal = await tbSnapshot();
    expect(tbFinal.dr).toBe(tbFinal.cr);
    expect(tbFinal.dr).toBeGreaterThan(0);

    // Inventory sub-ledger ties to GL 12xx
    const tieout = await inventoryTieOut(db);
    expect(tieout.difference_cents).toBe(0);
    expect(tieout.ties).toBe(true);

    // Every JE is scoped to ScentsX
    const foreign = await db.query<{ n: string }>(
      `SELECT count(*)::text n FROM accounting.journal_entries
        WHERE operating_company_id != $1::uuid
          AND id IN (SELECT id FROM accounting.journal_entries WHERE created_at = now() /* this test's own transaction only — parallel tests' committed JEs are not this test's */)`, [co]);
    expect(Number(foreign.rows[0]!.n)).toBe(0);

    // No pending stock moves for this item (every move has a posted JE)
    expect(await pendingMoves(itemId)).toBe(0);

    // Every Books tie-out row (A/R, A/P, Inventory, Sales tax, Deposits, Loans) ties after the whole chain
    const tie = await allSubledgerTieOuts(db as never);
    for (const r of tie.rows) expect({ key: r.key, diff: r.difference_cents }).toEqual({ key: r.key, diff: 0 });
  });
});
