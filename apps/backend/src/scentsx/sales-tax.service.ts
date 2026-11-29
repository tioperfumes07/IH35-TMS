/**
 * ScentsX sales tax — ROUND L.31 M11 (owner 2026-11-27 22:54 CT "… liability … fully total and complete"). The QuickBooks "Sales tax
 * liability" view for a period, READ ONLY:
 *   · the liability itself is the books: ScentsX's sales_tax_payable account (2100 Sales Tax Payable - Texas) from the General
 *     Ledger read model — balance at the start, tax collected (credits), tax paid (debits), balance owed at the end;
 *   · the sales behind it, month by month, from ScentsX's invoices (not voided): taxable sales (an invoice that carries tax), exempt
 *     sales (no tax — a resale certificate on file or goods exported; sales-invoice.service.ts never guesses tax), and the tax on them.
 * "Pay sales tax" is a bill to the tax agency's vendor coded to 2100, paid through the ONE bill + bill-payment engines (Dr 2100 / Cr A/P,
 * then Dr A/P / Cr bank), and the period's return (accounting/sales-tax) is marked paid with that bill — nothing posts here.
 */
import type pg from "pg";
import { z } from "zod";
import { scopeToScentsx } from "./links.service.js";
import { generalLedger } from "./general-ledger.service.js";
import { createInvoiceLineInClientTx } from "../accounting/invoice-line-create.js";
import { hasResaleCertificate } from "./sanctions.service.js";

type Q = Pick<pg.PoolClient, "query">;
export const salesTaxQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).refine((q) => q.from <= q.to, { message: "from must be on or before to" });

export class ScentsxSalesTaxNotMapped extends Error {}
export class ScentsxTaxRefused extends Error {}

/** 8.25% = the Texas combined cap (6.25% state + up to 2% local). The rate is fixed here, not read from a tax-code catalog: ScentsX has no catalogs.tax_codes rows on prod (measured 2026-11-29). */
export const TX_RATE_BPS = 825; // basis points (÷10000 = 8.25%)

/**
 * "Add Texas sales tax" action — only valid on a ScentsX invoice that has no resale cert on file and
 * no existing tax line. Adds a 'tax' line at 8.25% of the invoice subtotal, which causes
 * recomputeInvoiceTotals to set tax_cents; the posting engine then posts tax_cents to 2100 (sales_tax_payable).
 */
export async function addTexasSalesTax(c: Q, uid: string, invoiceId: string) {
  const co = await scopeToScentsx(c);
  const inv = await c.query<{ id: string; status: string; subtotal_cents: string; customer_id: string }>(
    `SELECT id::text, status, subtotal_cents::text, customer_id::text FROM accounting.invoices
      WHERE operating_company_id = $1::uuid AND id = $2::uuid`,
    [co, invoiceId]
  );
  const row = inv.rows[0];
  if (!row) throw new ScentsxTaxRefused("Invoice not found in ScentsX");
  if (!["draft", "sent"].includes(row.status))
    throw new ScentsxTaxRefused(`Invoice is ${row.status} — sales tax can only be added to draft or sent invoices`);
  // Once the invoice has posted to the GL the poster is idempotent per invoice and will not re-post, so a tax line added now
  // would change the header (tax_cents) without a 2100 posting — the books and the sub-ledger would split. Refused.
  const posted = await c.query(
    `SELECT 1 FROM accounting.journal_entry_postings p JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
      WHERE p.operating_company_id = $1::uuid AND p.source_transaction_type = 'invoice' AND p.source_transaction_id = $2
        AND j.status = 'posted' AND j.voided_at IS NULL LIMIT 1`,
    [co, invoiceId]
  );
  if ((posted.rowCount ?? 0) > 0)
    throw new ScentsxTaxRefused("Invoice is already posted to the books — void it and re-issue with tax");
  const existing = await c.query(
    `SELECT 1 FROM accounting.invoice_lines WHERE invoice_id = $1::uuid AND line_type = 'tax' AND soft_deleted_at IS NULL LIMIT 1`,
    [invoiceId]
  );
  if ((existing.rowCount ?? 0) > 0)
    throw new ScentsxTaxRefused("Invoice already has a tax line — remove it first");
  // Check resale certificate via the customer → contact_company link.
  const link = await c.query<{ contact_company_id: string }>(
    `SELECT contact_company_id::text FROM scentsx.customer_links WHERE customer_id = $1::uuid AND voided_at IS NULL LIMIT 1`,
    [row.customer_id]
  );
  const contactCompanyId = link.rows[0]?.contact_company_id ?? null;
  if (contactCompanyId && (await hasResaleCertificate(c, contactCompanyId)))
    throw new ScentsxTaxRefused("Customer has a resale certificate on file — Texas sales tax does not apply");
  // 8.25% of the CURRENT subtotal (non-tax lines); round half-up.
  const subtotal = Number(row.subtotal_cents);
  if (subtotal <= 0) throw new ScentsxTaxRefused("Invoice subtotal is zero — nothing to tax");
  const taxCents = Math.round(subtotal * TX_RATE_BPS / 10000);
  // The posting engine posts tax_cents from the invoice HEADER to sales_tax_payable (2100) — it
  // skips 'tax' lines entirely. The line's account_id must be a valid income account (assertExplicitIncomeAccount
  // enforces Income/OtherIncome). Use the revenue account from the invoice's first existing non-tax line.
  const lineAcct = await c.query<{ id: string }>(
    `SELECT l.account_id::text AS id FROM accounting.invoice_lines l
       JOIN catalogs.accounts a ON a.id = l.account_id
      WHERE l.invoice_id = $1::uuid AND l.line_type <> 'tax' AND l.soft_deleted_at IS NULL
        AND a.account_type IN ('Income', 'OtherIncome') LIMIT 1`,
    [invoiceId]
  );
  // Also validate that sales_tax_payable IS mapped (the posting engine needs it when the invoice posts).
  const acctRow = await c.query<{ id: string }>(
    `SELECT a.id::text FROM accounting.chart_of_accounts_roles r JOIN catalogs.accounts a ON a.id = r.account_id
      WHERE r.operating_company_id = $1::uuid AND r.role = 'sales_tax_payable' AND r.is_active LIMIT 1`,
    [co]
  );
  if (!acctRow.rows[0]) throw new ScentsxSalesTaxNotMapped("ScentsX has no sales_tax_payable account bound");
  if (!lineAcct.rows[0]) throw new ScentsxTaxRefused("Invoice has no income-type lines — cannot place a tax line");
  const result = await createInvoiceLineInClientTx(c, {
    operatingCompanyId: co,
    invoiceId,
    line_type: "tax",
    description: "Texas sales tax 8.25%",
    quantity: 1,
    unit_amount_cents: taxCents,
    account_id: lineAcct.rows[0].id,
  }, uid);
  if (!(result as { ok: boolean }).ok)
    throw new Error(`Failed to add tax line: ${(result as { error?: string }).error ?? "unknown"}`);
  return { invoice_id: invoiceId, tax_cents: taxCents, rate: "8.25%", subtotal_cents: subtotal };
}

export async function salesTaxLiability(c: Q, q: z.infer<typeof salesTaxQuery>) {
  const co = await scopeToScentsx(c);
  const role = await c.query<{ account_id: string; account_number: string | null; account_name: string }>(
    `SELECT a.id::text AS account_id, a.account_number, a.account_name
       FROM accounting.chart_of_accounts_roles r JOIN catalogs.accounts a ON a.id = r.account_id
      WHERE r.operating_company_id = $1::uuid AND r.role = 'sales_tax_payable' AND r.is_active
      LIMIT 1`,
    [co]
  );
  const acct = role.rows[0];
  if (!acct) throw new ScentsxSalesTaxNotMapped("ScentsX has no sales_tax_payable account bound");
  const gl = await generalLedger(c, { from: q.from, to: q.to, account_id: acct.account_id, include_empty: "true" });
  const a = gl.accounts[0];
  const months = (await c.query<{ month: string; invoices: string; taxable: string; exempt: string; tax: string; exempt_invoices: string }>(
    `SELECT to_char(date_trunc('month', i.issue_date), 'YYYY-MM') AS month,
            count(*)::text AS invoices,
            COALESCE(SUM(i.subtotal_cents) FILTER (WHERE COALESCE(i.tax_cents, 0) > 0), 0)::text AS taxable,
            COALESCE(SUM(i.subtotal_cents) FILTER (WHERE COALESCE(i.tax_cents, 0) = 0), 0)::text AS exempt,
            COALESCE(SUM(i.tax_cents), 0)::text AS tax,
            count(*) FILTER (WHERE COALESCE(i.tax_cents, 0) = 0)::text AS exempt_invoices
       FROM accounting.invoices i
      WHERE i.operating_company_id = $1::uuid AND i.voided_at IS NULL AND i.issue_date BETWEEN $2::date AND $3::date
        AND i.status::text NOT IN ('draft', 'voided')
      GROUP BY 1 ORDER BY 1`,
    [co, q.from, q.to]
  )).rows.map((m) => ({ month: m.month, invoices: Number(m.invoices), exempt_invoices: Number(m.exempt_invoices), taxable_sales_cents: Number(m.taxable),
    exempt_sales_cents: Number(m.exempt), tax_cents: Number(m.tax) }));
  const sum = (k: "taxable_sales_cents" | "exempt_sales_cents" | "tax_cents") => months.reduce((t, m) => t + m[k], 0);
  return {
    operating_company_id: co, from: q.from, to: q.to,
    account: { account_id: acct.account_id, account_number: acct.account_number, account_name: acct.account_name },
    liability: {
      opening_cents: a?.opening_cents ?? 0, collected_cents: a?.credit_cents ?? 0, paid_cents: a?.debit_cents ?? 0, closing_cents: a?.closing_cents ?? 0,
      lines: a?.lines ?? [],
    },
    sales: { months, taxable_sales_cents: sum("taxable_sales_cents"), exempt_sales_cents: sum("exempt_sales_cents"), tax_on_invoices_cents: sum("tax_cents") },
  };
}


/**
 * Owner 2026-11-29 14:59 CT: "For store retail sales the sales tax should be automatic. For every customer if they have to. Or sales tax id,
 * are from out of state or out of country automatically no sales tax." Decided per invoice, in this order (first that holds wins):
 *   export with proof on file → no tax · resale certificate on file → no tax · sales tax permit number on the customer's compliance
 *   profile → no tax · customer outside the US → no tax · customer in another state → no tax · otherwise (Texas, or no address on
 *   file — a store sale in Laredo is a Texas sale) → Texas sales tax 8.25%.
 */
export type TaxDecision = { taxable: boolean; reason: string };
const US = new Set(["US", "USA", "UNITED STATES", "UNITED STATES OF AMERICA", "EEUU", "EE.UU.", "ESTADOS UNIDOS"]);
const TX = new Set(["TX", "TEXAS"]);
export async function taxDecision(c: Q, contactCompanyId: string | null, opts: { exportProof: boolean }): Promise<TaxDecision> {
  if (opts.exportProof) return { taxable: false, reason: "Export proof on file — goods left the US, no Texas sales tax" };
  if (!contactCompanyId) return { taxable: true, reason: "Texas store sale — Texas sales tax 8.25%" };
  if (await hasResaleCertificate(c, contactCompanyId)) return { taxable: false, reason: "Resale certificate on file — no Texas sales tax" };
  const k = (await c.query<{ permit: string | null; permit_state: string | null; country: string | null; state: string | null }>(
    `SELECT sales_tax_permit_number AS permit, sales_tax_permit_state AS permit_state, country, state_region AS state
       FROM scentsx.party_kyc WHERE contact_company_id = $1::uuid AND voided_at IS NULL ORDER BY updated_at DESC NULLS LAST LIMIT 1`,
    [contactCompanyId])).rows[0];
  if (k?.permit?.trim()) return { taxable: false, reason: `Sales tax ID on file (${k.permit_state ?? ""} ${k.permit}) — no Texas sales tax` };
  const co = (await c.query<{ country: string | null; state: string | null }>(
    `SELECT country, state FROM perfume.contact_companies WHERE id = $1::uuid`, [contactCompanyId])).rows[0];
  const country = (k?.country ?? co?.country ?? "").trim().toUpperCase();
  const state = (k?.state ?? co?.state ?? "").trim().toUpperCase();
  if (country && !US.has(country)) return { taxable: false, reason: `Customer is out of the country (${country}) — no Texas sales tax` };
  if (state && !TX.has(state)) return { taxable: false, reason: `Customer is out of state (${state}) — no Texas sales tax` };
  return { taxable: true, reason: state ? "Texas customer — Texas sales tax 8.25%" : "No out-of-state / out-of-country address on file — Texas sales tax 8.25%" };
}
