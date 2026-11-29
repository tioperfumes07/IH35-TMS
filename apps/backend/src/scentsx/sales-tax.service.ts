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

/** The Laredo combined rate, used only by tests that name it; a sale always takes its STORE's rate (perfume.locations.sales_tax_rate_pct,
 *  migration 202617520100 — owner 2026-11-29 17:14 CT "for every location the sales tax might be different"). */
export const TX_RATE_BPS = 825;
const pct = (bps: number) => `${Number((bps / 100).toFixed(4))}%`; // 825 → "8.25%", 737.5 → "7.375%"

/**
 * "Add Texas sales tax" action — only valid on a ScentsX invoice that has no resale cert on file and
 * no existing tax line. Adds a 'tax' line at 8.25% of the invoice subtotal, which causes
 * recomputeInvoiceTotals to set tax_cents; the posting engine then posts tax_cents to 2100 (sales_tax_payable).
 */
export async function addTexasSalesTax(c: Q, uid: string, invoiceId: string, rate?: { rate_bps: number; jurisdiction: string }) {
  const co = await scopeToScentsx(c);
  // No rate given (the manual "Add sales tax" action): the rate of the store the invoice's sales order sold from — never a constant.
  if (!rate) {
    const loc = (await c.query<{ location_code: string | null }>(
      `SELECT so.location_code FROM scentsx.document_links d JOIN perfume.sales_orders so ON so.id = d.sales_order_id
        WHERE d.invoice_id = $1::uuid AND d.sales_order_id IS NOT NULL LIMIT 1`, [invoiceId])).rows[0]?.location_code ?? null;
    const st = await storeTaxOf(c, loc);
    if (st.duty_free) throw new ScentsxTaxRefused(`${st.name} is a duty-free store — no sales tax`);
    rate = { rate_bps: st.rate_bps, jurisdiction: st.jurisdiction };
  }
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
    throw new ScentsxTaxRefused("Customer has a resale certificate on file — sales tax does not apply");
  // 8.25% of the CURRENT subtotal (non-tax lines); round half-up.
  const subtotal = Number(row.subtotal_cents);
  if (subtotal <= 0) throw new ScentsxTaxRefused("Invoice subtotal is zero — nothing to tax");
  const taxCents = Math.round(subtotal * rate.rate_bps / 10000);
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
    description: `Sales tax ${pct(rate.rate_bps)} — ${rate.jurisdiction}`.slice(0, 400),
    quantity: 1,
    unit_amount_cents: taxCents,
    account_id: lineAcct.rows[0].id,
  }, uid);
  if (!(result as { ok: boolean }).ok)
    throw new Error(`Failed to add tax line: ${(result as { error?: string }).error ?? "unknown"}`);
  return { invoice_id: invoiceId, tax_cents: taxCents, rate: pct(rate.rate_bps), jurisdiction: rate.jurisdiction, subtotal_cents: subtotal };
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


/** A store's sales tax (perfume.locations, migration 202617520100): its state, jurisdiction, combined rate; duty-free = the site's kind
 *  (airport / border duty free, Inventory › Sites). A sale from a
 *  location without a rate is refused — the rate is set on Inventory › Sites with its source, never guessed. */
export type StoreTax = { code: string; name: string; state: string | null; jurisdiction: string; rate_bps: number; duty_free: boolean };
/** The location's tax facts without requiring a rate (null = no location given). */
async function storeOf(c: Q, locationCode: string | null | undefined) {
  if (!locationCode) return null;
  const l = (await c.query<{ code: string; name: string; state: string | null; tax_jurisdiction: string | null; sales_tax_rate_bps: number | null; duty_free: boolean }>(
    `SELECT code, name, state, tax_jurisdiction, (sales_tax_rate_pct * 100)::float8 AS sales_tax_rate_bps, (kind IN ('airport_duty_free', 'border_duty_free')) AS duty_free FROM perfume.locations WHERE code = $1`, [locationCode])).rows[0];
  if (!l) throw new ScentsxTaxRefused(`Site ${locationCode} is not on file`);
  return l;
}
export async function storeTaxOf(c: Q, locationCode: string | null | undefined): Promise<StoreTax> {
  if (!locationCode) throw new ScentsxTaxRefused("This sale names no store / site — pick the store it is sold from");
  const l = (await c.query<{ code: string; name: string; state: string | null; tax_jurisdiction: string | null; sales_tax_rate_bps: number | null; duty_free: boolean }>(
    `SELECT code, name, state, tax_jurisdiction, (sales_tax_rate_pct * 100)::float8 AS sales_tax_rate_bps, (kind IN ('airport_duty_free', 'border_duty_free')) AS duty_free FROM perfume.locations WHERE code = $1`, [locationCode])).rows[0];
  if (!l) throw new ScentsxTaxRefused(`Site ${locationCode} is not on file`);
  if (l.duty_free) return { code: l.code, name: l.name, state: l.state, jurisdiction: l.tax_jurisdiction ?? l.name, rate_bps: 0, duty_free: true };
  if (l.sales_tax_rate_bps == null) throw new ScentsxTaxRefused(`Set the sales tax rate for ${l.name} (${l.code}) on Inventory › Sites before selling from it`);
  return { code: l.code, name: l.name, state: l.state, jurisdiction: l.tax_jurisdiction ?? l.name, rate_bps: l.sales_tax_rate_bps, duty_free: false };
}

/**
 * Sales tax for one sale (owner 2026-11-29 14:59 + 17:14 CT), first rule that holds wins:
 *   duty-free store → none · export with proof → none · resale certificate → none · sales tax ID on the customer's compliance profile → none ·
 *   customer type "Duty free" → none · customer outside the US → none · customer in another state than the store → none ·
 *   otherwise → the STORE's combined rate (perfume.locations), named with its jurisdiction.
 */
export type TaxDecision = { taxable: boolean; reason: string; rate_bps: number; jurisdiction: string | null; location_code: string | null };
const US = new Set(["US", "USA", "UNITED STATES", "UNITED STATES OF AMERICA", "EEUU", "EE.UU.", "ESTADOS UNIDOS"]);
const STATE_NAMES: Record<string, string> = { ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA", COLORADO: "CO", CONNECTICUT: "CT",
  DELAWARE: "DE", "DISTRICT OF COLUMBIA": "DC", FLORIDA: "FL", GEORGIA: "GA", HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL", INDIANA: "IN", IOWA: "IA", KANSAS: "KS",
  KENTUCKY: "KY", LOUISIANA: "LA", MAINE: "ME", MARYLAND: "MD", MASSACHUSETTS: "MA", MICHIGAN: "MI", MINNESOTA: "MN", MISSISSIPPI: "MS", MISSOURI: "MO",
  MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV", "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY", "NORTH CAROLINA": "NC",
  "NORTH DAKOTA": "ND", OHIO: "OH", OKLAHOMA: "OK", OREGON: "OR", PENNSYLVANIA: "PA", "RHODE ISLAND": "RI", "SOUTH CAROLINA": "SC", "SOUTH DAKOTA": "SD",
  TENNESSEE: "TN", TEXAS: "TX", UTAH: "UT", VERMONT: "VT", VIRGINIA: "VA", WASHINGTON: "WA", "WEST VIRGINIA": "WV", WISCONSIN: "WI", WYOMING: "WY" };
const stateCode = (v: string) => { const x = v.trim().toUpperCase().replace(/\./g, ""); return /^[A-Z]{2}$/.test(x) ? x : STATE_NAMES[x] ?? x; };
export async function taxDecision(c: Q, contactCompanyId: string | null, opts: { exportProof: boolean; locationCode?: string | null }): Promise<TaxDecision> {
  const loc = await storeOf(c, opts.locationCode);
  const none = (reason: string): TaxDecision => ({ taxable: false, reason, rate_bps: 0, jurisdiction: loc?.tax_jurisdiction ?? loc?.name ?? null, location_code: loc?.code ?? null });
  if (loc?.duty_free) return none(`${loc.name} is a duty-free store — no sales tax`);
  if (opts.exportProof) return none("Export proof on file — goods left the US, no sales tax");
  // Taxed: the store's own rate is required (Inventory › Sites) — never a constant.
  const taxed = async (reason: string): Promise<TaxDecision> => {
    const st = await storeTaxOf(c, opts.locationCode);
    return { taxable: true, reason: `${reason} — sales tax ${pct(st.rate_bps)} (${st.jurisdiction})`, rate_bps: st.rate_bps, jurisdiction: st.jurisdiction, location_code: st.code };
  };
  if (!contactCompanyId) return taxed(`Walk-in sale${loc ? ` at ${loc.name}` : ""}`);
  if (await hasResaleCertificate(c, contactCompanyId)) return none("Resale certificate on file — no sales tax");
  const k = (await c.query<{ permit: string | null; permit_state: string | null; country: string | null; state: string | null }>(
    `SELECT sales_tax_permit_number AS permit, sales_tax_permit_state AS permit_state, country, state_region AS state
       FROM scentsx.party_kyc WHERE contact_company_id = $1::uuid AND voided_at IS NULL ORDER BY updated_at DESC NULLS LAST LIMIT 1`,
    [contactCompanyId])).rows[0];
  if (k?.permit?.trim()) return none(`Sales tax ID on file (${k.permit_state ?? ""} ${k.permit}) — no sales tax`);
  const co = (await c.query<{ country: string | null; state: string | null; customer_type: string | null }>(
    `SELECT country, state, customer_type FROM perfume.contact_companies WHERE id = $1::uuid`, [contactCompanyId])).rows[0];
  if (/duty[ -]?free/i.test(co?.customer_type ?? "")) return none(`Duty-free customer (${co!.customer_type}) — no sales tax`);
  const country = (k?.country ?? co?.country ?? "").trim().toUpperCase();
  const state = stateCode(k?.state ?? co?.state ?? "");
  if (country && !US.has(country)) return none(`Customer is out of the country (${country}) — no sales tax`);
  // Out of state = a state other than the store's. A store without its state on file cannot decide this — it falls to the taxed path,
  // which refuses until the store's tax (state + rate) is set on Inventory › Sites. Never a guessed state.
  if (state && loc?.state && state !== loc.state) return none(`Customer is out of state (${state}; the store is in ${loc.state}) — no sales tax`);
  return taxed(state ? `${state} customer` : "No out-of-state / out-of-country address on file");
}
