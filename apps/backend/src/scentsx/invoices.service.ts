/**
 * ScentsX A/R Invoices (read-only mirror of bills.service.ts for the A/R side).
 * GET list: every invoice on the books, filtered by status / customer_ids / dates / search, with counts + totals.
 * GET detail: header, lines + accounts, sales order, payments received (bank / method / reference), credit memos
 * applied, and the transaction journal (every posting that made it).
 */
import type pg from "pg";
import { z } from "zod";
import { scopeToScentsx, ScentsxLinkNotFound } from "./links.service.js";
import { invoiceAppliedCentsLiveSql } from "../accounting/invoice-applied-cents.js";

type Q = Pick<pg.PoolClient, "query">;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const INVOICE_STATUS_FILTERS = ["all", "open", "overdue", "paid", "voided"] as const;
export const invoicesQuery = z.object({
  status: z.enum(INVOICE_STATUS_FILTERS).default("all"),
  customer_ids: z.array(z.string().uuid()).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  search: z.string().trim().max(120).optional(),
});

/** Paid toward an invoice: payment applications + credit memo applications (live, no as-of). */
const PAID_SQL = (i: string) => `(${invoiceAppliedCentsLiveSql(i)}
+ coalesce((SELECT sum(cma.applied_cents) FROM accounting.credit_memo_applications cma
             WHERE cma.invoice_id = ${i}.id AND cma.operating_company_id = ${i}.operating_company_id AND cma.voided_at IS NULL), 0))`;
const VOIDED = (i: string) => `(${i}.voided_at IS NOT NULL OR ${i}.status IN ('void', 'voided'))`;

export type ScentsxInvoiceRow = {
  id: string; display_id: string | null; customer_id: string | null; customer: string | null; perfume_company_id: string | null;
  issue_date: string; due_date: string | null; days_overdue: number; total_cents: number; paid_cents: number; open_cents: number;
  status: "open" | "partial" | "paid" | "voided"; overdue: boolean;
  so_id: string | null; so_number: string | null; memo: string | null;
};

const TODAY_CT = `(now() AT TIME ZONE 'America/Chicago')::date`;

export async function listScentsxInvoices(c: Q, f: z.infer<typeof invoicesQuery>) {
  const co = await scopeToScentsx(c);
  const customerIdsParam = f.customer_ids && f.customer_ids.length > 0 ? f.customer_ids : null;
  const r = await c.query<{
    id: string; display_id: string | null; customer_id: string | null; customer: string | null; perfume_company_id: string | null;
    issue_date: string; due_date: string | null; days_overdue: number; total_cents: string; paid_cents: string; voided: boolean;
    so_id: string | null; so_number: string | null; memo: string | null;
  }>(
    `SELECT * FROM (
       SELECT i.id::text, i.display_id, i.customer_id::text, cu.customer_name AS customer,
              (SELECT l.contact_company_id::text FROM scentsx.customer_links l WHERE l.customer_id = i.customer_id AND l.voided_at IS NULL LIMIT 1) AS perfume_company_id,
              i.issue_date::text, i.due_date::text,
              GREATEST(0, (${TODAY_CT} - coalesce(i.due_date, i.issue_date)))::int AS days_overdue,
              coalesce(i.total_cents, 0)::text AS total_cents, ${PAID_SQL("i")}::text AS paid_cents,
              ${VOIDED("i")} AS voided,
              (SELECT dl.sales_order_id::text FROM scentsx.document_links dl WHERE dl.invoice_id = i.id LIMIT 1) AS so_id,
              (SELECT o.number FROM perfume.sales_orders o JOIN scentsx.document_links dl ON dl.sales_order_id = o.id WHERE dl.invoice_id = i.id LIMIT 1) AS so_number,
              i.customer_notes AS memo
         FROM accounting.invoices i LEFT JOIN mdata.customers cu ON cu.id = i.customer_id
        WHERE i.operating_company_id = $1::uuid AND i.is_sample_data = false AND i.status NOT IN ('draft', 'proforma')
          AND ($2::uuid[] IS NULL OR i.customer_id = ANY($2::uuid[]))
          AND ($3::date IS NULL OR i.issue_date >= $3::date) AND ($4::date IS NULL OR i.issue_date <= $4::date)
          AND ($5::text IS NULL OR i.display_id ILIKE $5 OR cu.customer_name ILIKE $5 OR i.customer_notes ILIKE $5)) il
      ORDER BY il.issue_date DESC, il.display_id DESC NULLS LAST
      LIMIT 2000`,
    [co, customerIdsParam, f.from ?? null, f.to ?? null, f.search ? `%${f.search.replace(/[%_\\]/g, "\\$&")}%` : null]);
  const all: ScentsxInvoiceRow[] = r.rows.map((x) => {
    const total = Number(x.total_cents), paid = Number(x.paid_cents), open = x.voided ? 0 : Math.max(0, total - paid);
    const status: ScentsxInvoiceRow["status"] = x.voided ? "voided" : open === 0 ? "paid" : paid > 0 ? "partial" : "open";
    return { id: x.id, display_id: x.display_id, customer_id: x.customer_id, customer: x.customer, perfume_company_id: x.perfume_company_id,
      issue_date: x.issue_date, due_date: x.due_date, days_overdue: x.days_overdue, total_cents: total, paid_cents: paid, open_cents: open,
      status, overdue: open > 0 && x.days_overdue > 0, so_id: x.so_id, so_number: x.so_number, memo: x.memo };
  });
  const rows = all.filter((i) => f.status === "all" ? true : f.status === "open" ? i.open_cents > 0 : f.status === "overdue" ? i.overdue
    : f.status === "paid" ? i.status === "paid" : i.status === "voided");
  const live = all.filter((i) => i.status !== "voided");
  return {
    rows,
    counts: { all: all.length, open: live.filter((i) => i.open_cents > 0).length, overdue: live.filter((i) => i.overdue).length,
      paid: live.filter((i) => i.status === "paid").length, voided: all.length - live.length },
    totals: { total_cents: rows.filter((i) => i.status !== "voided").reduce((t, i) => t + i.total_cents, 0),
      open_cents: rows.reduce((t, i) => t + i.open_cents, 0), overdue_cents: rows.filter((i) => i.overdue).reduce((t, i) => t + i.open_cents, 0) },
    truncated: r.rows.length >= 2000,
  };
}

/** One invoice with every link: header, lines + accounts, SO, payments received (bank / method / reference), credit memos applied, and journal. */
export async function getScentsxInvoice(c: Q, id: string) {
  const co = await scopeToScentsx(c);
  const hRows = await c.query<{
    id: string; display_id: string | null; customer_id: string | null; customer: string | null; perfume_company_id: string | null;
    issue_date: string; due_date: string | null; days_overdue: number; total_cents: string; paid_cents: string;
    voided: boolean; void_reason: string | null; so_id: string | null; so_number: string | null; memo: string | null; status: string;
  }>(
    `SELECT i.id::text, i.display_id, i.customer_id::text, cu.customer_name AS customer,
            (SELECT l.contact_company_id::text FROM scentsx.customer_links l WHERE l.customer_id = i.customer_id AND l.voided_at IS NULL LIMIT 1) AS perfume_company_id,
            i.issue_date::text, i.due_date::text,
            GREATEST(0, (${TODAY_CT} - coalesce(i.due_date, i.issue_date)))::int AS days_overdue,
            coalesce(i.total_cents, 0)::text AS total_cents, ${PAID_SQL("i")}::text AS paid_cents,
            ${VOIDED("i")} AS voided, i.void_reason,
            (SELECT dl.sales_order_id::text FROM scentsx.document_links dl WHERE dl.invoice_id = i.id LIMIT 1) AS so_id,
            (SELECT o.number FROM perfume.sales_orders o JOIN scentsx.document_links dl ON dl.sales_order_id = o.id WHERE dl.invoice_id = i.id LIMIT 1) AS so_number,
            i.customer_notes AS memo, i.status
       FROM accounting.invoices i LEFT JOIN mdata.customers cu ON cu.id = i.customer_id
      WHERE i.id = $1::uuid AND i.operating_company_id = $2::uuid`, [id, co]);
  const h = hRows.rows[0];
  if (!h) throw new ScentsxLinkNotFound();
  const total = Number(h.total_cents), paid = Number(h.paid_cents), open = h.voided ? 0 : Math.max(0, total - paid);
  const invoice = { id: h.id, display_id: h.display_id, customer_id: h.customer_id, customer: h.customer, perfume_company_id: h.perfume_company_id,
    issue_date: h.issue_date, due_date: h.due_date, days_overdue: h.days_overdue, total_cents: total, paid_cents: paid, open_cents: open,
    status: h.voided ? "voided" : open === 0 ? "paid" : paid > 0 ? "partial" : "open", overdue: open > 0 && h.days_overdue > 0,
    void_reason: h.void_reason, so_id: h.so_id, so_number: h.so_number, memo: h.memo };
  const lines = (await c.query<{ id: string; display_order: number; description: string | null; account_id: string | null;
    income_account_number: string | null; income_account_name: string | null; amount_cents: string; quantity: string | null; unit_amount_cents: string | null; item_id: string | null }>(
    `SELECT il.id::text, il.display_order, il.description, il.account_id::text,
            a.account_number AS income_account_number, a.account_name AS income_account_name,
            coalesce(il.line_total_cents, 0)::text AS amount_cents, il.quantity::text, il.unit_amount_cents::text, il.item_id::text
       FROM accounting.invoice_lines il LEFT JOIN catalogs.accounts a ON a.id = il.account_id AND a.operating_company_id = $2::uuid
      WHERE il.invoice_id = $1::uuid AND il.soft_deleted_at IS NULL
      ORDER BY il.display_order ASC, il.created_at ASC`, [id, co])).rows
    .map((l) => ({ ...l, amount_cents: Number(l.amount_cents), quantity: l.quantity == null ? null : Number(l.quantity), unit_amount_cents: l.unit_amount_cents == null ? null : Number(l.unit_amount_cents) }));
  const payments = (await c.query<{ id: string; payment_display_id: string | null; payment_date: string | null; method: string | null;
    reference: string | null; amount_cents: string; deposited_to_account_name: string | null; voided: boolean }>(
    `SELECT pa.id::text, p.display_id AS payment_display_id, p.payment_date::text, p.payment_method AS method,
            p.reference AS reference, pa.amount_cents::text,
            dep.account_name AS deposited_to_account_name,
            (p.voided_at IS NOT NULL) AS voided
       FROM accounting.payment_applications pa
       JOIN accounting.payments p ON p.id = pa.payment_id AND p.operating_company_id = $2::uuid
       LEFT JOIN catalogs.accounts dep ON dep.id::text = p.deposited_to_account_id AND dep.operating_company_id = p.operating_company_id
      WHERE pa.invoice_id = $1::uuid AND p.voided_at IS NULL AND pa.unapplied_at IS NULL
      ORDER BY p.payment_date DESC, pa.applied_at DESC
      LIMIT 100`, [id, co])).rows
    .map((p) => ({ ...p, amount_cents: Number(p.amount_cents) }));
  const credits = (await c.query<{ id: string; credit_memo_id: string; display_id: string | null; applied_cents: string; applied_at: string }>(
    `SELECT a.id::text, cm.id::text AS credit_memo_id, cm.display_id, a.applied_cents::text,
            (a.applied_at AT TIME ZONE 'America/Chicago')::date::text AS applied_at
       FROM accounting.credit_memo_applications a JOIN accounting.credit_memos cm ON cm.id = a.credit_memo_id
      WHERE a.invoice_id = $1::uuid AND a.operating_company_id = $2::uuid AND a.voided_at IS NULL
      ORDER BY a.applied_at`, [id, co])).rows
    .map((x) => ({ ...x, applied_cents: Number(x.applied_cents) }));
  const journal = (await c.query<{ id: string; entry_date: string; memo: string | null; status: string; kind: string }>(
    `SELECT DISTINCT ON (j.id) j.id::text, j.entry_date::text AS entry_date, j.memo, j.status,
            CASE WHEN p.source_transaction_type ILIKE '%payment%' THEN 'payment' ELSE 'invoice' END AS kind
       FROM accounting.journal_entry_postings p JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
      WHERE p.operating_company_id = $2::uuid
        AND (p.source_transaction_id::text = $1::text
             OR p.source_transaction_id::text IN (SELECT pa.payment_id::text FROM accounting.payment_applications pa WHERE pa.invoice_id = $1::uuid))
      ORDER BY j.id, j.entry_date`, [id, co])).rows;
  const postings = journal.length ? (await c.query<{ journal_entry_id: string; line_sequence: number; account_id: string | null;
    account_number: string | null; account_name: string | null; debit_cents: string; credit_cents: string; description: string | null }>(
    `SELECT p.journal_entry_uuid::text AS journal_entry_id, p.line_sequence, p.account_id::text, a.account_number, a.account_name,
            CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE 0 END::text AS debit_cents,
            CASE WHEN p.debit_or_credit = 'credit' THEN p.amount_cents ELSE 0 END::text AS credit_cents, p.description
       FROM accounting.journal_entry_postings p LEFT JOIN catalogs.accounts a ON a.id = p.account_id
      WHERE p.journal_entry_uuid = ANY($1::uuid[]) ORDER BY p.journal_entry_uuid, p.line_sequence`, [journal.map((j) => j.id)])).rows
    .map((x) => ({ ...x, debit_cents: Number(x.debit_cents), credit_cents: Number(x.credit_cents) })) : [];
  return { invoice, lines, payments, credits, journal: journal.map((j) => ({ ...j, lines: postings.filter((p) => p.journal_entry_id === j.id) })) };
}

/** ScentsX customers on the books (mdata.customers of the ScentsX company) for the invoice filter. */
export async function listScentsxInvoiceCustomers(c: Q) {
  const co = await scopeToScentsx(c);
  return (await c.query<{ id: string; name: string; perfume_company_id: string | null }>(
    `SELECT cu.id::text, cu.customer_name AS name,
            (SELECT l.contact_company_id::text FROM scentsx.customer_links l WHERE l.customer_id = cu.id AND l.voided_at IS NULL LIMIT 1) AS perfume_company_id
       FROM mdata.customers cu
      WHERE cu.operating_company_id = $1::uuid AND coalesce(cu.is_sample_data, false) = false AND cu.deactivated_at IS NULL
      ORDER BY lower(cu.customer_name) LIMIT 5000`, [co])).rows;
}
