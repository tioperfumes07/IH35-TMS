/**
 * ScentsX Bills (owner 2026-11-29 22:52 CT: "The priorities need to be all the bills screens engines tabs … combo box filters the creators
 * wizards the linkage"). The QuickBooks Vendors › Bills list and the bill page for ScentsX, read only — every bill is created, paid and
 * voided by the ONE bill engine (POST /api/v1/accounting/bills, /bills/:id/pay, /bills/:id/void; checks › pay-bills). This file only reads
 * what those engines wrote and carries every link of a bill both ways:
 *   vendor (mdata.vendors ⇄ perfume supplier) · purchase order (scentsx.purchase_order_bill_lines) · its lines and their accounts ·
 *   payments (bank, method, check / reference) · vendor credits applied · the journal entries that posted it (journal_entry_postings).
 */
import type pg from "pg";
import { z } from "zod";
import { scopeToScentsx, ScentsxLinkNotFound } from "./links.service.js";
import { VENDOR_OF } from "./payables.service.js";

type Q = Pick<pg.PoolClient, "query">;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const BILL_STATUS_FILTERS = ["all", "open", "overdue", "paid", "voided"] as const;
export const billsQuery = z.object({
  status: z.enum(BILL_STATUS_FILTERS).default("all"),
  vendor_id: z.string().uuid().optional(),
  /** Several vendors (the list's multi-select filter): comma-separated ids. */
  vendor_ids: z.string().max(4000).optional().transform((v) => (v ? v.split(",").map((x) => x.trim()).filter(Boolean) : []))
    .pipe(z.array(z.string().uuid()).max(100)),
  from: isoDate.optional(),
  to: isoDate.optional(),
  search: z.string().trim().max(120).optional(),
});

/** Paid toward a bill: live payments + vendor credits applied (the same rule the A/P aging uses, without an as-of date). */
const SETTLED = (b: string) => `(
  coalesce((SELECT sum(coalesce(bp.amount_cents, 0)) FROM accounting.bill_payments bp
             WHERE bp.bill_id = ${b}.id AND bp.operating_company_id = ${b}.operating_company_id AND bp.revoked_at IS NULL), 0)
+ coalesce((SELECT sum(vca.applied_cents) FROM accounting.vendor_credit_applications vca
             WHERE vca.bill_id = ${b}.id AND vca.operating_company_id = ${b}.operating_company_id AND vca.voided_at IS NULL), 0))`;
const VOIDED = (b: string) => `(${b}.revoked_at IS NOT NULL OR ${b}.status IN ('void', 'voided'))`;

export type ScentsxBillRow = {
  id: string; display_id: string | null; bill_number: string | null; vendor_id: string | null; vendor: string | null; perfume_vendor_id: string | null;
  bill_date: string; due_date: string; days_past_due: number; amount_cents: number; paid_cents: number; open_cents: number;
  status: "open" | "partial" | "paid" | "voided"; overdue: boolean; purchase_order_id: string | null; po_number: string | null; memo: string | null;
};

const TODAY_CT = `(now() AT TIME ZONE 'America/Chicago')::date`;

export async function listScentsxBills(c: Q, f: z.infer<typeof billsQuery>) {
  const co = await scopeToScentsx(c);
  const r = await c.query<{
    id: string; display_id: string | null; bill_number: string | null; vendor_id: string | null; vendor: string | null; perfume_vendor_id: string | null;
    bill_date: string; due_date: string; days_past_due: number; amount_cents: string; paid_cents: string; voided: boolean;
    purchase_order_id: string | null; po_number: string | null; memo: string | null;
  }>(
    `SELECT * FROM (
       SELECT b.id::text, b.display_id, b.bill_number, (${VENDOR_OF("b")})::text AS vendor_id, v.vendor_name AS vendor,
              (SELECT l.perfume_vendor_id::text FROM scentsx.vendor_links l WHERE l.vendor_id = v.id AND l.voided_at IS NULL LIMIT 1) AS perfume_vendor_id,
              b.bill_date::text, coalesce(b.due_date, b.bill_date)::text AS due_date, (${TODAY_CT} - coalesce(b.due_date, b.bill_date))::int AS days_past_due,
              coalesce(b.amount_cents, 0)::text AS amount_cents, ${SETTLED("b")}::text AS paid_cents, ${VOIDED("b")} AS voided,
              (SELECT x.purchase_order_id::text FROM scentsx.purchase_order_bill_lines x WHERE x.bill_id = b.id LIMIT 1) AS purchase_order_id,
              (SELECT p.number FROM scentsx.purchase_order_bill_lines x JOIN perfume.purchase_orders p ON p.id = x.purchase_order_id WHERE x.bill_id = b.id LIMIT 1) AS po_number,
              b.memo
         FROM accounting.bills b
         LEFT JOIN mdata.vendors v ON v.id = ${VENDOR_OF("b")}
        WHERE b.operating_company_id = $1::uuid AND b.is_sample_data = false AND b.status <> 'draft'
          AND ($2::uuid[] IS NULL OR ${VENDOR_OF("b")} = ANY($2::uuid[]))
          AND ($3::date IS NULL OR b.bill_date >= $3::date) AND ($4::date IS NULL OR b.bill_date <= $4::date)
          AND ($5::text IS NULL OR b.display_id ILIKE $5 OR b.bill_number ILIKE $5 OR v.vendor_name ILIKE $5 OR b.memo ILIKE $5)) bl
      ORDER BY bl.bill_date DESC, bl.display_id DESC NULLS LAST
      LIMIT 2000`,
    [co, f.vendor_id ? [f.vendor_id, ...f.vendor_ids] : f.vendor_ids.length ? f.vendor_ids : null, f.from ?? null, f.to ?? null, f.search ? `%${f.search.replace(/[%_\\]/g, "\\$&")}%` : null]);
  const all: ScentsxBillRow[] = r.rows.map((x) => {
    const amount = Number(x.amount_cents), paid = Number(x.paid_cents), open = x.voided ? 0 : Math.max(0, amount - paid);
    const status: ScentsxBillRow["status"] = x.voided ? "voided" : open === 0 ? "paid" : paid > 0 ? "partial" : "open";
    return { id: x.id, display_id: x.display_id, bill_number: x.bill_number, vendor_id: x.vendor_id, vendor: x.vendor, perfume_vendor_id: x.perfume_vendor_id,
      bill_date: x.bill_date, due_date: x.due_date, days_past_due: x.days_past_due, amount_cents: amount, paid_cents: paid, open_cents: open,
      status, overdue: open > 0 && x.days_past_due > 0, purchase_order_id: x.purchase_order_id, po_number: x.po_number, memo: x.memo };
  });
  const rows = all.filter((b) => f.status === "all" ? true : f.status === "open" ? b.open_cents > 0 : f.status === "overdue" ? b.overdue
    : f.status === "paid" ? b.status === "paid" : b.status === "voided");
  const live = all.filter((b) => b.status !== "voided");
  return {
    rows,
    counts: { all: all.length, open: live.filter((b) => b.open_cents > 0).length, overdue: live.filter((b) => b.overdue).length,
      paid: live.filter((b) => b.status === "paid").length, voided: all.length - live.length },
    totals: { amount_cents: rows.filter((b) => b.status !== "voided").reduce((t, b) => t + b.amount_cents, 0),
      open_cents: rows.reduce((t, b) => t + b.open_cents, 0), overdue_cents: rows.filter((b) => b.overdue).reduce((t, b) => t + b.open_cents, 0) },
    truncated: r.rows.length >= 2000,
  };
}

/** One bill with every link: header, lines + accounts, PO, payments (bank / method / check), vendor credits applied, journal entries. */
export async function getScentsxBill(c: Q, id: string) {
  const co = await scopeToScentsx(c);
  const rows = (await listScentsxBillsById(c, co, id));
  const h = rows[0];
  if (!h) throw new ScentsxLinkNotFound();
  const lines = (await c.query<{ id: string; line_sequence: number; description: string | null; account_id: string | null; account_number: string | null;
    account_name: string | null; amount_cents: string; quantity: string | null; rate_cents: string | null; item_id: string | null }>(
    `SELECT l.id::text, l.line_sequence, l.description, l.account_id::text, a.account_number, a.account_name,
            round(l.amount * 100)::bigint::text AS amount_cents, l.quantity::text, l.rate_cents::text, l.item_id::text
       FROM accounting.bill_lines l LEFT JOIN catalogs.accounts a ON a.id = l.account_id
      WHERE l.bill_id = $1::uuid AND l.voided_at IS NULL ORDER BY l.line_sequence`, [id])).rows
    .map((l) => ({ ...l, amount_cents: Number(l.amount_cents), quantity: l.quantity == null ? null : Number(l.quantity), rate_cents: l.rate_cents == null ? null : Number(l.rate_cents) }));
  const payments = (await c.query<{ id: string; date: string; method: string | null; check_number: string | null; reference_number: string | null;
    amount_cents: string; bank_account_id: string | null; paid_from: string | null; voided: boolean; void_reason: string | null }>(
    `SELECT bp.id::text, bp.payment_date::text AS date, bp.payment_method AS method, bp.check_number, bp.reference_number,
            bp.amount_cents::text, bp.from_bank_account_id::text AS bank_account_id, ba.account_name AS paid_from,
            (bp.revoked_at IS NOT NULL) AS voided, bp.revoked_reason AS void_reason
       FROM accounting.bill_payments bp LEFT JOIN banking.bank_accounts ba ON ba.id = bp.from_bank_account_id
      WHERE bp.bill_id = $1::uuid AND bp.operating_company_id = $2::uuid ORDER BY bp.payment_date, bp.created_at`, [id, co])).rows
    .map((p) => ({ ...p, amount_cents: Number(p.amount_cents) }));
  const credits = (await c.query<{ id: string; vendor_credit_id: string; display_id: string | null; applied_cents: string; applied_at: string }>(
    `SELECT a.id::text, vc.id::text AS vendor_credit_id, vc.display_id, a.applied_cents::text, (a.applied_at AT TIME ZONE 'America/Chicago')::date::text AS applied_at
       FROM accounting.vendor_credit_applications a JOIN accounting.vendor_credits vc ON vc.id = a.credit_id
      WHERE a.bill_id = $1::uuid AND a.operating_company_id = $2::uuid AND a.voided_at IS NULL ORDER BY a.applied_at`, [id, co])).rows
    .map((x) => ({ ...x, applied_cents: Number(x.applied_cents) }));
  // The journal entries that posted this bill and its payments (Dr expense / inventory, Cr A/P; Dr A/P, Cr bank) — found through the postings.
  const journal = (await c.query<{ id: string; entry_date: string; memo: string | null; status: string; kind: string }>(
    `SELECT * FROM (SELECT DISTINCT j.id::text, j.entry_date::text AS entry_date, j.memo, j.status,
            CASE WHEN p.source_transaction_type ILIKE '%payment%' THEN 'payment' ELSE 'bill' END AS kind
       FROM accounting.journal_entry_postings p JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
      WHERE p.operating_company_id = $2::uuid
        AND (p.source_transaction_id::text = $1::text
             OR p.source_transaction_id::text IN (SELECT bp.id::text FROM accounting.bill_payments bp WHERE bp.bill_id = $1::uuid))) je
      ORDER BY je.entry_date, je.kind, je.id`, [id, co])).rows;
  // QuickBooks "Transaction journal": every posting line of those entries (account, debit, credit).
  const postings = journal.length ? (await c.query<{ journal_entry_id: string; line_sequence: number; account_id: string | null; account_number: string | null; account_name: string | null;
    debit_cents: string; credit_cents: string; description: string | null }>(
    `SELECT p.journal_entry_uuid::text AS journal_entry_id, p.line_sequence, p.account_id::text, a.account_number, a.account_name,
            CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE 0 END::text AS debit_cents,
            CASE WHEN p.debit_or_credit = 'credit' THEN p.amount_cents ELSE 0 END::text AS credit_cents, p.description
       FROM accounting.journal_entry_postings p LEFT JOIN catalogs.accounts a ON a.id = p.account_id
      WHERE p.journal_entry_uuid = ANY($1::uuid[]) ORDER BY p.journal_entry_uuid, p.line_sequence`, [journal.map((j) => j.id)])).rows
    .map((x) => ({ ...x, debit_cents: Number(x.debit_cents), credit_cents: Number(x.credit_cents) })) : [];
  return { bill: h, lines, payments, credits, journal: journal.map((j) => ({ ...j, lines: postings.filter((p) => p.journal_entry_id === j.id) })) };
}

async function listScentsxBillsById(c: Q, co: string, id: string): Promise<Array<ScentsxBillRow & { voided_reason: string | null; terms: string | null }>> {
  const r = await c.query<{
    id: string; display_id: string | null; bill_number: string | null; vendor_id: string | null; vendor: string | null; perfume_vendor_id: string | null;
    bill_date: string; due_date: string; days_past_due: number; amount_cents: string; paid_cents: string; voided: boolean; voided_reason: string | null;
    purchase_order_id: string | null; po_number: string | null; memo: string | null;
  }>(
    `SELECT b.id::text, b.display_id, b.bill_number, (${VENDOR_OF("b")})::text AS vendor_id, v.vendor_name AS vendor,
            (SELECT l.perfume_vendor_id::text FROM scentsx.vendor_links l WHERE l.vendor_id = v.id AND l.voided_at IS NULL LIMIT 1) AS perfume_vendor_id,
            b.bill_date::text, coalesce(b.due_date, b.bill_date)::text AS due_date, (${TODAY_CT} - coalesce(b.due_date, b.bill_date))::int AS days_past_due,
            coalesce(b.amount_cents, 0)::text AS amount_cents, ${SETTLED("b")}::text AS paid_cents, ${VOIDED("b")} AS voided, b.revoked_reason AS voided_reason,
            (SELECT x.purchase_order_id::text FROM scentsx.purchase_order_bill_lines x WHERE x.bill_id = b.id LIMIT 1) AS purchase_order_id,
            (SELECT p.number FROM scentsx.purchase_order_bill_lines x JOIN perfume.purchase_orders p ON p.id = x.purchase_order_id WHERE x.bill_id = b.id LIMIT 1) AS po_number,
            b.memo
       FROM accounting.bills b LEFT JOIN mdata.vendors v ON v.id = ${VENDOR_OF("b")}
      WHERE b.id = $1::uuid AND b.operating_company_id = $2::uuid`, [id, co]);
  return r.rows.map((x) => {
    const amount = Number(x.amount_cents), paid = Number(x.paid_cents), open = x.voided ? 0 : Math.max(0, amount - paid);
    return { id: x.id, display_id: x.display_id, bill_number: x.bill_number, vendor_id: x.vendor_id, vendor: x.vendor, perfume_vendor_id: x.perfume_vendor_id,
      bill_date: x.bill_date, due_date: x.due_date, days_past_due: x.days_past_due, amount_cents: amount, paid_cents: paid, open_cents: open,
      status: x.voided ? "voided" : open === 0 ? "paid" : paid > 0 ? "partial" : "open", overdue: open > 0 && x.days_past_due > 0,
      purchase_order_id: x.purchase_order_id, po_number: x.po_number, memo: x.memo, voided_reason: x.voided_reason, terms: null };
  });
}

/** ScentsX vendors on the books (mdata.vendors of the ScentsX company) for the bill creator / filters, with their perfume supplier link. */
export async function listScentsxBookVendors(c: Q) {
  const co = await scopeToScentsx(c);
  return (await c.query<{ id: string; name: string; perfume_vendor_id: string | null }>(
    `SELECT v.id::text, v.vendor_name AS name,
            (SELECT l.perfume_vendor_id::text FROM scentsx.vendor_links l WHERE l.vendor_id = v.id AND l.voided_at IS NULL LIMIT 1) AS perfume_vendor_id
       FROM mdata.vendors v
      WHERE v.operating_company_id = $1::uuid AND coalesce(v.is_sample_data, false) = false AND v.deactivated_at IS NULL
      ORDER BY lower(v.vendor_name) LIMIT 5000`, [co])).rows;
}

/** ScentsX accounts a bill line can be coded to (expense, cost of goods, inventory, other current asset / liability — never A/P or bank). */
export async function listScentsxBillAccounts(c: Q) {
  const co = await scopeToScentsx(c);
  return (await c.query<{ id: string; account_number: string | null; account_name: string; account_type: string | null }>(
    `SELECT a.id::text, a.account_number, a.account_name, a.account_type
       FROM catalogs.accounts a
      WHERE a.operating_company_id = $1::uuid AND a.deactivated_at IS NULL AND a.is_postable
        AND a.id NOT IN (SELECT r.account_id FROM accounting.chart_of_accounts_roles r
                          WHERE r.operating_company_id = $1::uuid AND r.is_active AND r.role IN ('ap_control', 'ar_control'))
        AND a.id NOT IN (SELECT b.ledger_account_id FROM banking.bank_accounts b WHERE b.operating_company_id = $1::uuid AND b.ledger_account_id IS NOT NULL)
      ORDER BY a.account_number NULLS LAST, a.account_name`, [co])).rows;
}
