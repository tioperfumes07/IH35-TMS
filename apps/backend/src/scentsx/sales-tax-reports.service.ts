/**
 * ScentsX sales-tax reports (owner 2026-11-29 22:24 CT: "what about … sales tax reports and shipper export reports").
 *
 *  - Sales tax BY STORE: the period's invoiced sales per selling store (perfume.locations — state, jurisdiction, combined rate), taxable /
 *    exempt / tax, the shipper-export refunds given back on that store's invoices and the net tax due. Texas files local tax by location
 *    and California (CDTFA) by district, so the return is prepared from this table, not from a single total. An invoice whose sales order
 *    names no store is its own row ("No store on the sale") — never folded into a store.
 *  - SHIPPER EXPORT REGISTER: every shipper-export tax refund (credit memo "SHIPPER-EXPORT:<invoice>", shipper-export.service.ts): invoice,
 *    customer, store, tax given back, how (applied to the open invoice or paid back: method, bank, reference), the export proof on file
 *    (kind, document number, crossing date, port) and whether it was voided.
 *  - SHIPPER EXPORT MANIFEST: the printable document for the customer — the goods on the invoice, the tax refunded and the export
 *    certification lines the customer / customs broker signs (34 TAC §3.323(e); Texas Tax Code §151.307).
 * Read only: every figure comes from the posted documents (invoices, credit memos, customer refunds, export proofs).
 */
import type pg from "pg";
import { z } from "zod";
import { escapeHtml, formatDate, wrapPdfDocument } from "../render/pdf-template.js";
import { scopeToScentsx, ScentsxLinkNotFound } from "./links.service.js";
import { EXEMPT_LINES_SQL } from "./sales-tax.service.js";

type Q = pg.PoolClient;

export const taxReportQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).refine((q) => q.from <= q.to, { message: "from must be on or before to" });

/** The selling store of an invoice: its sales order's location (scentsx.document_links → perfume.sales_orders). */
const INVOICE_STORE_SQL = `(SELECT so.location_code FROM scentsx.document_links d JOIN perfume.sales_orders so ON so.id = d.sales_order_id
                             WHERE d.invoice_id = %INV% AND d.sales_order_id IS NOT NULL LIMIT 1)`;
export type StoreTaxRow = {
  location_code: string | null; store: string; state: string | null; jurisdiction: string | null; rate_pct: number | null; duty_free: boolean;
  invoices: number; taxable_sales_cents: number; exempt_sales_cents: number; tax_cents: number;
  export_refunds: number; tax_refunded_cents: number; net_tax_cents: number;
};

export async function salesTaxByStore(c: Q, q: z.infer<typeof taxReportQuery>) {
  const co = await scopeToScentsx(c);
  const sold = (await c.query<{ loc: string | null; invoices: string; taxable: string; exempt: string; tax: string }>(
    `SELECT x.loc, count(*)::text AS invoices,
            COALESCE(SUM(x.subtotal_cents - x.ex) FILTER (WHERE x.tax_cents > 0), 0)::text AS taxable,
            (COALESCE(SUM(x.subtotal_cents) FILTER (WHERE x.tax_cents = 0), 0) + COALESCE(SUM(x.ex) FILTER (WHERE x.tax_cents > 0), 0))::text AS exempt,
            COALESCE(SUM(x.tax_cents), 0)::text AS tax
       FROM (SELECT i.id, COALESCE(i.subtotal_cents, 0) AS subtotal_cents, COALESCE(i.tax_cents, 0) AS tax_cents,
                    ${INVOICE_STORE_SQL.replace("%INV%", "i.id")} AS loc,
                    (${EXEMPT_LINES_SQL.replace("%INV%", "i.id")}) AS ex
               FROM accounting.invoices i
              WHERE i.operating_company_id = $1::uuid AND i.voided_at IS NULL AND i.issue_date BETWEEN $2::date AND $3::date
                AND i.status::text NOT IN ('draft', 'voided')) x
      GROUP BY 1`,
    [co, q.from, q.to])).rows;
  const refunds = (await c.query<{ loc: string | null; n: string; cents: string }>(
    `SELECT ${INVOICE_STORE_SQL.replace("%INV%", "cm.related_invoice_id")} AS loc, count(*)::text AS n, COALESCE(SUM(cm.amount_cents), 0)::text AS cents
       FROM accounting.credit_memos cm
      WHERE cm.operating_company_id = $1::uuid AND cm.voided_at IS NULL AND cm.notes ILIKE 'SHIPPER-EXPORT:%'
        AND cm.issue_date BETWEEN $2::date AND $3::date
      GROUP BY 1`,
    [co, q.from, q.to])).rows;
  const sites = new Map((await c.query<{ code: string; name: string; state: string | null; jurisdiction: string | null; rate: string | null; duty_free: boolean }>(
    `SELECT code, name, state, tax_jurisdiction AS jurisdiction, sales_tax_rate_pct::text AS rate,
            (kind IN ('airport_duty_free', 'border_duty_free')) AS duty_free FROM perfume.locations`)).rows.map((s) => [s.code, s]));
  const rows = new Map<string, StoreTaxRow>();
  const rowOf = (loc: string | null): StoreTaxRow => {
    const key = loc ?? "";
    let r = rows.get(key);
    if (!r) {
      const s = loc ? sites.get(loc) : undefined;
      r = { location_code: loc, store: s ? `${s.code} ${s.name}` : loc ? `${loc} (site not on file)` : "No store on the sale",
        state: s?.state ?? null, jurisdiction: s?.jurisdiction ?? null, rate_pct: s?.rate == null ? null : Number(s.rate), duty_free: Boolean(s?.duty_free),
        invoices: 0, taxable_sales_cents: 0, exempt_sales_cents: 0, tax_cents: 0, export_refunds: 0, tax_refunded_cents: 0, net_tax_cents: 0 };
      rows.set(key, r);
    }
    return r;
  };
  for (const s of sold) {
    const r = rowOf(s.loc);
    r.invoices += Number(s.invoices); r.taxable_sales_cents += Number(s.taxable); r.exempt_sales_cents += Number(s.exempt); r.tax_cents += Number(s.tax);
  }
  for (const f of refunds) { const r = rowOf(f.loc); r.export_refunds += Number(f.n); r.tax_refunded_cents += Number(f.cents); }
  const stores = [...rows.values()].map((r) => ({ ...r, net_tax_cents: r.tax_cents - r.tax_refunded_cents }))
    .sort((a, b) => (a.location_code == null ? 1 : 0) - (b.location_code == null ? 1 : 0) || (a.state ?? "").localeCompare(b.state ?? "") || (a.location_code ?? "").localeCompare(b.location_code ?? ""));
  const sum = (k: keyof Pick<StoreTaxRow, "invoices" | "taxable_sales_cents" | "exempt_sales_cents" | "tax_cents" | "export_refunds" | "tax_refunded_cents" | "net_tax_cents">) =>
    stores.reduce((t, r) => t + r[k], 0);
  return {
    from: q.from, to: q.to, stores,
    total: { invoices: sum("invoices"), taxable_sales_cents: sum("taxable_sales_cents"), exempt_sales_cents: sum("exempt_sales_cents"), tax_cents: sum("tax_cents"),
      export_refunds: sum("export_refunds"), tax_refunded_cents: sum("tax_refunded_cents"), net_tax_cents: sum("net_tax_cents") },
  };
}

export type ShipperExportRow = {
  credit_memo_id: string; credit_memo: string | null; refund_date: string; invoice_id: string | null; invoice: string | null; invoice_date: string | null;
  customer_id: string | null; customer: string | null; location_code: string | null; tax_refunded_cents: number;
  given_back: "applied_to_invoice" | "paid_back"; refund_id: string | null; refund: string | null; method: string | null; reference: string | null; bank: string | null;
  proof_kind: string | null; proof_document: string | null; crossed_on: string | null; port: string | null; proof_file_id: string | null;
  voided: boolean; void_reason: string | null;
};

export async function shipperExportRegister(c: Q, q: z.infer<typeof taxReportQuery>) {
  const co = await scopeToScentsx(c);
  const rows = (await c.query<{
    credit_memo_id: string; credit_memo: string | null; refund_date: string; invoice_id: string | null; invoice: string | null; invoice_date: string | null;
    customer_id: string | null; customer: string | null; location_code: string | null; cents: string; applied: boolean;
    refund_id: string | null; refund: string | null; method: string | null; reference: string | null; bank: string | null;
    proof_kind: string | null; proof_document: string | null; crossed_on: string | null; port: string | null; proof_file_id: string | null;
    voided: boolean; void_reason: string | null;
  }>(
    `SELECT cm.id::text AS credit_memo_id, cm.display_id AS credit_memo, cm.issue_date::text AS refund_date,
            i.id::text AS invoice_id, i.display_id AS invoice, i.issue_date::text AS invoice_date,
            cu.id::text AS customer_id, cu.customer_name AS customer,
            ${INVOICE_STORE_SQL.replace("%INV%", "cm.related_invoice_id")} AS location_code,
            cm.amount_cents::text AS cents,
            EXISTS (SELECT 1 FROM accounting.credit_memo_applications a WHERE a.credit_memo_id = cm.id AND a.voided_at IS NULL) AS applied,
            r.id::text AS refund_id, r.display_id AS refund, r.method, r.reference, b.account_name AS bank,
            p.proof_kind, p.document_number AS proof_document, p.crossed_on::text, p.port, p.file_id::text AS proof_file_id,
            (cm.voided_at IS NOT NULL) AS voided, cm.void_reason
       FROM accounting.credit_memos cm
       LEFT JOIN accounting.invoices i ON i.id = cm.related_invoice_id
       LEFT JOIN mdata.customers cu ON cu.id = cm.customer_id
       LEFT JOIN LATERAL (SELECT * FROM accounting.customer_refunds r WHERE r.credit_memo_id = cm.id AND r.voided_at IS NULL ORDER BY r.created_at DESC LIMIT 1) r ON true
       LEFT JOIN banking.bank_accounts b ON b.id = r.bank_account_id
       LEFT JOIN LATERAL (SELECT * FROM scentsx.export_proofs p WHERE p.invoice_id = cm.related_invoice_id AND p.voided_at IS NULL ORDER BY p.created_at DESC LIMIT 1) p ON true
      WHERE cm.operating_company_id = $1::uuid AND cm.notes ILIKE 'SHIPPER-EXPORT:%' AND cm.issue_date BETWEEN $2::date AND $3::date
      ORDER BY cm.issue_date DESC, cm.display_id DESC`,
    [co, q.from, q.to])).rows;
  const list: ShipperExportRow[] = rows.map((r) => ({
    credit_memo_id: r.credit_memo_id, credit_memo: r.credit_memo, refund_date: r.refund_date, invoice_id: r.invoice_id, invoice: r.invoice, invoice_date: r.invoice_date,
    customer_id: r.customer_id, customer: r.customer, location_code: r.location_code, tax_refunded_cents: Number(r.cents),
    given_back: r.applied ? "applied_to_invoice" : "paid_back", refund_id: r.refund_id, refund: r.refund, method: r.method, reference: r.reference, bank: r.bank,
    proof_kind: r.proof_kind, proof_document: r.proof_document, crossed_on: r.crossed_on, port: r.port, proof_file_id: r.proof_file_id,
    voided: r.voided, void_reason: r.void_reason,
  }));
  const live = list.filter((x) => !x.voided);
  return {
    from: q.from, to: q.to, rows: list,
    total: { refunds: live.length, tax_refunded_cents: live.reduce((t, x) => t + x.tax_refunded_cents, 0),
      applied_cents: live.filter((x) => x.given_back === "applied_to_invoice").reduce((t, x) => t + x.tax_refunded_cents, 0),
      paid_back_cents: live.filter((x) => x.given_back === "paid_back").reduce((t, x) => t + x.tax_refunded_cents, 0),
      without_proof: live.filter((x) => !x.proof_kind).length, voided: list.length - live.length },
  };
}

const PROOF_LABEL: Record<string, string> = {
  broker_export_certification: "Customs broker export certification",
  foreign_import_papers: "Foreign import papers",
  bill_of_lading_outside_us: "Bill of lading to a point outside the US",
};
const money = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The printable shipper-export manifest for one refund (credit memo id). */
export async function shipperExportManifestHtml(c: Q, creditMemoId: string) {
  const co = await scopeToScentsx(c);
  const h = (await c.query<{
    credit_memo: string | null; refund_date: string; amount: string; invoice_id: string | null; invoice: string | null; invoice_date: string | null;
    customer: string | null; location_code: string | null; store: string | null; store_address: string | null; voided: boolean;
    proof_kind: string | null; proof_document: string | null; crossed_on: string | null; port: string | null;
  }>(
    `SELECT cm.display_id AS credit_memo, cm.issue_date::text AS refund_date, cm.amount_cents::text AS amount,
            i.id::text AS invoice_id, i.display_id AS invoice, i.issue_date::text AS invoice_date, cu.customer_name AS customer,
            l.code AS location_code, l.name AS store, l.address AS store_address, (cm.voided_at IS NOT NULL) AS voided,
            p.proof_kind, p.document_number AS proof_document, p.crossed_on::text, p.port
       FROM accounting.credit_memos cm
       LEFT JOIN accounting.invoices i ON i.id = cm.related_invoice_id
       LEFT JOIN mdata.customers cu ON cu.id = cm.customer_id
       LEFT JOIN perfume.locations l ON l.code = ${INVOICE_STORE_SQL.replace("%INV%", "cm.related_invoice_id")}
       LEFT JOIN LATERAL (SELECT * FROM scentsx.export_proofs p WHERE p.invoice_id = cm.related_invoice_id AND p.voided_at IS NULL ORDER BY p.created_at DESC LIMIT 1) p ON true
      WHERE cm.id = $1::uuid AND cm.operating_company_id = $2::uuid AND cm.notes ILIKE 'SHIPPER-EXPORT:%'`,
    [creditMemoId, co])).rows[0];
  if (!h) throw new ScentsxLinkNotFound();
  const lines = h.invoice_id ? (await c.query<{ description: string | null; qty: string | null; unit: string | null; total: string | null; line_type: string | null }>(
    `SELECT description, quantity::text AS qty, unit_amount_cents::text AS unit, line_total_cents::text AS total, line_type
       FROM accounting.invoice_lines WHERE invoice_id = $1::uuid AND soft_deleted_at IS NULL ORDER BY display_order NULLS LAST, created_at`,
    [h.invoice_id])).rows : [];
  const goods = lines.filter((l) => l.line_type !== "tax");
  const rows = goods.map((l, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(l.description ?? "")}</td>` +
    `<td style="text-align:right">${Number(l.qty ?? 0).toLocaleString("en-US")}</td>` +
    `<td style="text-align:right">${money(Number(l.unit ?? 0))}</td><td style="text-align:right">${money(Number(l.total ?? 0))}</td></tr>`).join("");
  const goodsCents = goods.reduce((t, l) => t + Number(l.total ?? 0), 0);
  const title = `Shipper export ${h.credit_memo ?? ""}`.trim();
  const body = `<h1>TIO Perfumes · Shipper export — sales tax refund</h1>
<p>ScentsX LLC dba TIO Perfumes · ${escapeHtml(h.store ? `${h.location_code} ${h.store}` : "Laredo, Texas")}${h.store_address ? ` · ${escapeHtml(h.store_address)}` : ""}</p>
${h.voided ? `<p><b>VOIDED — this refund was reversed.</b></p>` : ""}
<table><tbody>
<tr><td><b>Customer</b></td><td>${escapeHtml(h.customer ?? "—")}</td><td><b>Refund</b></td><td>${escapeHtml(h.credit_memo ?? "—")} · ${escapeHtml(formatDate(h.refund_date))}</td></tr>
<tr><td><b>Invoice</b></td><td>${escapeHtml(h.invoice ?? "—")}${h.invoice_date ? ` · ${escapeHtml(formatDate(h.invoice_date))}` : ""}</td><td><b>Sales tax refunded</b></td><td><b>${money(Number(h.amount))}</b></td></tr>
<tr><td><b>Export proof</b></td><td colspan="3">${h.proof_kind ? `${escapeHtml(PROOF_LABEL[h.proof_kind] ?? h.proof_kind)}${h.proof_document ? ` · No. ${escapeHtml(h.proof_document)}` : ""}${h.crossed_on ? ` · crossed ${escapeHtml(formatDate(h.crossed_on))}` : ""}${h.port ? ` · port ${escapeHtml(h.port)}` : ""}` : "Not on file — attach the customs broker certification, the foreign import papers or a bill of lading to a point outside the US"}</td></tr>
</tbody></table>
<table><thead><tr><th>#</th><th>Goods exported</th><th>Qty</th><th>Price</th><th>Amount</th></tr></thead><tbody>${rows || `<tr><td colspan="5">No goods lines on the invoice</td></tr>`}</tbody></table>
<p><b>Goods ${money(goodsCents)}</b> · ${goods.length} line${goods.length === 1 ? "" : "s"}</p>
<p>The purchaser certifies that the goods listed above were purchased for export and were taken out of the United States for use outside it
(Texas Tax Code §151.307; 34 TAC §3.323). The sales tax collected on them has been refunded as shown.</p>
<p>Purchaser: ______________________________ &nbsp; ID / passport: ____________________ &nbsp; Date: ______________</p>
<p>Customs broker / export certification: ______________________________ &nbsp; Port: ____________ &nbsp; Date crossed: ______________</p>`;
  return { title, html: wrapPdfDocument({ title, body }) };
}
