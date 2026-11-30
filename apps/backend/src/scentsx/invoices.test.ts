/**
 * ScentsX Invoices read model (L.70.1b) — real Postgres, rolled back. An invoice created from a contact company
 * and paid partially must come back with every link: customer, lines + income account, the payment (bank, method)
 * and the transaction journal (invoice: Dr A/R / Cr revenue; payment: Dr bank / Cr A/R) — each entry balanced.
 * Filters (status, customer_ids, date range, search) and customer-list must tie.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createLink } from "./links.service.js";
import { createExpandedInvoice } from "../accounting/invoices.service.js";
import { createInvoiceLineInClientTx } from "../accounting/invoice-line-create.js";
import { postInvoiceGlIfEnabled } from "../accounting/invoice-gl.service.js";
import { insertPaymentRowInClientTx, insertPaymentApplicationRowInClientTx, postCustomerPaymentOrRecordSkipInClientTx } from "../accounting/payment-writer.service.js";
import { getScentsxInvoice, listScentsxInvoiceCustomers, listScentsxInvoices } from "./invoices.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("ScentsX invoices read model (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let co: string;
  const u = TEST_OWNER_USER_ID;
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
       SELECT f.flag_key, $1::uuid, true, $2::uuid FROM lib.feature_flags f WHERE f.flag_key = ANY ($3::text[])
       ON CONFLICT (flag_key, operating_company_id) WHERE user_uuid IS NULL AND operating_company_id IS NOT NULL DO UPDATE SET enabled = true`,
      [co, u, ["GL_POSTING_ENABLED", "INVOICE_AR_GL_POSTING_ENABLED", "CUSTOMER_PAYMENT_GL_POSTING_ENABLED"]]);
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("an invoice paid partially carries customer, lines, payment and a balanced journal; filters and counts tie", async () => {
    // 1. Create a contact company + link to a new mdata.customers row.
    const pc = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, kind) VALUES ('INV Test Customer Co', 'customer') RETURNING id::text`)).rows[0]!.id;
    const mc = (await db.query<{ id: string }>(`INSERT INTO mdata.customers (operating_company_id, customer_name, customer_type, is_sample_data)
      VALUES ($1::uuid, 'INV Test Customer Co', 'direct', false) RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db as never, u, "customer", pc, mc);

    // 2. Find the revenue account (4000) for ScentsX.
    const revAcct = (await db.query<{ id: string }>(`SELECT id::text FROM catalogs.accounts WHERE operating_company_id = $1::uuid AND account_number = '4000' AND deactivated_at IS NULL LIMIT 1`, [co])).rows[0]?.id;
    if (!revAcct) throw new Error("ScentsX revenue account 4000 not found — seed missing");

    // 3. Create a draft invoice and add a line.
    const today = (await db.query<{ d: string }>(`SELECT (now() AT TIME ZONE 'America/Chicago')::date::text d`)).rows[0]!.d;
    const inv = await createExpandedInvoice(db as never, {
      operatingCompanyId: co, userId: u, invoiceType: "manual", customerId: mc,
      billToEntityType: "customer", billToEntityId: mc, issueDate: today,
    });
    const lineResult = await createInvoiceLineInClientTx(db as never, {
      operatingCompanyId: co, invoiceId: inv.id, line_type: "other",
      description: "INV Test Product", quantity: 4, unit_amount_cents: 2500, account_id: revAcct,
    }, u);
    expect((lineResult as { ok: boolean }).ok).toBe(true);

    // 4. Finalize the invoice so the read model includes it (draft is excluded from list).
    await db.query(`UPDATE accounting.invoices SET status = 'final' WHERE id = $1::uuid`, [inv.id]);

    // 5. Post the invoice to GL (Dr A/R, Cr Revenue).
    const glOut = await postInvoiceGlIfEnabled(db as never, co, inv.id, { userId: u });
    expect(["posted", "already_posted"]).toContain((glOut as { posted?: boolean; reason?: string }).posted !== false ? "posted" : glOut.reason);

    // 6. Receive a partial payment ($60 of $100).
    const bank = (await db.query<{ id: string }>(`SELECT b.ledger_account_id::text AS id FROM banking.bank_accounts b
      JOIN catalogs.accounts a ON a.id = b.ledger_account_id
      WHERE b.operating_company_id = $1::uuid AND a.account_number = '1000' AND b.deactivated_at IS NULL LIMIT 1`, [co])).rows[0]?.id;
    if (!bank) throw new Error("Bank account 1000 not found for ScentsX");
    const pay = await insertPaymentRowInClientTx(db as never, {
      operating_company_id: co, customer_id: mc, display_id: "INV-TEST-PMT-01", payment_method: "check",
      payment_date: today, reference: "CHK-9001", amount_cents: 6000,
      deposited_to_account_id: bank, notes: null, created_by_user_id: u, is_sample_data: false,
    });
    expect(pay?.id).toBeTruthy();
    await insertPaymentApplicationRowInClientTx(db as never, {
      operating_company_id: co, payment_id: pay!.id, target_kind: "invoice",
      target_id: inv.id, amount_cents: 6000, user_id: u,
    });
    await postCustomerPaymentOrRecordSkipInClientTx(db as never, {
      operating_company_id: co, payment_id: pay!.id, user_id: u, skip_context: {},
    });

    // 7. Verify: list picks it up with correct status.
    const list = await listScentsxInvoices(db as never, { status: "open", customer_ids: [mc] });
    const row = list.rows.find((r) => r.id === inv.id);
    expect(row).toBeTruthy();
    expect(row!.paid_cents).toBe(6000);
    expect(row!.open_cents).toBe(4000);
    expect(["open", "partial"]).toContain(row!.status);

    // 8. Full invoice page: customer, lines, payment, journal balanced.
    const page = await getScentsxInvoice(db as never, inv.id);
    expect(page.invoice.customer).toBeTruthy();
    expect(page.lines).toHaveLength(1);
    expect(page.lines[0]!.description).toBe("INV Test Product");
    expect(page.payments).toHaveLength(1);
    expect(page.payments[0]!.amount_cents).toBe(6000);
    // Journal: invoice JE (Dr A/R / Cr Revenue) — each entry balanced.
    const invJe = page.journal.find((j) => j.kind === "invoice");
    expect(invJe).toBeTruthy();
    const invDebits = invJe!.lines.reduce((t, l) => t + (l.debit_cents ?? 0), 0);
    const invCredits = invJe!.lines.reduce((t, l) => t + (l.credit_cents ?? 0), 0);
    expect(invDebits).toBe(invCredits);
    expect(invDebits).toBeGreaterThan(0);
    // Payment JE balanced too.
    const payJe = page.journal.find((j) => j.kind === "payment");
    expect(payJe).toBeTruthy();
    const payDebits = payJe!.lines.reduce((t, l) => t + (l.debit_cents ?? 0), 0);
    const payCredits = payJe!.lines.reduce((t, l) => t + (l.credit_cents ?? 0), 0);
    expect(payDebits).toBe(payCredits);

    // 9. Customer-list includes the new customer.
    const custList = await listScentsxInvoiceCustomers(db as never);
    expect(custList.customers.some((c) => c.id === mc)).toBe(true);

    // 10. Filters: status=paid finds 0, date range outside today finds 0, search by display_id finds it.
    const paid = await listScentsxInvoices(db as never, { status: "paid", customer_ids: [mc] });
    expect(paid.rows.some((r) => r.id === inv.id)).toBe(false);
    const future = await listScentsxInvoices(db as never, { from: "2099-01-01", to: "2099-12-31" });
    expect(future.rows.some((r) => r.id === inv.id)).toBe(false);
    const byId = await listScentsxInvoices(db as never, { search: inv.display_id ?? "" });
    expect(byId.rows.some((r) => r.id === inv.id)).toBe(true);
  });
});
