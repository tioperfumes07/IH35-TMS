/**
 * L.62.2 CC2 — Shipper export chain proof (real Postgres, rolled back).
 *
 * Owner 2026-11-29 14:59 CT: a retail customer who exports gets the sales tax back at once.
 *   A. PAID store sale ($100.00 + 8.25 % = $108.25 cash) → shipper export: credit memo Dr 2100 / Cr A/R $8.25, refunded in cash
 *      Dr A/R / Cr 1000 $8.25. 2100 back to where it was; cash −$8.25; TB balanced; one export per invoice.
 *   B. OPEN wholesale invoice (3 × $25 + 8.25 % = $81.19) → shipper export: the $6.19 credit is APPLIED to the invoice (it now owes
 *      $75.00); no cash moves.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createLink } from "./links.service.js";
import { loadSanctionsList, screenParty } from "./sanctions.service.js";
import { fixtureFetcher } from "./__fixtures__/ofac-fixture.js";
import { createQuote, addLine } from "../perfume/quotes.service.js";
import { orderFromQuote, shipOrder } from "../perfume/orders.service.js";
import { invoiceSalesOrder } from "./sales-invoice.service.js";
import { postInvoiceGlIfEnabled } from "../accounting/invoice-gl.service.js";
import { postPendingStockMoves } from "./stock-move-poster.service.js";
import { receivePurchase } from "../perfume/purchases.service.js";
import { billPurchaseOrder } from "./purchase-bill.service.js";
import { payBillInClientTx } from "../accounting/bills.service.js";
import { shipperExport } from "./shipper-export.service.js";
import { salesTaxLiability } from "./sales-tax.service.js";
import { salesTaxByStore, shipperExportManifestHtml, shipperExportRegister } from "./sales-tax-reports.service.js";
import { createStoreSale } from "./store-sale.service.js";
import { sendDraftInvoice } from "../accounting/invoice-send.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("ScentsX shipper export chain proof (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let co: string;
  const u = TEST_OWNER_USER_ID;
  const TODAY = "2026-11-29";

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
      `SELECT id::text FROM catalogs.accounts WHERE operating_company_id = $1::uuid AND account_number = $2 AND deactivated_at IS NULL LIMIT 1`,
      [co, num])).rows[0]!.id;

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

  it("shipper export: a paid store sale gets its tax back in cash; an open invoice takes it as a credit; 2100 nets out; TB balanced", async () => {
    /* ── location ─────────────────────────────────────────────────────── */
    await db.query(
      `INSERT INTO perfume.locations (code, name, sort_order, active, kind, own)
       VALUES ('SHP-STORE', 'Shipper Proof Store', 971, true, 'store', true)
       ON CONFLICT (code) DO UPDATE SET active = true`);
    // The store's own sales tax (migration 202617520100): Texas, Laredo combined 8.25 %.
    await db.query(`UPDATE perfume.locations SET state = 'TX', tax_jurisdiction = 'Laredo, TX (test)', sales_tax_rate_pct = 8.25 WHERE code = 'SHP-STORE'`);

    /* ── item ─────────────────────────────────────────────────────────── */
    const itemId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key)
       VALUES ('SHP-EDP', 'Shipper Brand', 'Shipper Export EDP', 'Shipper Export EDP 100ml', 'proof-shp-edp-l62', 'proof-shp-edp-l62')
       RETURNING id::text`)).rows[0]!.id;

    /* ── vendor (for buy chain to put stock in) ───────────────────────── */
    const pVendor = (await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (name, kind) VALUES ('SHP Supplier', 'buy') RETURNING id::text`)).rows[0]!.id;
    const mVendor = (await db.query<{ id: string }>(
      `INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type) VALUES ($1::uuid, 'SHP Supplier', 'Other') RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "vendor", pVendor, mVendor);
    await loadSanctionsList(db, u, fixtureFetcher);
    await screenParty(db, u, { kind: "vendor", id: mVendor });

    /* ── customer ─────────────────────────────────────────────────────── */
    const pCompany = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source) VALUES ('SHP Exporter Co', 'test') RETURNING id::text`)).rows[0]!.id;
    const mCustomer = (await db.query<{ id: string }>(
      `INSERT INTO mdata.customers (customer_name, operating_company_id, is_sample_data)
       VALUES ('SHP Exporter Co', $1::uuid, false) RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "customer", pCompany, mCustomer);
    await screenParty(db, u, { kind: "customer", id: mCustomer });

    /* ── bank ─────────────────────────────────────────────────────────── */
    const bank = (await db.query<{ id: string }>(
      `SELECT b.id::text FROM banking.bank_accounts b
         JOIN catalogs.accounts a ON a.id = b.ledger_account_id
        WHERE b.operating_company_id = $1::uuid AND a.account_number = '1000' AND b.deactivated_at IS NULL LIMIT 1`, [co])).rows[0]!.id;

    /* ── BUY CHAIN (put stock in) ─────────────────────────────────────── */
    const po = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_orders (vendor_id, location_code, terms)
       VALUES ($1::uuid, 'SHP-STORE', 'Net 30') RETURNING id::text`, [pVendor])).rows[0]!;
    const poLine = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_order_lines (po_id, line_no, item_id, description, qty, unit_cost_cents)
       VALUES ($1::uuid, 1, $2::uuid, 'Shipper Export EDP 100ml', 10, 1500) RETURNING id::text`, [po.id, itemId])).rows[0]!.id;
    await receivePurchase(db as never, u, po.id, {});
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    const b1 = await billPurchaseOrder(db as never, u, po.id, {
      vendor_invoice_number: "SHP-INV-001", bill_date: TODAY,
      lines: [{ po_line_id: poLine, qty: 10, unit_price_cents: 1500 }], charges: [],
    });
    await payBillInClientTx(db as never, { operatingCompanyId: co, billId: b1.bill_id, paymentDate: TODAY, amountCents: 15000, paymentMethod: "check", fromBankAccountId: bank, checkNumber: "SHP-5001" }, u);

    /* ── A. PAID STORE SALE → shipper export refunds the tax in cash ─────────────────────────── */
    await db.query(`INSERT INTO perfume.price_levels (name, channel, method, pct, cost_basis, sort_order) SELECT 'Retail', 'retail', 'margin', 28, 'avg', 10
                     WHERE NOT EXISTS (SELECT 1 FROM perfume.price_levels WHERE channel = 'retail' AND active)`);
    const sale = await createStoreSale(db as never, u, {
      lines: [{ item_id: itemId, qty: 1, unit_price_cents: 10000 }], location_code: "SHP-STORE",
      payment: { method: "cash", bank_account_id: bank, amount_cents: 10825 },
    });
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    expect(sale).toMatchObject({ total_cents: 10825, tax_cents: 825 });
    const before = { tax: await net("2100"), cash: await net("1000") };
    const a = await shipperExport(db, u, sale.invoice_id, { bank_account_id: bank, method: "cash", reference: null });
    expect(a).toMatchObject({ tax_refunded_cents: 825, applied_to_invoice: false });
    expect(a.refund_id).toMatch(/^[0-9a-f-]{36}$/); // the refund's real id (it used to come back as the text "undefined")
    expect(await net("2100") - before.tax).toBe(825);   // the $8.25 payable is gone
    expect(await net("1000") - before.cash).toBe(-825); // $8.25 cash back to the customer
    let tb = await tbSnapshot();
    expect(tb.dr).toBe(tb.cr);
    await expect(shipperExport(db, u, sale.invoice_id, { bank_account_id: bank, method: "cash", reference: null }))
      .rejects.toThrow(/already been processed/i);
    // the sales-tax report shows the refund in its month: tax due = tax on invoices − export refunds
    const rep = await salesTaxLiability(db as never, { from: "2000-01-01", to: "2100-12-31" });
    expect(rep.sales.tax_refunded_cents).toBeGreaterThanOrEqual(825);
    expect(rep.sales.net_tax_cents).toBe(rep.sales.tax_on_invoices_cents - rep.sales.tax_refunded_cents);
    const thisMonth = rep.sales.months.find((m) => m.tax_refunded_cents > 0)!;
    expect(thisMonth.net_tax_cents).toBe(thisMonth.tax_cents - thisMonth.tax_refunded_cents);

    /* ── B. OPEN WHOLESALE INVOICE → the tax credit is applied, no cash moves ──────────────── */
    const quote = await createQuote(db as pg.PoolClient, u, {
      company_id: pCompany, customer_name: "SHP Exporter Co", customer_email: null, customer_phone: null,
    });
    await addLine(db as pg.PoolClient, u, quote.id, { item_id: itemId, description: "Shipper Export EDP 100ml", upc: "", qty: 3, unit_price_cents: 2500 });
    const so = await orderFromQuote(db as pg.PoolClient, u, quote.id);
    await shipOrder(db as pg.PoolClient, u, so.id, { location_code: "SHP-STORE" });
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    const inv = await invoiceSalesOrder(db, u, so.id);
    expect(inv.tax_cents).toBe(619); // 8.25 % of $75.00
    const sent = await sendDraftInvoice(db as never, { invoiceId: inv.invoice_id, operatingCompanyId: co, userId: u, mode: "historical_backfill" });
    expect(sent.ok).toBe(true);
    const b4 = { tax: await net("2100"), cash: await net("1000"), ar: await net("1100") };
    const b = await shipperExport(db, u, inv.invoice_id, { bank_account_id: bank, method: "cash", reference: null });
    expect(b).toMatchObject({ tax_refunded_cents: 619, applied_to_invoice: true, refund_id: null });
    expect(await net("2100") - b4.tax).toBe(619);
    expect(await net("1100") - b4.ar).toBe(-619);
    expect(await net("1000") - b4.cash).toBe(0);
    tb = await tbSnapshot();
    expect(tb.dr).toBe(tb.cr);

    /* ── C. REPORTS (owner 22:24 CT): sales tax BY STORE + the shipper-export REGISTER + the customer's manifest ──────────── */
    const all = { from: "2000-01-01", to: "2100-12-31" };
    const byStore = await salesTaxByStore(db as never, all);
    const shp = byStore.stores.find((r) => r.location_code === "SHP-STORE")!;
    // Two invoices from SHP-STORE: the $100.00 store sale ($8.25 tax) and the $75.00 wholesale order ($6.19); both refunded.
    expect(shp).toMatchObject({ store: "SHP-STORE Shipper Proof Store", state: "TX", jurisdiction: "Laredo, TX (test)", rate_pct: 8.25, duty_free: false,
      invoices: 2, taxable_sales_cents: 17500, tax_cents: 1444, export_refunds: 2, tax_refunded_cents: 1444, net_tax_cents: 0 });
    // The by-store table ties to the by-month report to the cent (same invoices, same refunds).
    expect(byStore.total.tax_cents).toBe(rep.sales.tax_on_invoices_cents + 619);
    expect(byStore.total.net_tax_cents).toBe(byStore.stores.reduce((t, r) => t + r.tax_cents - r.tax_refunded_cents, 0));

    const reg = await shipperExportRegister(db as never, all);
    const mine = reg.rows.filter((r) => r.location_code === "SHP-STORE");
    expect(mine).toHaveLength(2);
    const paid = mine.find((r) => r.invoice_id === sale.invoice_id)!;
    expect(paid).toMatchObject({ tax_refunded_cents: 825, given_back: "paid_back", method: "cash", customer_id: expect.any(String), voided: false, proof_kind: null });
    expect(paid.refund_id).toBe(a.refund_id);
    const applied = mine.find((r) => r.invoice_id === inv.invoice_id)!;
    expect(applied).toMatchObject({ tax_refunded_cents: 619, given_back: "applied_to_invoice", refund_id: null, customer: expect.stringMatching(/^shp exporter co$/i) });
    expect(reg.total.tax_refunded_cents).toBe(reg.rows.filter((r) => !r.voided).reduce((t, r) => t + r.tax_refunded_cents, 0));
    expect(reg.total.without_proof).toBeGreaterThanOrEqual(2);

    const man = await shipperExportManifestHtml(db as never, paid.credit_memo_id);
    expect(man.html).toContain("Shipper export — sales tax refund");
    expect(man.html).toContain("Shipper Export EDP 100ml"); // the goods line from the invoice
    expect(man.html).toContain("$8.25");                     // the tax refunded
    expect(man.html).toContain("SHP-STORE Shipper Proof Store");
    expect(man.html).toContain("Not on file");               // no export proof attached in this test
    expect(man.html).not.toContain("Sales tax 8.25");        // the tax line is not listed as exported goods
  });

  it("§3.323(e) border-county wait: same-day crossed_on rejected; prior-day accepted", async () => {
    /* ── location: a test store in a county bordering Mexico (borders_mexico → 24 h wait), Laredo's 8.25 % ── */
    await db.query(
      `INSERT INTO perfume.locations (code, name, sort_order, active, kind, own, state, tax_jurisdiction, sales_tax_rate_pct, borders_mexico)
       VALUES ('SHP-BORDER', 'Border Test Store', 972, true, 'store', true, 'TX', 'Laredo, TX (test)', 8.25, true)
       ON CONFLICT (code) DO UPDATE SET active = true`);

    const item2 = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key)
       VALUES ('SHP-BORD', 'B Brand', 'Border EDP', 'Border EDP 100ml', 'proof-shp-bord', 'proof-shp-bord')
       RETURNING id::text`)).rows[0]!.id;

    /* ── buy chain: stock item2 into 'SHP-BORDER' ── */
    const pVendorB = (await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (name, kind) VALUES ('BORD Supplier', 'buy') RETURNING id::text`)).rows[0]!.id;
    const mVendorB = (await db.query<{ id: string }>(
      `INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type, is_sample_data)
       VALUES ($1::uuid, 'BORD Supplier', 'Other', false) RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "vendor", pVendorB, mVendorB);
    await loadSanctionsList(db, u, fixtureFetcher);
    await screenParty(db, u, { kind: "vendor", id: mVendorB });
    const poBord = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_orders (vendor_id, location_code, terms)
       VALUES ($1::uuid, 'SHP-BORDER', 'Net 30') RETURNING id::text`, [pVendorB])).rows[0]!;
    const poBordLine = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_order_lines (po_id, line_no, item_id, description, qty, unit_cost_cents)
       VALUES ($1::uuid, 1, $2::uuid, 'Border EDP 100ml', 5, 1000) RETURNING id::text`, [poBord.id, item2])).rows[0]!.id;
    await receivePurchase(db as never, u, poBord.id, {});
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    await billPurchaseOrder(db as never, u, poBord.id, {
      vendor_invoice_number: "BORD-INV-001", bill_date: TODAY,
      lines: [{ po_line_id: poBordLine, qty: 5, unit_price_cents: 1000 }], charges: [],
    });

    /* ── sell: quote → SO → ship from 'SHP-BORDER' → invoice ── */
    const pCompanyB = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source) VALUES ('Border Buyer', 'test') RETURNING id::text`)).rows[0]!.id;
    const mCustomerB = (await db.query<{ id: string }>(
      `INSERT INTO mdata.customers (customer_name, operating_company_id, is_sample_data)
       VALUES ('Border Buyer', $1::uuid, false) RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "customer", pCompanyB, mCustomerB);
    await screenParty(db, u, { kind: "customer", id: mCustomerB });

    const quoteB = await createQuote(db as pg.PoolClient, u, {
      company_id: pCompanyB, customer_name: "Border Buyer", customer_email: null, customer_phone: null,
    });
    await addLine(db as pg.PoolClient, u, quoteB.id, {
      item_id: item2, description: "Border EDP 100ml", upc: "", qty: 1, unit_price_cents: 2000,
    });
    const soB = await orderFromQuote(db as pg.PoolClient, u, quoteB.id);
    await shipOrder(db as pg.PoolClient, u, soB.id, { location_code: "SHP-BORDER" });
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    // The engine adds the store's tax itself: 8.25 % of $20.00 = $1.65 (no hand-made tax line).
    const invB = await invoiceSalesOrder(db, u, soB.id);
    expect(invB.tax_cents).toBe(165);
    expect((await sendDraftInvoice(db as never, { invoiceId: invB.invoice_id, operatingCompanyId: co, userId: u, mode: "historical_backfill" })).ok).toBe(true);

    /* ── bank (re-query — `bank` is scoped to the first it) ── */
    const bankB = (await db.query<{ id: string }>(
      `SELECT b.id::text FROM banking.bank_accounts b
         JOIN catalogs.accounts a ON a.id = b.ledger_account_id
        WHERE b.operating_company_id = $1::uuid AND a.account_number = '1000' AND b.deactivated_at IS NULL LIMIT 1`, [co])).rows[0]!.id;

    /* ── wait enforcement (today = the service's own Central date, never a fixed day) ── */
    const today = (await db.query<{ d: string }>(`SELECT (now() AT TIME ZONE 'America/Chicago')::date::text d`)).rows[0]!.d;
    // Same-day crossed_on → border county → REJECTED (< 24h elapsed)
    await expect(
      shipperExport(db, u, invB.invoice_id, { bank_account_id: bankB, method: "cash", reference: null, crossed_on: today })
    ).rejects.toThrow(/§3\.323\(e\)/);

    // Prior-day crossed_on → 1 full day elapsed → border county ALLOWS (≥ 24h)
    const yesterday = new Date(new Date(today + "T12:00:00Z").getTime() - 86_400_000).toISOString().slice(0, 10);
    const resultB = await shipperExport(db, u, invB.invoice_id, {
      bank_account_id: bankB, method: "cash", reference: null, crossed_on: yesterday,
    });
    expect(resultB.tax_refunded_cents).toBe(165);
  });
});
