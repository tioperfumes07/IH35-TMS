/**
 * SCENTSX B10b — sub-ledger tie-out for all 6 key balance-sheet control accounts (L.59.2).
 * Owner standard: every asset/liability account must reconcile GL ↔ its independent sub-ledger to the cent.
 * This service computes the GL balance and the independent sub-ledger value for:
 *   A/R 1100   · A/P 2000   · Inventory 1200 (reuses inventory-tieout.service)
 *   Sales Tax 2100  · Customer Deposits 2150  · Loans 2400
 * All computations are "right now" snapshots (no date parameter — use as a reconciliation view, not a period report).
 * Read-only; never writes.
 */
import type pg from "pg";
import { scopeToScentsx } from "./links.service.js";
import { resolveRoleAccountOptional } from "../accounting/coa-roles/resolver.service.js";
import { inventoryTieOut } from "./inventory-tieout.service.js";

type Q = Pick<pg.PoolClient, "query">;

export type SubledgerTieRow = {
  key: string;
  label: string;
  account_id: string | null;
  account_number: string | null;
  account_name: string;
  gl_cents: number;
  subledger_cents: number;
  difference_cents: number;
  ties: boolean;
};

export type SubledgerTieOut = {
  as_of: string;
  rows: SubledgerTieRow[];
  all_tie: boolean;
};

type AcctMeta = { id: string; account_number: string; account_name: string };

async function acctById(c: Q, id: string): Promise<AcctMeta | null> {
  const r = await c.query<AcctMeta>(
    `SELECT id::text, account_number, account_name FROM catalogs.accounts WHERE id = $1::uuid LIMIT 1`,
    [id]
  );
  return r.rows[0] ?? null;
}

async function acctByNumber(c: Q, co: string, num: string): Promise<AcctMeta | null> {
  const r = await c.query<AcctMeta>(
    `SELECT id::text, account_number, account_name FROM catalogs.accounts
      WHERE operating_company_id = $1::uuid AND account_number = $2 AND deactivated_at IS NULL LIMIT 1`,
    [co, num]
  );
  return r.rows[0] ?? null;
}

/** Net balance on the account(s) expressed in the account's natural sign: positive = money present. */
async function glNetCents(c: Q, accountIds: string[], co: string, normalSide: "debit" | "credit"): Promise<number> {
  if (!accountIds.length) return 0;
  const r = await c.query<{ dr: string; cr: string }>(
    `SELECT
       COALESCE(SUM(CASE WHEN p.debit_or_credit = 'debit'  THEN p.amount_cents ELSE 0 END), 0)::text dr,
       COALESCE(SUM(CASE WHEN p.debit_or_credit = 'credit' THEN p.amount_cents ELSE 0 END), 0)::text cr
     FROM accounting.journal_entry_postings p
     JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
     WHERE p.account_id = ANY($1::uuid[]) AND j.operating_company_id = $2::uuid AND j.status = 'posted'`,
    [accountIds, co]
  );
  const dr = Number(r.rows[0]?.dr ?? 0), cr = Number(r.rows[0]?.cr ?? 0);
  return normalSide === "debit" ? dr - cr : cr - dr;
}

export async function allSubledgerTieOuts(c: Q): Promise<SubledgerTieOut> {
  const co = await scopeToScentsx(c);
  const as_of = (await c.query<{ d: string }>(`SELECT (now() AT TIME ZONE 'America/Chicago')::date::text d`)).rows[0]!.d;
  const rows: SubledgerTieRow[] = [];

  // ── A/R 1100 (debit-normal): open invoices = amount_open_cents STORED GENERATED column ─────────
  const arId = await resolveRoleAccountOptional(c as never, co, "ar_control");
  const arAcct = arId ? await acctById(c, arId) : null;
  const arGl = await glNetCents(c, arId ? [arId] : [], co, "debit");
  const arSub = Number((await c.query<{ n: string }>(
    `SELECT COALESCE(SUM(amount_open_cents), 0)::text n
       FROM accounting.invoices
      WHERE operating_company_id = $1::uuid AND voided_at IS NULL
        AND status NOT IN ('draft','voided') AND COALESCE(is_sample_data, false) = false`,
    [co])).rows[0]?.n ?? 0);
  rows.push({ key: "ar", label: "A/R — Accounts Receivable",
    account_id: arId ?? null, account_number: arAcct?.account_number ?? "1100", account_name: arAcct?.account_name ?? "Accounts Receivable",
    gl_cents: arGl, subledger_cents: arSub, difference_cents: arGl - arSub, ties: arGl === arSub });

  // ── A/P 2000 (credit-normal): open bills = amount_cents minus all settled amounts ───────────────
  const apId = await resolveRoleAccountOptional(c as never, co, "ap_control");
  const apAcct = apId ? await acctById(c, apId) : null;
  const apGl = await glNetCents(c, apId ? [apId] : [], co, "credit");
  const apSub = Number((await c.query<{ n: string }>(
    `SELECT COALESCE(SUM(GREATEST(b.amount_cents
         - COALESCE((SELECT SUM(bp.amount_cents) FROM accounting.bill_payments bp
                      WHERE bp.bill_id = b.id AND bp.revoked_at IS NULL), 0)
         - COALESCE((SELECT SUM(vca.applied_cents) FROM accounting.vendor_credit_applications vca
                      WHERE vca.bill_id = b.id AND vca.voided_at IS NULL), 0)
         - COALESCE((SELECT SUM(pa.amount_cents) FROM accounting.payment_applications pa
                      WHERE pa.target_kind = 'bill' AND pa.target_id = b.id::text AND pa.unapplied_at IS NULL), 0),
       0)), 0)::text n
       FROM accounting.bills b
      WHERE b.operating_company_id = $1::uuid AND b.voided_at IS NULL AND b.revoked_at IS NULL
        AND b.status NOT IN ('draft','voided','void') AND COALESCE(b.is_sample_data, false) = false`,
    [co])).rows[0]?.n ?? 0);
  rows.push({ key: "ap", label: "A/P — Accounts Payable",
    account_id: apId ?? null, account_number: apAcct?.account_number ?? "2000", account_name: apAcct?.account_name ?? "Accounts Payable",
    gl_cents: apGl, subledger_cents: apSub, difference_cents: apGl - apSub, ties: apGl === apSub });

  // ── Inventory 1200 (debit-normal): reuse the existing inventory tie-out service ─────────────────
  const inv = await inventoryTieOut(c);
  const invId = await resolveRoleAccountOptional(c as never, co, "inventory_asset");
  const invAcct = invId ? await acctById(c, invId) : null;
  rows.push({ key: "inventory", label: "Inventory — Stock Valuation",
    account_id: invId ?? null, account_number: invAcct?.account_number ?? "1200", account_name: invAcct?.account_name ?? "Inventory",
    gl_cents: inv.gl_cents, subledger_cents: inv.subledger_cents,
    difference_cents: inv.difference_cents, ties: inv.ties });

  // ── Sales Tax 2100 (credit-normal): tax collected on invoices minus tax remitted via bills ───────
  const stId = await resolveRoleAccountOptional(c as never, co, "sales_tax_payable");
  const stAcct = stId ? await acctById(c, stId) : (await acctByNumber(c, co, "2100"));
  const stEffId = stAcct?.id ?? null;
  const stGl = await glNetCents(c, stEffId ? [stEffId] : [], co, "credit");
  let stSub = 0;
  if (stEffId) {
    const collected = Number((await c.query<{ n: string }>(
      `SELECT COALESCE(SUM(COALESCE(tax_cents, 0)), 0)::text n
         FROM accounting.invoices
        WHERE operating_company_id = $1::uuid AND voided_at IS NULL
          AND status NOT IN ('draft','voided') AND COALESCE(is_sample_data, false) = false`,
      [co])).rows[0]?.n ?? 0);
    // Remitted = Dr postings to 2100 (from bill payments to tax authority, reversed CMs, etc.)
    const remitted = Number((await c.query<{ n: string }>(
      `SELECT COALESCE(SUM(CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE 0 END), 0)::text n
         FROM accounting.journal_entry_postings p
         JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
        WHERE p.account_id = $1::uuid AND j.operating_company_id = $2::uuid AND j.status = 'posted'`,
      [stEffId, co])).rows[0]?.n ?? 0);
    stSub = collected - remitted;
  }
  rows.push({ key: "sales_tax", label: "Sales Tax Payable",
    account_id: stEffId, account_number: stAcct?.account_number ?? "2100", account_name: stAcct?.account_name ?? "Sales Tax Payable",
    gl_cents: stGl, subledger_cents: stSub, difference_cents: stGl - stSub, ties: stGl === stSub });

  // ── Customer Deposits 2150 (credit-normal): unapplied payments = money received not yet applied ──
  const cdAcct = await acctByNumber(c, co, "2150");
  const cdGl = await glNetCents(c, cdAcct?.id ? [cdAcct.id] : [], co, "credit");
  const cdSub = Number((await c.query<{ n: string }>(
    `SELECT COALESCE(SUM(amount_unapplied_cents), 0)::text n
       FROM accounting.payments
      WHERE operating_company_id = $1::uuid AND voided_at IS NULL
        AND COALESCE(is_sample_data, false) = false`,
    [co])).rows[0]?.n ?? 0);
  rows.push({ key: "deposits", label: "Customer Deposits",
    account_id: cdAcct?.id ?? null, account_number: cdAcct?.account_number ?? "2150", account_name: cdAcct?.account_name ?? "Customer Deposits",
    gl_cents: cdGl, subledger_cents: cdSub, difference_cents: cdGl - cdSub, ties: cdGl === cdSub });

  // ── Loans 2400 (credit-normal): outstanding principal from amortization schedule ────────────────
  const loanAccts = (await c.query<AcctMeta>(
    `SELECT DISTINCT e.account_id::text id, a.account_number, a.account_name
       FROM accounting.related_party_loan_entries e
       JOIN catalogs.accounts a ON a.id = e.account_id
      WHERE e.operating_company_id = $1::uuid AND e.deleted_at IS NULL
        AND e.reversed_at IS NULL AND e.is_active = true AND e.direction = 'in'`,
    [co])).rows;
  const loanIds = loanAccts.map((r) => r.id);
  const loanGl = await glNetCents(c, loanIds, co, "credit");
  const loanSub = Number((await c.query<{ n: string }>(
    `SELECT COALESCE(SUM(COALESCE(last_posted.remaining_balance_cents, e.principal_cents)), 0)::text n
       FROM accounting.related_party_loan_entries e
       LEFT JOIN LATERAL (
         SELECT remaining_balance_cents
           FROM accounting.related_party_loan_schedule s
          WHERE s.loan_id = e.id AND s.is_active AND s.posted
          ORDER BY s.payment_number DESC LIMIT 1
       ) last_posted ON true
      WHERE e.operating_company_id = $1::uuid AND e.deleted_at IS NULL
        AND e.reversed_at IS NULL AND e.is_active = true AND e.direction = 'in'`,
    [co])).rows[0]?.n ?? 0);
  rows.push({ key: "loans", label: "Loans Payable",
    account_id: loanIds[0] ?? null,
    account_number: loanAccts[0]?.account_number ?? "2400",
    account_name: loanAccts.length > 1 ? "Multiple Loan Accounts" : (loanAccts[0]?.account_name ?? "Loans Payable"),
    gl_cents: loanGl, subledger_cents: loanSub, difference_cents: loanGl - loanSub, ties: loanGl === loanSub });

  return { as_of, rows, all_tie: rows.every((r) => r.ties) };
}
