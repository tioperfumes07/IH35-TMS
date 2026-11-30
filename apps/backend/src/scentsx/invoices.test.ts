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
import { createExpandedInvoice } from "../accounting/invoices.service.js";
import { createInvoiceLineInClientTx } from "../accounting/invoice-line-create.js";
import { postInvoiceGlIfEnabled } from "../accounting/invoice-gl.service.js";
import { recordCustomerPaymentInClientTx } from "../accounting/payment-writer.service.js";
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

  // LEAD 2026-11-30: CC-1's first version inserted perfume.contact_companies.kind (no such column) and called guessed writer
  // functions — it had never run. Rewritten on the ONE invoice + payment engines exactly as scentsx/receive-payment.test.ts drives them.
  const acct = async (num: string) =>
    (await db.query<{ id: string }>(`SELECT id::text FROM catalogs.accounts WHERE operating_company_id = $1::uuid AND account_number = $2 AND deactivated_at IS NULL`, [co, num])).rows[0]!.id;

  it("an invoice paid partially carries customer, lines, payment and a balanced journal; filters and counts tie", async () => {
    // 1. A customer on ScentsX's books, linked to its perfume contact company.
    const pc = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ('ZZINV Test Customer Co', 'test') RETURNING id::text`)).rows[0]!.id;
    const mc = (await db.query<{ id: string }>(`INSERT INTO mdata.customers (customer_name, operating_company_id, is_sample_data) VALUES ('ZZINV Test Customer Co', $1::uuid, false) RETURNING id::text`, [co])).rows[0]!.id;
    await db.query(`INSERT INTO scentsx.customer_links (operating_company_id, contact_company_id, customer_id, created_by) VALUES ($4::uuid, $1::uuid, $2::uuid, $3::uuid)`, [pc, mc, u, co]);

    // 2. A $100.00 invoice (4 × $25.00 on 4000), sent and posted (Dr 1100 / Cr 4000).
    const inv = await createExpandedInvoice(db as never, { operatingCompanyId: co, userId: u, invoiceType: "manual", customerId: mc, billToEntityType: "customer", billToEntityId: mc });
    await createInvoiceLineInClientTx(db, { operatingCompanyId: co, invoiceId: inv.id, line_type: "other", description: "ZZINV Product", quantity: 4, unit_amount_cents: 2500, account_id: await acct("4000") }, u);
    await db.query(`UPDATE accounting.invoices SET status = 'sent', sent_at = now() WHERE id = $1::uuid`, [inv.id]);
    expect(await postInvoiceGlIfEnabled(db, co, inv.id, { userId: u })).toMatchObject({ posted: true });
    const displayId = (await db.query<{ d: string }>(`SELECT display_id AS d FROM accounting.invoices WHERE id = $1::uuid`, [inv.id])).rows[0]!.d;

    // 3. $60.00 received by check against it (Dr 1000 / Cr 1100).
    await recordCustomerPaymentInClientTx(db, {
      row: { operating_company_id: co, customer_id: mc, payment_method: "check", payment_date: new Date().toISOString().slice(0, 10), reference: "ZZINV-CHK-9001", amount_cents: 6000,
        deposited_to_account_id: await acct("1000"), notes: null, created_by_user_id: u, is_sample_data: false },
      applications: [{ invoice_id: inv.id, amount_cents: 6000 }], validate_application: async () => null, skip_context: {},
      audit: { action: "accounting.payment.create", module: "accounting" }, spine: { event_type: "payment.recorded" as never, entity_type: "payment" },
    } as never);

    // 4. The list: open, $60 paid / $40 open, partial, under this customer, with its contact company.
    const list = await listScentsxInvoices(db as never, { status: "open", customer_ids: [mc] } as never);
    const row = list.rows.find((r) => r.id === inv.id)!;
    expect(row).toBeTruthy();
    expect([row.total_cents, row.paid_cents, row.open_cents, row.status, row.perfume_company_id]).toEqual([10000, 6000, 4000, "partial", pc]);

    // 5. The page: customer, one line on 4000, the check, and two journal entries — each balanced.
    const page = await getScentsxInvoice(db as never, inv.id);
    expect(page.lines.map((l) => [l.description, l.amount_cents, l.income_account_number])).toEqual([["ZZINV Product", 10000, "4000"]]);
    expect(page.payments.map((p) => [p.amount_cents, p.reference])).toEqual([[6000, "ZZINV-CHK-9001"]]);
    expect(page.journal.map((j) => j.kind).sort()).toEqual(["invoice", "payment"]);
    for (const j of page.journal) {
      const dr = j.lines.reduce((t, l) => t + l.debit_cents, 0), cr = j.lines.reduce((t, l) => t + l.credit_cents, 0);
      expect(dr).toBe(cr); expect(dr).toBeGreaterThan(0);
    }
    expect(page.journal.find((j) => j.kind === "invoice")!.lines.map((l) => [l.account_number, l.debit_cents, l.credit_cents]).sort())
      .toEqual([["1100", 10000, 0], ["4000", 0, 10000]]);
    expect(page.journal.find((j) => j.kind === "payment")!.lines.map((l) => [l.account_number, l.debit_cents, l.credit_cents]).sort())
      .toEqual([["1000", 6000, 0], ["1100", 0, 6000]]);

    // 6. The customer filter list carries it; status / date / search filters tie.
    expect((await listScentsxInvoiceCustomers(db as never)).some((c) => c.id === mc && c.perfume_company_id === pc)).toBe(true);
    expect((await listScentsxInvoices(db as never, { status: "paid", customer_ids: [mc] } as never)).rows.some((r) => r.id === inv.id)).toBe(false);
    expect((await listScentsxInvoices(db as never, { status: "all", from: "2099-01-01", to: "2099-12-31" } as never)).rows.some((r) => r.id === inv.id)).toBe(false);
    expect((await listScentsxInvoices(db as never, { status: "all", search: displayId } as never)).rows.some((r) => r.id === inv.id)).toBe(true);
  });
});
