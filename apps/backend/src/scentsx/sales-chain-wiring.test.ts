/**
 * L.45.1 CC1 — ScentsX sales chain wiring: quote → SO → invoice → payment + REVERSE.
 *
 * ASSERTS (real Postgres, rolled back):
 *   FORWARD:
 *   • SO.quote_id non-null (SO links back to quote).
 *   • scentsx.document_links row: SO → invoice (both ways).
 *   • Invoice customer_id == the mdata.customers row we created.
 *   • payment_applications row links payment → invoice.
 *   • AR aging total (agingReport.totals.total) == GL AR control (net account 1100) after invoice.
 *   • AR aging total == 0 and net("1100") == 0 after full payment.
 *   • TB: total debits == total credits throughout.
 *   REVERSE:
 *   • Void payment → reversal JE non-null, payment voided_at set, application unapplied.
 *   • Void invoice → reversal JE non-null, invoice voided, net("1100") == 0.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createLink } from "./links.service.js";
import { loadSanctionsList, screenParty } from "./sanctions.service.js";
import { fixtureFetcher } from "./__fixtures__/ofac-fixture.js";
import { postPendingStockMoves } from "./stock-move-poster.service.js";
import { postSourceTransactionInClientTx } from "../accounting/posting-engine.service.js";
import { shipOrder, orderFromQuote } from "../perfume/orders.service.js";
import { createQuote, addLine } from "../perfume/quotes.service.js";
import { stockIn } from "../perfume/inventory.service.js";
import { postInvoiceGlIfEnabled } from "../accounting/invoice-gl.service.js";
import { recordCustomerPaymentInClientTx } from "../accounting/payment-writer.service.js";
import { invoiceSalesOrder } from "./sales-invoice.service.js";
import { agingReport, agingQuery } from "./receivables.service.js";
import { voidDocument } from "../accounting/void-document.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("ScentsX sales chain wiring (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let co: string;
  const u = TEST_OWNER_USER_ID;
  const TODAY = "2026-11-28";

  /* net cents for an account number: debit positive, credit negative */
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
        "GL_POSTING_ENABLED",
        "INVOICE_AR_GL_POSTING_ENABLED",
        "CUSTOMER_PAYMENT_GL_POSTING_ENABLED",
        "SCENTSX_STOCK_MOVE_GL_POSTING_ENABLED",
      ]]);
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("quote→SO→invoice→payment: back-links non-null, JE balanced, AR aging == GL AR control", async () => {
    /* ── fixtures ───────────────────────────────────────────────── */
    await db.query(
      `INSERT INTO perfume.locations (code, name, sort_order, active, kind, own)
       VALUES ('SCW-CHAIN', 'Chain Warehouse', 985, true, 'warehouse', true)
       ON CONFLICT (code) DO UPDATE SET active = true`);
    // The site's own sales tax (migration 202617520100): Texas, Laredo combined 8.25 % — every sale names its store's rate.
    await db.query(`UPDATE perfume.locations SET state = 'TX', tax_jurisdiction = 'Laredo, TX (test)', sales_tax_rate_pct = 8.25 WHERE code = ANY ($1::text[])`, [['SCW-CHAIN']]);

    const itemId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key)
       VALUES ('SC-CHN-EDP', 'Chain Brand', 'Chain EDP', 'Chain EDP 100ml', 'sc-chn-edp-chain-wiring', 'sc-chn-edp-cw')
       RETURNING id::text`)).rows[0]!.id;

    // Seed inventory via stockIn (creates inventory_lot + item_stock + stock_move)
    await stockIn(db as pg.PoolClient, u, {
      kind: "receipt",
      item_id: itemId,
      location_code: "SCW-CHAIN",
      qty: 5,
      unit_cost_cents: 1200,
      source: "receipt",
    });

    // Contact company (perfume customer)
    const pCompany = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role, state, country) VALUES ('CW Buyer', 'test', 'customer', 'OK', 'US') RETURNING id::text`)).rows[0]!.id;

    // ScentsX mdata.customer
    const mCustomer = (await db.query<{ id: string }>(
      `INSERT INTO mdata.customers (customer_name, operating_company_id, is_sample_data)
       VALUES ('CW Buyer', $1::uuid, false) RETURNING id::text`, [co])).rows[0]!.id;

    await loadSanctionsList(db, u, fixtureFetcher);
    await createLink(db, u, "customer", pCompany, mCustomer);
    await screenParty(db, u, { kind: "customer", id: mCustomer });

    /* ── STEP 1: Quote → Sales order ───────────────────────────── */
    const q = await createQuote(db as pg.PoolClient, u, { company_id: pCompany });
    await addLine(db as pg.PoolClient, u, q.id, { item_id: itemId, description: "Chain EDP 100ml", qty: 2, unit_price_cents: 2000 });
    const so = await orderFromQuote(db as pg.PoolClient, u, q.id);

    // SO must link back to quote
    const soRow = (await db.query<{ quote_id: string }>(
      `SELECT quote_id::text FROM perfume.sales_orders WHERE id = $1::uuid`, [so.id])).rows[0]!;
    expect(soRow.quote_id).toBe(q.id);

    /* ── STEP 2: Ship → invoice ─────────────────────────────────── */
    await shipOrder(db as pg.PoolClient, u, so.id, { location_code: "SCW-CHAIN" });
    await postPendingStockMoves(db, { userId: u, role: "Owner" });

    const inv = await invoiceSalesOrder(db, u, so.id);
    expect(inv.lines).toBe(1);
    expect(inv.units).toBe(2);

    // document_links: SO → invoice
    const dl = (await db.query<{ sales_order_id: string; invoice_id: string }>(
      `SELECT sales_order_id::text, invoice_id::text FROM scentsx.document_links WHERE sales_order_id = $1::uuid`, [so.id])).rows[0];
    expect(dl).toBeTruthy();
    expect(dl!.sales_order_id).toBe(so.id);
    expect(dl!.invoice_id).toBe(inv.invoice_id);

    // Invoice customer == mCustomer
    const invRow = (await db.query<{ customer_id: string }>(
      `SELECT customer_id::text FROM accounting.invoices WHERE id = $1::uuid`, [inv.invoice_id])).rows[0]!;
    expect(invRow.customer_id).toBe(mCustomer);

    // Post invoice to GL
    await db.query(`UPDATE accounting.invoices SET status = 'sent', sent_at = now() WHERE id = $1::uuid`, [inv.invoice_id]);
    await postInvoiceGlIfEnabled(db, co, inv.invoice_id, { userId: u });

    // AR aging total == GL AR control (1100)
    const aging1 = await agingReport(db, agingQuery.parse({}));
    const ar1 = aging1.customers.find((c) => c.customer_id === mCustomer);
    expect(ar1).toBeTruthy();
    expect(ar1!.total).toBe(await net("1100")); // AR aging ties to GL

    /* ── STEP 3: Payment → assert AR clears ─────────────────────── */
    const paymentResult = await recordCustomerPaymentInClientTx(db, {
      row: {
        operating_company_id: co, customer_id: mCustomer, payment_method: "check",
        payment_date: TODAY, reference: "CW-CHK-001", amount_cents: 4000,
        deposited_to_account_id: await acct("1000"), notes: null,
        created_by_user_id: u, is_sample_data: false,
      },
      applications: [{ invoice_id: inv.invoice_id, amount_cents: 4000 }],
      validate_application: async () => null,
      skip_context: {},
      audit: { action: "accounting.payment.create", module: "accounting" },
      spine: { event_type: "payment.recorded" as never, entity_type: "payment" },
    } as never);
    const paymentId = (paymentResult as { payment?: { id: string } }).payment?.id ??
      (await db.query<{ id: string }>(`SELECT id::text FROM accounting.payments WHERE operating_company_id = $1::uuid AND reference = 'CW-CHK-001'`, [co])).rows[0]!.id;
    expect(paymentId).toBeTruthy();

    await postSourceTransactionInClientTx(db as never,
      { operating_company_id: co, source_transaction_type: "customer_payment", source_transaction_id: paymentId },
      { userId: u });

    // payment_applications back-link
    const app = (await db.query<{ invoice_id: string }>(
      `SELECT invoice_id::text FROM accounting.payment_applications WHERE payment_id = $1::uuid LIMIT 1`, [paymentId])).rows[0]!;
    expect(app.invoice_id).toBe(inv.invoice_id);

    // AR aging reduces (2 × $20 = $40.00 invoice; payment = $40.00 → AR = 0)
    const aging2 = await agingReport(db, agingQuery.parse({}));
    const ar2 = aging2.customers.find((c) => c.customer_id === mCustomer);
    expect(ar2?.total ?? 0).toBe(await net("1100"));
    expect(ar2?.total ?? 0).toBe(0); // fully paid

    // TB balanced at all points
    const tb = await tbSnapshot();
    expect(tb.dr).toBe(tb.cr);

    /* ── REVERSE STEP 4: Void payment ──────────────────────────── */
    const payVoid = await voidDocument(db as never, {
      operatingCompanyId: co,
      type: "customer_payment",
      id: paymentId,
      reason: "chain-wiring-test void payment",
      actor: { userId: u, role: "Owner" },
      currentBusinessDate: TODAY,
    });
    expect(payVoid.reversalJournalEntryId).toBeTruthy(); // reversal JE posted

    // payment marked voided
    const pvRow = (await db.query<{ voided_at: string | null }>(
      `SELECT voided_at::text FROM accounting.payments WHERE id = $1::uuid`, [paymentId])).rows[0]!;
    expect(pvRow.voided_at).toBeTruthy();

    // payment application unapplied
    const appAfter = (await db.query<{ unapplied_at: string | null }>(
      `SELECT unapplied_at::text FROM accounting.payment_applications WHERE payment_id = $1::uuid LIMIT 1`, [paymentId])).rows[0]!;
    expect(appAfter.unapplied_at).toBeTruthy();

    /* ── REVERSE STEP 5: Void invoice ───────────────────────────── */
    const invVoid = await voidDocument(db as never, {
      operatingCompanyId: co,
      type: "invoice",
      id: inv.invoice_id,
      reason: "chain-wiring-test void invoice",
      actor: { userId: u, role: "Owner" },
      currentBusinessDate: TODAY,
    });
    expect(invVoid.reversalJournalEntryId).toBeTruthy(); // reversal JE posted

    // invoice marked void
    const ivRow = (await db.query<{ voided_at: string | null }>(
      `SELECT voided_at::text FROM accounting.invoices WHERE id = $1::uuid`, [inv.invoice_id])).rows[0]!;
    expect(ivRow.voided_at).toBeTruthy();

    // AR account net = 0 (invoice JE reversed)
    expect(await net("1100")).toBe(0);

    // TB still balanced after reversals
    const tbFinal = await tbSnapshot();
    expect(tbFinal.dr).toBe(tbFinal.cr);
  });
});
