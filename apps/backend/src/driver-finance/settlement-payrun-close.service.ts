import { confirmOverride } from "../overrides/confirm-override.js";
import { assertNoHistoricalSettlementCoverage } from "./settlement-historical-attribution.service.js";
import { payComponentOfLine, resolvePayComponentItem } from "./pay-component-items.js";
import { claimSettlementPayRunInClientTx } from "./settlement-payrun-claim.service.js";
// SETTLEMENT PAY-RUN CLOSE — net + escrow-cap + advance-recovery + records-only disbursement (Phase 2b).
// TIER-1 FINANCIAL, BUILD-AND-HOLD. Flag SETTLEMENT_GL_POSTING_ENABLED (default OFF) => PREVIEW ONLY,
// post NOTHING (compute + return the balanced JE preview; zero journal entries / financial rows written).
//
// This EXTENDS the driver-settlement close with the pay-run-specific movements (owner GO 2026-07-13),
// reusing the EXISTING accounting spine — NO new GL math, NO parallel poster:
//   NET = gross + reimbursements − deductions − escrow_contribution − advance_recoveries − chargebacks
//   (ACCT-F5613: reimbursements were computed into the settlement HEADER's net_pay by
//   aggregateSettlementTotals but never read here, so the actual disbursed cash silently excluded them.)
// After that NET is computed, re-assert the owner-locked net-pay floor (default 5%, resolved
// per-driver → company → env via resolveSettlementMinNet). Escrow/advance/chargeback can push
// net below the floor even when deductions alone respected it at apply-time (SET-05). BLOCK —
// never silently cap. An explicit overrideFloor {pct?/cents?, reason} (actor+reason) is required
// to close below the resolved floor.
// and posts them as additional BALANCED legs through the EXISTING balanced-JE poster
// (accounting/journal-entries.service.ts createJournalEntry — debits==credits or it aborts):
//   Dr driver-pay expense (gross)
//   Dr reimbursement_expense role account                 (reimbursements, if any)
//   Cr per-bucket {type}_recovery role account            (deductions)
//   Cr abandonment_chargeback_recovery role account       (chargebacks)
//   Cr cash-advance clearing (advance_recovery role)      (advance_recoveries)
//   Cr the driver's OWN Damage-Claim escrow LIABILITY sub-account (escrow_contribution, capped at
//      ESCROW_CAP_CENTS
//      via escrow-resolver.service.ts — resolved BY THE DRIVER-KEYED BRIDGE, asserted Liability + NOT Faro)
//   Cr cash/bank from the chosen catalogs.payment_methods.gl_account_id (net)
//
// Escrow: contribute (never release) until the driver's escrow balance reaches ESCROW_CAP_CENTS
// (owner-locked $2,500 per C2b 2026-07-26; the cap lives in escrow-resolver.service.ts, never here).
// Advance recovery (reuse point 3): recover the driver's un-recovered driver_finance.driver_advances
//   (recovered_in_settlement_id IS NULL) at close, stamping recovered_in_settlement_id — IDEMPOTENT
//   (the WHERE recovered_in_settlement_id IS NULL guard means a re-run never double-recovers).
// Disbursement (reuse point 5): TMS RECORDS the net disbursement via the chosen payment method (both-way
//   bank-txn linkage) but NEVER moves money — records-only.

import { withCurrentUser } from "../auth/db.js";
import { isEnabled } from "../lib/feature-flags/service.js";
import { appendCrudAudit } from "../audit/crud-audit.js";
import { signedEscrowLedgerAmountCents } from "./escrow-ledger-sign.js";
import { createJournalEntry, enqueueJournalEntrySideEffects, type CreateJournalEntryInput } from "../accounting/journal-entries.service.js";
import { postSettlementApChainInClientTx, resolvePayoutBankAccountId, SettlementApChainError, type ApChainApplication, type ApChainPayItem } from "./settlement-ap-chain.service.js";
import { SETTLEMENT_EARNINGS_LINE_TYPES } from "./settlement-line-buckets.js";
import { loadSettlementEscrowLoadSplit, recordEscrowPostingOnly, type EscrowPostingLoadSplit } from "../accounting/escrow/service.js";
import {
  DEFAULT_ESCROW_PER_SETTLEMENT_CONTRIBUTION_CENTS,
  ESCROW_CAP_CENTS,
  computeCappedEscrowContributionCents,
  readDriverEscrowBalanceCents,
  resolveDriverEscrowLiabilityAccount,
} from "./escrow-resolver.service.js";
import { resolveSettlementMinNet } from "./settlement-deduction-cap.service.js";
import { stampTripClosedForBookendedSettlement } from "./settlements-load-bookended.service.js";
import { closeCompanySettlementAlongsideDriverSettlement } from "../accounting/company-settlement-close.service.js";
// R-162 Guard B (Lead order, 2026-09-25) — reuse feed-day-preflight's OWN ground-truth reader
// (findGroundTruthDocument, already backs verify-alwaystrack-parity's DRIVER_NET dimension) rather
// than a second JSON-parsing implementation of the same signed-document source.
import { findGroundTruthDocument } from "../feed/feed-day-preflight.service.js";

import {
  SETTLEMENT_GL_POSTING_FLAG_KEY,
  bucketRecoveryRoleKey,
  classifyDeductionTarget,
  dollarsToCents,
} from "../accounting/settlement-posting/settlement-bill-payment.math.js";
import { isCoaRole, resolveRoleAccountOptional, resolveReimbursementExpenseAccount } from "../accounting/coa-roles/resolver.service.js";
import { categorizeSettlementLines } from "./settlement-line-categorize.service.js";
import { ensureEscrowBalanceRow } from "./escrow-balance-row.js";
import { driverReceivableFor } from "./driver-receivable-roles.js";
import { resolveDriverAdvanceSubAccountOptional } from "./driver-advance-account-resolver.js";
import { resolveReimbursementLineAccount } from "./reimbursement-line-account.js";
import { allocateNextSettlementSourceDocumentRef, setSettlementSourceDocumentRef, type Queryable } from "./settlement-source-document-ref.service.js";
import { proposedExpenseLoadsMessage, proposedExpenseLoadsOnSettlement } from "../accounting/expense-load-confirmation.service.js";
import { activeSettlementLine, notVoided } from "../accounting/live-document-predicates.sql.js";
import { logSafe } from "../lib/log-safe.js";

/**
 * The escrow cap rendered for human-readable ledger text. DERIVED from ESCROW_CAP_CENTS — never a
 * literal. These strings are written INTO the books (journal-line description, escrow-ledger
 * description, posting note), so a hardcoded cap here does not merely mislead a reader: it stamps a
 * false cap onto permanent financial records. Exactly what happened when the owner raised the cap to
 * $2,500 (C2b, 2026-07-26) — three literals in this file kept claiming the old figure.
 */
const ESCROW_CAP_LABEL = `$${(ESCROW_CAP_CENTS / 100).toLocaleString("en-US")}`;

type DbClient = {
  query: <T = Record<string, unknown>>(sql: string, values?: unknown[]) => Promise<{ rows: T[]; rowCount?: number }>;
};

/** `role` lets the floor override confirm through recordOverride (row 28); callers without a person (system / tests) omit it. */
type Actor = { userId: string; role?: string };

const POSTABLE_STATUSES = new Set(["locked", "final", "closed", "paid", "approved", "ready"]);

export type PayRunCloseErrorCode =
  | "OVERRIDE_REFUSED"
  | "ESCROW_CONTRIBUTION_NOT_PER_LOAD"
  | "EXPENSE_LOADS_PROPOSED"
  | "DEDUCTION_STATE_TRANSITION_FAILED"
  | "SETTLEMENT_NOT_FOUND"
  | "SETTLEMENT_NOT_POSTABLE"
  | "PAYMENT_METHOD_INVALID"
  | "PAYMENT_METHOD_NO_GL_ACCOUNT"
  | "DRIVER_PAY_ACCOUNT_MISSING"
  | "REIMBURSEMENT_EXPENSE_ACCOUNT_MISSING"
  | "DETENTION_PAY_EXPENSE_ACCOUNT_MISSING"
  | "DEDUCTION_RECOVERY_ACCOUNT_MISSING"
  | "ADVANCE_CLEARING_ACCOUNT_MISSING"
  | "CHARGEBACK_RECOVERY_ACCOUNT_MISSING"
  | "NET_PAY_NEGATIVE"
  | "NEGATIVE_SETTLEMENT_RECEIVABLE_UNBOUND"
  | "SHORTFALL_DOES_NOT_TIE"
  | "NET_PAY_FLOOR_BREACH"
  | "NET_PAY_DOCUMENT_MISMATCH"
  // ROUND 326 single settlement poster (per-load A/P chain) — refusals by name, never a plug.
  | "PAYOUT_BANK_MISSING"
  | "PAY_ITEMS_DO_NOT_TIE"
  | "DRIVER_ADVANCE_ACCOUNT_MISSING"
  | "DRIVER_VENDOR_MISSING"
  | "AP_ACCOUNT_MISSING"
  | "NO_LOAD_BILLS"
  | "PAY_ITEM_HAS_NO_LOAD"
  | "PAY_ITEM_LOAD_NOT_ON_SETTLEMENT"
  | "GROSS_DOES_NOT_TIE_TO_LOAD_BILLS"
  | "SETTLEMENT_ALREADY_POSTED"
  | "LOAD_BILL_ALREADY_EXISTS"
  | "APPLICATIONS_EXCEED_BILLS"
  | "NET_DOES_NOT_TIE"
  | "UNBALANCED_ENTRY"
  | "SETTLEMENT_ALREADY_POSTED_BY_OTHER_POSTER"
  | "OUTSTANDING_LOAN_DECISION_REQUIRED"
  | "SETTLEMENT_HAS_NO_LOAD_ACTIVITY"
  | "SETTLEMENT_HAS_NO_LIVE_LINES"
  | "SETTLEMENT_NUMBER_ASSIGN_FAILED"
  | "DEDUCTIONS_LINES_MISMATCH";

export class SettlementPayRunError extends Error {
  code: PayRunCloseErrorCode;
  details?: Record<string, unknown>;
  constructor(code: PayRunCloseErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "SettlementPayRunError";
    this.code = code;
    this.details = details;
  }
}

type SettlementRow = {
  id: string;
  driver_id: string;
  display_id: string | null;
  status: string;
  locked_at: string | null;
  period_end: string;
  gross_pay: string;
  settlement_model: string | null;
  trip_closed_at: string | null;
  source_document_ref: string | null;
  first_load_id: string | null;
};

export type PayRunNetBreakdown = {
  gross_cents: number;
  reimbursements_cents: number;
  /** DWELL-01-D3 slice 2 — SUM of active 'detention_pay' settlement lines (cents). */
  detention_pay_cents: number;
  deductions_cents: number;
  chargebacks_cents: number;
  advance_recoveries_cents: number;
  escrow_contribution_cents: number;
  escrow_balance_before_cents: number;
  net_cents: number;
};

export type PayRunJeLegPreview = {
  account_id: string;
  debit_or_credit: "debit" | "credit";
  amount_cents: number;
  description: string;
};

export type RecoverableAdvance = { id: string; display_id: string | null; amount_cents: number; liability_id: string | null };

export type SettlementPayRunResult = {
  result: "previewed" | "posted";
  posting_enabled: boolean;
  settlement_id: string;
  journal_entry_id: string | null;
  /** Present when a payrun_gl_runs row was claimed or already existed (flag ON path only). */
  payrun_gl_run_id: string | null;
  breakdown: PayRunNetBreakdown;
  recovered_advance_ids: string[];
  je_preview: PayRunJeLegPreview[];
  disbursement: { recorded: boolean; payment_method_id: string | null; payment_method_name: string | null };
  trip_close_stamp?: import("./settlements-load-bookended.service.js").StampTripClosedResult | null;
};

function scoped<T>(actor: Actor, operatingCompanyId: string, fn: (client: DbClient) => Promise<T>): Promise<T> {
  return withCurrentUser(actor.userId, async (client) => {
    await client.query(`SELECT set_config('app.operating_company_id', $1::text, true)`, [operatingCompanyId]);
    return fn(client as DbClient);
  });
}

/**
 * Resolve a settlement pay-run role→GL account via the shared CoA-roles resolver
 * (PRIMARY accounting.chart_of_accounts_roles, legacy catalogs.account_role_bindings as fallback).
 * Unknown / undesignated roles fail CLOSED (null) — never guess a GL account.
 */
async function resolvePayRunRoleAccount(client: DbClient, operatingCompanyId: string, roleKey: string): Promise<string | null> {
  if (!isCoaRole(roleKey)) return null;
  return resolveRoleAccountOptional(client, operatingCompanyId, roleKey);
}

async function loadSettlement(client: DbClient, operatingCompanyId: string, settlementId: string): Promise<SettlementRow> {
  const res = await client.query<SettlementRow>(
    `
      SELECT
        id::text,
        driver_id::text,
        display_id,
        status,
        locked_at::text,
        period_end::text,
        gross_pay::text,
        settlement_model,
        trip_closed_at::text,
        source_document_ref,
        first_load_id::text
      FROM driver_finance.driver_settlements
      WHERE operating_company_id = $1::uuid AND id = $2::uuid
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, settlementId]
  );
  const row = res.rows[0];
  if (!row) throw new SettlementPayRunError("SETTLEMENT_NOT_FOUND", `Settlement ${settlementId} not found`);
  await assertNoHistoricalSettlementCoverage(client, operatingCompanyId, settlementId);
  return row;
}

/**
 * The general bucketed deductions applied to this settlement, aggregated by their {type}_recovery role.
 * EXCLUDES advance- and escrow-classified rows (the pay-run computes those from the advance ledger and the
 * escrow cap directly, so they are never double-counted) and abandonment/chargeback rows (handled as their
 * own term from settlement_lines). Amounts are in cents.
 */
async function loadOtherDeductionsByRole(
  client: DbClient,
  operatingCompanyId: string,
  settlementId: string,
  /** ROUND 297 — filled with the ids of the deductions this close COLLECTS (the rows summed into the map). */
  collectedIds: string[] = [],
  /** D5 (Lead audit 2026-10-11) — filled with each collected deduction's (role, load, cents) so the A/P chain applies it
   *  to ITS load's bill, never netted against the first load. */
  byRoleLoad: Array<{ roleKey: string; loadId: string | null; cents: number }> = []
): Promise<Map<string, number>> {
  // ROUND 16.24 (found live, not asked for): this query had NO voided_at filter — a duplicate or
  // out-of-entity deduction voided AFTER being attached to a settlement (DED-DUP / TRANSPORTATION-
  // NOT-USMCA quarantine / SETL-DED-GL retype all leave applied_to_settlement_id set, per void-not-
  // delete) was still summed here and credited into the JE, understating the driver's real net pay.
  // Live-measured impact across the 13 already-posted USMCA settlements: 8 of them wrongly included
  // $535.25 total of voided 'other'-typed rows (S-13642 $10, S-13643 $120, S-13645 $20, S-13646 $10,
  // S-13647 $320, S-13648 $35.25, S-13650 $10, S-13652 $10) — reported to the owner, not corrected
  // here (a posted JE is WORM; the correction is a driver-favorable credit on a future settlement,
  // gated on the owner's read, exactly like every other settlement money correction this session).
  // ROUND 394 RULING 2 — a deduction that names the driver receivable it recovers (dsd.liability_id, a
  // damage / fine liability posted at creation as Dr 1255 / 1256) credits THAT receivable role, never the
  // recovery income/expense account a second time. Deductions with no receivable behind them keep their
  // deduction-type role.
  const res = await client.query<{ id: string; deduction_type: string; bucket_type: string | null; amount_cents: string; liability_type: string | null; load_id: string | null }>(
    `
      SELECT dsd.id::text AS id, dsd.deduction_type, ddb.bucket_type, dsd.amount_cents::bigint AS amount_cents,
             dl.type AS liability_type, dsd.load_id::text AS load_id
      FROM driver_finance.driver_settlement_deductions dsd
      LEFT JOIN driver_finance.driver_deduction_buckets ddb ON ddb.id = dsd.bucket_id
      LEFT JOIN driver_finance.driver_liabilities dl
        ON dl.id = dsd.liability_id AND dl.operating_company_id = dsd.operating_company_id
      WHERE dsd.operating_company_id = $1::uuid
        AND dsd.applied_to_settlement_id = $2::uuid
        AND dsd.voided_at IS NULL
    `,
    [operatingCompanyId, settlementId]
  );
  const byRole = new Map<string, number>();
  for (const r of res.rows) {
    const cents = Math.max(0, Math.round(Number(r.amount_cents ?? 0)));
    if (cents <= 0) continue;
    const t = String(r.deduction_type ?? "").trim().toLowerCase();
    // Advance + escrow are computed by the pay-run itself; chargeback/abandonment is its own term below.
    const target = classifyDeductionTarget(r.deduction_type, r.bucket_type);
    if (target === "advance" || target === "escrow") continue;
    if (t.includes("abandon") || t.includes("chargeback")) continue;
    const roleKey = driverReceivableFor(r.liability_type)?.receivable ?? bucketRecoveryRoleKey(r.deduction_type);
    byRole.set(roleKey, (byRole.get(roleKey) ?? 0) + cents);
    byRoleLoad.push({ roleKey, loadId: r.load_id ?? null, cents });
    collectedIds.push(r.id);
  }
  return byRole;
}

/** SUM of abandonment-chargeback settlement lines (cents, positive magnitude). */
async function loadChargebacksCents(client: DbClient, operatingCompanyId: string, settlementId: string): Promise<number> {
  const res = await client.query<{ total: string | null }>(
    `
      SELECT COALESCE(SUM(ABS(sl.amount)), 0)::text AS total
      FROM driver_finance.settlement_lines sl
      JOIN driver_finance.driver_settlements ds ON ds.id = sl.settlement_id
      WHERE sl.settlement_id = $2::uuid
        AND ds.operating_company_id = $1::uuid
        AND sl.line_type = 'abandonment_chargeback'
        -- ACCT-F156: settlement_lines soft-deletes via is_active. aggregateSettlementTotals
        -- (settlements-load-bookended.service.ts) already filters is_active=true on this same table;
        -- this query was the residual instance that ACCT-F156's fix missed -- a voided/reversed
        -- chargeback line still reduced the driver's actual disbursed pay without this filter.
        AND sl.is_active = true
    `,
    [operatingCompanyId, settlementId]
  );
  return dollarsToCents(res.rows[0]?.total ?? 0);
}

/**
 * M.3 (owner order 2026-09-05, transferred CC-1 -> CC-3): SUM of this settlement's own PER-LOAD
 * escrow_contribution settlement_lines rows (cents, positive magnitude) -- what
 * settlement-engine.ts's appendEscrowContributionLineIfMissing already accrued and capped over the
 * settlement's open life, one $25.00 line per load. This is the real, final escrow contribution a
 * load_bookended settlement posts at close -- never a fresh flat DEFAULT_ESCROW_PER_SETTLEMENT_
 * CONTRIBUTION_CENTS on top, which would double-charge the driver.
 */
async function loadAccruedEscrowContributionCents(client: DbClient, settlementId: string): Promise<number> {
  const res = await client.query<{ total: string | null }>(
    `
      SELECT COALESCE(SUM(amount), 0)::text AS total
      FROM driver_finance.settlement_lines
      WHERE settlement_id = $1::uuid
        AND line_type = 'escrow_contribution'
        AND is_active = true
        AND ${notVoided()}
    `,
    [settlementId]
  );
  return dollarsToCents(res.rows[0]?.total ?? 0);
}

/**
 * ACCT-F5613 — SUM of active reimbursement settlement lines (cents, positive magnitude).
 * aggregateSettlementTotals (settlements-load-bookended.service.ts) already adds reimbursements INTO
 * driver_settlements.net_pay (`net = gross - deductions + reimbursements`), and
 * settlement-contract-terms.service.ts's own header comment says "the EXISTING poster ... lifts net
 * pay" -- but THIS function (the one that computes the cash actually disbursed and the balanced JE)
 * never read settlement_lines('reimbursement') at all. A driver's settlement header/PDF showed a net
 * that included reimbursements while the check that went out silently excluded them.
 */
/**
 * ROW 0 REIMBURSEMENT-PER-TYPE-GL (owner ruling 2026-09-10): grouped by the REAL
 * driver_finance.driver_reimbursements.reimbursement_type (via a LEFT JOIN back through
 * settlement_lines.source_reference_id), not by whatever posting_account_id happened to be
 * stamped on the line — a settlement_lines row can be a bare test/legacy insert with no
 * driver_reimbursements link at all (reimbursement_type resolves to NULL in that case, exactly
 * like the pre-existing behavior of always live-resolving 'reimbursement_expense' regardless of
 * the line's own stored account). The account for each type is resolved FRESH at close time via
 * the shared resolveReimbursementExpenseAccount — matching the pre-existing "always resolve live,
 * never trust a stored value" convention this function already had before this fix, just per type
 * instead of once for the whole settlement.
 */
async function loadReimbursementsByType(
  client: DbClient,
  operatingCompanyId: string,
  settlementId: string
): Promise<Map<string | null, number>> {
  const res = await client.query<{ reimbursement_type: string | null; total: string | null }>(
    `
      SELECT dr.reimbursement_type, COALESCE(SUM(ABS(sl.amount)), 0)::text AS total
      FROM driver_finance.settlement_lines sl
      JOIN driver_finance.driver_settlements ds ON ds.id = sl.settlement_id
      LEFT JOIN driver_finance.driver_reimbursements dr
        ON dr.id::text = sl.source_reference_id::text
       AND sl.source_table = 'driver_finance.driver_reimbursements'
      WHERE sl.settlement_id = $2::uuid
        AND ds.operating_company_id = $1::uuid
        AND sl.line_type = 'reimbursement'
        AND sl.is_active = true
      GROUP BY dr.reimbursement_type
    `,
    [operatingCompanyId, settlementId]
  );
  const byType = new Map<string | null, number>();
  for (const row of res.rows) {
    const cents = dollarsToCents(row.total ?? 0);
    if (cents > 0) byType.set(row.reimbursement_type, cents);
  }
  return byType;
}

/**
 * DWELL-01-D3 slice 2 — SUM of active 'detention_pay' settlement lines (cents, positive magnitude).
 * Mirrors loadReimbursementsCents exactly: detention_pay_posting.service.ts's postDetentionPayForEvent
 * (slice 1, shipped) already writes these lines with driver_visible=true/approval_status='pending',
 * but nothing read them into the NET formula or a settlement's JE until this function existed — a
 * posted line was real and driver-visible/disputable, but silently never reached actual disbursed cash.
 */
async function loadDetentionPayCents(client: DbClient, operatingCompanyId: string, settlementId: string): Promise<number> {
  const res = await client.query<{ total: string | null }>(
    `
      SELECT COALESCE(SUM(ABS(sl.amount)), 0)::text AS total
      FROM driver_finance.settlement_lines sl
      JOIN driver_finance.driver_settlements ds ON ds.id = sl.settlement_id
      WHERE sl.settlement_id = $2::uuid
        AND ds.operating_company_id = $1::uuid
        AND sl.line_type = 'detention_pay'
        AND sl.is_active = true
    `,
    [operatingCompanyId, settlementId]
  );
  return dollarsToCents(res.rows[0]?.total ?? 0);
}

/**
 * ROUND 326 (CC-1) — the settlement's pay as ROWS, each with its load and date, so the single poster bills every
 * load for exactly what the header sums: the earnings bucket (earnings / extra pay / deadhead / team splits →
 * driver pay), reimbursements (per-type account, the same rows loadReimbursementsByType sums) and detention pay.
 */
export async function loadSettlementPayItems(
  client: DbClient,
  operatingCompanyId: string,
  settlementId: string,
  accounts: { driverPay: string; detention: string | null; reimbursementByType: (t: string | null) => Promise<string | null> }
): Promise<ApChainPayItem[]> {
  const items: ApChainPayItem[] = [];
  // RULING 443.66 D1 — every pay row carries the item of its settlement line, so the per-load A/P bill line does too.
  const earn = await client.query<{ amount: string; line_type: string; load_id: string | null; d: string | null; description: string | null; item_id: string | null; posting_account_id: string | null }>(
    `SELECT sl.amount::text, sl.line_type, COALESCE(sl.load_id, db.load_id)::text AS load_id, sl.created_at::date::text AS d, sl.description,
            sl.item_id::text AS item_id, sl.posting_account_id::text AS posting_account_id
       FROM driver_finance.settlement_lines sl
       JOIN driver_finance.driver_settlements ds ON ds.id = sl.settlement_id
       LEFT JOIN driver_finance.driver_bills db ON db.id = sl.source_driver_bill_id
      WHERE sl.settlement_id = $2::uuid AND ds.operating_company_id = $1::uuid AND sl.is_active = true
        AND sl.line_type = ANY($3::text[])`,
    [operatingCompanyId, settlementId, [...SETTLEMENT_EARNINGS_LINE_TYPES]]
  );
  // RULING 443.67 #1e — a pay line with no item of its own takes its component's item from THE ONE MAP (pay-component-items.ts).
  const componentItem = new Map<string, string | null>();
  const itemOf = async (lineType: string, description: string | null): Promise<string | null> => {
    const c = payComponentOfLine(lineType, description);
    if (!c) return null;
    if (!componentItem.has(c)) componentItem.set(c, await resolvePayComponentItem(client as never, operatingCompanyId, c));
    return componentItem.get(c) ?? null;
  };
  for (const r of earn.rows) items.push({ kind: "pay", cents: dollarsToCents(r.amount), accountId: r.posting_account_id ?? accounts.driverPay, loadId: r.load_id, date: r.d, description: r.description || r.line_type.replace(/_/g, " "), itemId: r.item_id ?? (await itemOf(r.line_type, r.description)) });
  items.push(...(await loadReimbursementPayItems(client, operatingCompanyId, settlementId, accounts.reimbursementByType)));
  const det = await client.query<{ amount: string; load_id: string | null; d: string | null; item_id: string | null; posting_account_id: string | null }>(
    `SELECT ABS(sl.amount)::text AS amount, sl.load_id::text, sl.created_at::date::text AS d, sl.item_id::text AS item_id, sl.posting_account_id::text AS posting_account_id
       FROM driver_finance.settlement_lines sl
       JOIN driver_finance.driver_settlements ds ON ds.id = sl.settlement_id
      WHERE sl.settlement_id = $2::uuid AND ds.operating_company_id = $1::uuid AND sl.line_type = 'detention_pay' AND sl.is_active = true`,
    [operatingCompanyId, settlementId]
  );
  for (const r of det.rows) {
    const accountId = r.posting_account_id ?? accounts.detention;
    if (!accountId) throw new SettlementPayRunError("DETENTION_PAY_EXPENSE_ACCOUNT_MISSING", "No active 'detention_pay_expense' CoA role designation for settlement detention pay");
    items.push({ kind: "detention_pay", cents: dollarsToCents(r.amount), accountId, loadId: r.load_id, date: r.d, description: "detention pay", itemId: r.item_id });
  }
  return items;
}

/**
 * 443.203 R (ACCT-F4432034) — every active reimbursement line of the settlement with the account it posts to, by THE
 * ONE RULE (resolveReimbursementLineAccount): the line's stamped account, else its item's account, and the type map
 * only for an item-less line. Read by the A/P chain (loadSettlementPayItems) and the pay-run JE preview, so the two can
 * never post one reimbursement to two accounts.
 */
async function loadReimbursementPayItems(
  client: DbClient,
  operatingCompanyId: string,
  settlementId: string,
  reimbursementByType: (t: string | null) => Promise<string | null>
): Promise<ApChainPayItem[]> {
  const reimb = await client.query<{ amount: string; reimbursement_type: string | null; posting_account_id: string | null; load_id: string | null; d: string | null; item_id: string | null }>(
    `SELECT ABS(sl.amount)::text AS amount, dr.reimbursement_type, sl.posting_account_id::text AS posting_account_id, COALESCE(sl.load_id, dr.load_id)::text AS load_id,
            sl.item_id::text AS item_id,
            COALESCE(dr.posting_date, sl.created_at::date)::text AS d
       FROM driver_finance.settlement_lines sl
       JOIN driver_finance.driver_settlements ds ON ds.id = sl.settlement_id
       LEFT JOIN driver_finance.driver_reimbursements dr ON dr.id::text = sl.source_reference_id::text AND sl.source_table = 'driver_finance.driver_reimbursements'
      WHERE sl.settlement_id = $2::uuid AND ds.operating_company_id = $1::uuid AND sl.line_type = 'reimbursement' AND sl.is_active = true`,
    [operatingCompanyId, settlementId]
  );
  const items: ApChainPayItem[] = [];
  for (const r of reimb.rows) {
    const acct = await resolveReimbursementLineAccount(client as never, operatingCompanyId, r, reimbursementByType);
    if ("refused" in acct) throw new SettlementPayRunError("REIMBURSEMENT_EXPENSE_ACCOUNT_MISSING", acct.refused);
    items.push({ kind: "reimbursement", cents: dollarsToCents(r.amount), accountId: acct.accountId, loadId: r.load_id, date: r.d, description: `${r.reimbursement_type ?? "driver"} reimbursement`, itemId: r.item_id });
  }
  return items;
}

/**
 * Un-recovered outstanding advances for the driver, oldest first. ROUND 394 RULING 1 — the amount owed is the
 * advance's DERIVED outstanding (driver_finance.v_driver_advance_balances: what it put on the driver's own 1245
 * sub-account less the driver's recoveries, oldest-first), never the stored outstanding_balance. A reversed or
 * undisbursed advance owes $0 and is not recovered (the stored-balance fallback to the full amount recovered a
 * reversed advance in full). Locks the advance rows (FOR UPDATE OF a).
 */
async function loadRecoverableAdvances(
  client: DbClient,
  operatingCompanyId: string,
  driverId: string
): Promise<RecoverableAdvance[]> {
  const res = await client.query<{
    id: string;
    display_id: string | null;
    outstanding_cents: string;
    liability_id: string | null;
  }>(
    `
      SELECT a.id::text, a.display_id, vb.outstanding_cents::text, a.liability_id::text
      FROM driver_finance.driver_advances a
      JOIN driver_finance.v_driver_advance_balances vb ON vb.advance_id = a.id
      WHERE a.operating_company_id = $1::uuid
        AND a.driver_id = $2::uuid
        AND a.recovered_in_settlement_id IS NULL
        AND a.status NOT IN ('void', 'cancelled', 'recovered')
        AND vb.outstanding_cents > 0
      ORDER BY a.created_at ASC, a.id ASC
      FOR UPDATE OF a
    `,
    [operatingCompanyId, driverId]
  );
  return res.rows.map((r) => ({ id: r.id, display_id: r.display_id, amount_cents: Number(r.outstanding_cents), liability_id: r.liability_id }));
}

/**
 * Resolve + validate the chosen payment method (entity-scoped, active, non-void, gl_account_id set). The
 * net cash leg credits its gl_account_id. Records-only downstream — the method never moves money here.
 */
async function resolvePaymentMethod(
  client: DbClient,
  operatingCompanyId: string,
  paymentMethodId: string
): Promise<{ id: string; name: string; glAccountId: string }> {
  const res = await client.query<{ id: string; name: string; gl_account_id: string | null }>(
    `
      -- canonical 0152 catalog is code-keyed with a display_name (no name column) -- alias it back to name.
      SELECT id::text, display_name AS name, gl_account_id::text AS gl_account_id
      FROM catalogs.payment_methods
      WHERE id = $2::uuid AND operating_company_id = $1::uuid AND is_active AND voided_at IS NULL
      LIMIT 1
    `,
    [operatingCompanyId, paymentMethodId]
  );
  const row = res.rows[0];
  if (!row) {
    throw new SettlementPayRunError("PAYMENT_METHOD_INVALID", `Payment method ${paymentMethodId} not found / inactive for this entity`);
  }
  if (!row.gl_account_id) {
    throw new SettlementPayRunError(
      "PAYMENT_METHOD_NO_GL_ACCOUNT",
      `Payment method '${row.name}' has no gl_account_id set — cannot disburse a settlement via it`,
      { payment_method_id: row.id }
    );
  }
  return { id: row.id, name: row.name, glAccountId: row.gl_account_id };
}

/**
 * Preview OR close a driver settlement pay-run. Flag SETTLEMENT_GL_POSTING_ENABLED (default OFF) → PREVIEW
 * ONLY (computes the net + the balanced JE preview + records the disbursement metadata, but writes NO
 * journal entries and does NOT stamp advance recovery). With the flag ON → recovers advances (idempotent),
 * records the escrow contribution to the escrow ledger, posts the balanced JE through createJournalEntry,
 * and records the net disbursement (records-only). Entity-scoped, FORCED-RLS-compatible.
 */
export async function closeSettlementPayRun(
  input: {
    operatingCompanyId: string;
    settlementId: string;
    paymentMethodId?: string | null;
    /** Owner/entity policy contribution per settlement; falls back to the named default when unset. */
    standardEscrowContributionCents?: number | null;
    paymentReference?: string | null;
    /** Optional bank txn to link both-way (records-only; no money is moved). */
    bankTxnId?: string | null;
    /** Force PREVIEW (compute only, write nothing) even when the posting flag is ON. */
    previewOnly?: boolean;
    /**
     * LEAD RULING R12 (2026-10-11, owner "You do not touch banking ... I match later in banking"): post the per-load
     * A/P bills and the non-cash applications, and leave the NET open on Accounts Payable for the driver. No bill
     * payment, no bank account. The payment is born when the owner matches a bank line in Banking. Settlement Creator.
     */
    leaveNetOpen?: boolean;
    /**
     * ROUND 326 item 18 (CC-1) — recover ONLY these advances at this close. The Settlement Creator posts one
     * AlwaysTrack settlement and applies exactly the advances that document lists (the ones it just booked);
     * an older outstanding advance stays on the driver for the settlement that actually recovers it.
     * Unset = every recoverable advance (unchanged behavior for every other caller).
     */
    onlyAdvanceIds?: string[] | null;
    /**
     * SET-05 — explicit floor override for THIS close only. Required (with a non-empty reason)
     * to close when post-withholding net would breach the resolved floor. Never silently caps.
     */
    overrideFloor?: { pct?: number | null; cents?: number | null; reason_code?: string | null; reason?: string | null } | null;
    /**
     * GO-22 B7 (owner direct instruction, 2026-09-02): "If the driver has ANY outstanding loan
     * or debt... a window MUST appear and ask. IT CANNOT BE DEFERRED and the decision MUST BE
     * REGISTERED AT THAT MOMENT with who decided and when." That is a requirement on the
     * INTERACTIVE close (the payrun-close route, where a human is at a keyboard and a modal can
     * fire) — set requireLoanDecision:true there. It is deliberately NOT the default here: this
     * service function is also the idempotent-retry / system / test-fixture code path (proven by
     * settlement-payrun-close.db.test.ts's own existing acceptance cases, which close settlements
     * carrying an outstanding advance with no decision at all and must keep working unchanged), so
     * forcing the gate unconditionally would break every non-interactive caller for a UI-only
     * requirement. When requireLoanDecision is unset, behavior is 100% unchanged from before this
     * PR: full recovery, no gate, exactly today's contract.
     */
    requireLoanDecision?: boolean;
    /**
     * Default POLICY is full ('mode: "full"'), never a silent client-side default — the caller
     * must state it whenever requireLoanDecision applies. 'partial' caps this settlement's
     * recovery at partial_cents; the remainder stays on the advance's outstanding_balance and
     * rolls to the next settlement, where the route asks again.
     */
    loanRecoveryDecision?: {
      mode: "full" | "partial";
      partial_cents?: number | null;
      decided_by_user_id: string;
      reason?: string | null;
    } | null;
  },
  actor: Actor,
  /** Internal orchestration/proof only: caller owns commit and after-commit side effects. */
  transaction?: { client: DbClient }
): Promise<SettlementPayRunResult> {
  const opco = input.operatingCompanyId;
  const settlementId = input.settlementId;

  const flagOn =
    input.previewOnly === true
      ? false
      : await (transaction ? isEnabled(transaction.client as never, SETTLEMENT_GL_POSTING_FLAG_KEY, { operating_company_id: opco, user_uuid: actor.userId }) : scoped(actor, opco, (client) =>
          isEnabled(client as never, SETTLEMENT_GL_POSTING_FLAG_KEY, { operating_company_id: opco, user_uuid: actor.userId })
        ));

  // ACCT-F5652 — deferred JE side-effects (QBO sync-job enqueue + immediate best-effort push) travel
  // out via an extra field on the scoped callback's own return value (stripped before the public
  // return below), rather than a `let` reassigned inside the closure — TypeScript's narrowing does not
  // reliably widen a `let` back to its declared union type across an intervening callback boundary, so
  // routing it through the return value avoids that pitfall entirely. See the createJournalEntry call
  // further down for why the side effects must be deferred at all.
  const execute = async (client: DbClient) => {
    const settlement = await loadSettlement(client, opco, settlementId);
    // OWNER RULING 443.288 — a settlement cannot close while any expense on its loads is still 'proposed'.
    if (input.previewOnly !== true) {
      const proposedLoads = await proposedExpenseLoadsOnSettlement(client as never, opco, settlementId);
      if (proposedLoads.length) throw new SettlementPayRunError("EXPENSE_LOADS_PROPOSED", proposedExpenseLoadsMessage(proposedLoads));
    }

    // ROUND 443.292-A — assign the AlwaysTrack settlement number at close if not already set.
    // presettlement-link.service.ts opens load_bookended tours with source_document_ref NULL
    // (the mint-at-open path minted fake AT numbers 5817/5818/5819 — not replicated here).
    // The close engine is the authoritative assignment point: advisory lock + max() serialization
    // guarantees uniqueness per company even under concurrent closes.
    if (input.previewOnly !== true && !settlement.source_document_ref) {
      const nextRef = await allocateNextSettlementSourceDocumentRef(client as unknown as Queryable, opco);
      const refResult = await setSettlementSourceDocumentRef(client as unknown as Queryable, {
        operatingCompanyId: opco,
        settlementId,
        sourceDocumentRef: nextRef,
        actorUserId: actor.userId,
      });
      if (!refResult) throw new SettlementPayRunError("SETTLEMENT_NUMBER_ASSIGN_FAILED", `Could not stamp settlement number ${nextRef} on ${settlement.display_id ?? settlementId}`);
      settlement.source_document_ref = nextRef;
    }

    // Queue item 10 (G-05): every line carries its account, category and catalog item before the close reads them.
    // A preview writes nothing (categorizing changes no amount, so the preview's numbers are the same).
    if (input.previewOnly !== true) await categorizeSettlementLines(client as never, { settlementId, operatingCompanyId: opco });
    // ENG-01 (443.322): a load_bookended settlement whose trip is closed (trip_closed_at IS NOT NULL)
    // but status is still 'open' (status was not yet flipped to 'closed' because the trigger now
    // refuses closed-without-posted_at) is postable here; the UPDATE below will set status='closed'
    // together with posted_at in the same statement, satisfying the trigger.
    const tripClosedOpen =
      settlement.settlement_model === "load_bookended" &&
      settlement.status === "open" &&
      settlement.trip_closed_at != null;
    if (settlement.locked_at == null && !POSTABLE_STATUSES.has(settlement.status) && !tripClosedOpen) {
      throw new SettlementPayRunError(
        "SETTLEMENT_NOT_POSTABLE",
        `Settlement ${settlement.display_id ?? settlement.id} is not finalized/locked (status=${settlement.status})`
      );
    }

    // ROUND 443.292-F — refuse a settlement with zero active settlement lines. An empty shell
    // (never seeded, or all lines voided) must be voided, never closed. The tour-close route's
    // hard-blocker (buildTourReadout ready check) prevents reaching here from the UI, but the
    // engine enforces it unconditionally as the authoritative backstop.
    // Rows 24 (R217): a line is live only when active AND not voided — the ONE shared rule (activeSettlementLine,
    // live-document-predicates.sql.ts). A settlement whose every line was voided but left is_active = true is EMPTY and is refused.
    const liveLineCount = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM driver_finance.settlement_lines sl
         JOIN driver_finance.driver_settlements s_live ON s_live.id = sl.settlement_id AND s_live.operating_company_id = sl.operating_company_id
        WHERE sl.settlement_id = $1::uuid AND sl.operating_company_id = $2::uuid AND ${activeSettlementLine("sl", "s_live")}`,
      [settlementId, opco]
    );
    if (Number(liveLineCount.rows[0]?.n ?? 0) === 0) {
      // LEAD 443.339 — owner's closed ruling (2026-09-28): a driver on WEEKLY SALARY (Rafael, local) is not paid per load;
      // his load-bookended settlement legitimately closes at $0.00 with zero lines and posts NO journal entry. The salaried
      // signal is the SAME one the line check below and verify-no-empty-zero-settlement use (Lead 443.36): every load linked
      // to the settlement carries the 0-rate "Salaried" override (isSalariedZeroRateOverride). Closed and posted together
      // (tg_settlement_close_requires_posting), pay_method 'weekly_salary', audited. Any other empty settlement is refused.
      const salariedOnly = (await client.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM mdata.loads l WHERE l.presettlement_link_id = $1::uuid AND l.operating_company_id = $2::uuid)
            AND NOT EXISTS (SELECT 1 FROM mdata.loads l WHERE l.presettlement_link_id = $1::uuid AND l.operating_company_id = $2::uuid
                              AND NOT (l.driver_pay_rate_per_mile = 0
                                       AND l.driver_pay_rate_override_reason ~* '^(salaried|local driver — weekly salary)')) AS ok`,
        [settlementId, opco]
      )).rows[0]?.ok === true;
      if (salariedOnly && input.previewOnly !== true) {
        await client.query(
          `UPDATE driver_finance.driver_settlements
              SET posted_at = COALESCE(posted_at, now()), posted_by_user_id = COALESCE(posted_by_user_id, $3::uuid),
                  status = CASE WHEN status = 'open' THEN 'closed' ELSE status END,
                  gross_pay = 0, deductions_total = 0, reimbursements_total = 0, net_pay = 0,
                  pay_method = COALESCE(pay_method, 'weekly_salary')
            WHERE id = $1::uuid AND operating_company_id = $2::uuid`,
          [settlementId, opco, actor.userId]
        );
        await appendCrudAudit(client as never, actor.userId, "driver_finance.settlement.closed_weekly_salary_zero", {
          settlement_id: settlementId, driver_id: settlement.driver_id, operating_company_id: opco,
        });
        if (settlement.settlement_model === "load_bookended") {
          await closeCompanySettlementAlongsideDriverSettlement(client, { operatingCompanyId: opco, driverSettlementId: settlementId, actorUserId: actor.userId });
        }
        return {
          result: "posted" as const,
          posting_enabled: true,
          settlement_id: settlementId,
          journal_entry_id: null,
          payrun_gl_run_id: null,
          breakdown: {
            gross_cents: 0, reimbursements_cents: 0, detention_pay_cents: 0, deductions_cents: 0, chargebacks_cents: 0,
            advance_recoveries_cents: 0, escrow_contribution_cents: 0, escrow_balance_before_cents: 0, net_cents: 0,
          },
          recovered_advance_ids: [],
          je_preview: [],
          disbursement: { recorded: false, payment_method_id: null, payment_method_name: "weekly_salary" },
          trip_close_stamp: null,
        };
      }
      throw new SettlementPayRunError(
        "SETTLEMENT_HAS_NO_LIVE_LINES",
        `Settlement ${settlement.display_id ?? settlement.id} has no active settlement lines — void it instead of closing`
      );
    }

    // ROUND 16.24 item 3 — a settlement that never actually ran a load (never touched the Laredo
    // yard) must never post a real JE, regardless of what its stored gross_pay/net_pay columns say.
    // Checked directly against settlement_lines' own load_id (the same real-load-membership signal
    // buildCompanySettlementReport/materializeSettlementLines already use), not the settlement's
    // own possibly-stale header figures — a $0 shell (e.g. a cancelled-load settlement) would
    // otherwise only be caught later by assertBalanced's generic "debits<=0" refusal, which never
    // names WHY. This fails closed with a clear, specific reason instead.
    const loadActivity = await client.query<{ n: string }>(
      `
        SELECT count(*)::text AS n
          FROM driver_finance.settlement_lines sl
         WHERE sl.settlement_id = $1::uuid
           AND sl.operating_company_id = $2::uuid
           AND sl.is_active = true
           AND sl.line_type IN ('earnings', 'deadhead_pay')
           AND sl.load_id IS NOT NULL
        UNION ALL
        -- Lead 443.36: a SALARIED driver's settlement has no per-load pay line by design; its loads, booked with the 0-rate
        -- "Salaried" override (isSalariedZeroRateOverride) and linked to this settlement, are its load activity.
        SELECT count(*)::text FROM mdata.loads l
         WHERE l.presettlement_link_id = $1::uuid AND l.operating_company_id = $2::uuid AND l.soft_deleted_at IS NULL
           AND l.driver_pay_rate_per_mile = 0 AND l.driver_pay_rate_override_reason ~* '^(salaried|local driver — weekly salary)'
      `,
      [settlementId, opco]
    );
    if (loadActivity.rows.reduce((t, r) => t + Number(r.n ?? 0), 0) === 0) {
      throw new SettlementPayRunError(
        "SETTLEMENT_HAS_NO_LOAD_ACTIVITY",
        `Settlement ${settlement.display_id ?? settlement.id} never touched the Laredo yard — no active earnings/deadhead_pay line carries a real load_id — refusing to post`
      );
    }

    // ACCT-F5697 — THE OTHER settlement GL poster. `settlement-bill-payment-posting.service.ts`'s
    // postSettlementBillPayment() independently claims driver_finance.driver_settlement_gl_runs and
    // posts Bill + BillPayment for the SAME settlement, with no awareness of payrun_gl_runs and no
    // awareness of this function. Both existed in prod at once: S-2026-0002 was posted by BOTH —
    // bill-payment on 2026-08-11 (Dr 6890 Cost of Labor $297.60 / Cr 1000 Bank $297.60, no escrow
    // withheld) and pay-run close on 2026-08-21 (Dr 6890 $297.60 / Cr Escrow $250.00 / Cr Bank $47.60)
    // — Cost of Labor booked twice ($595.20 for a $297.60 settlement) and the operating bank credited
    // $345.20 for a settlement whose real net was $47.60, while payment_state stayed 'unpaid' the
    // whole time (no cash actually moved). Mirrors the ACCT-F59 invoice↔revrec-latch interlock shape
    // exactly: neither poster is retired here (that is a bigger architecture call), each just refuses
    // when the OTHER has demonstrably already posted. "posted" alone is not proof (ACCT-F348 — a
    // claimed run can still have zero real bills if the poster crashed mid-way), so this checks for a
    // driver_settlement_gl_bills row that actually carries a bill_journal_entry_id, the same
    // completion signal ACCT-F348 itself uses.
    const otherPoster = await client.query<{ id: string }>(
      `
        SELECT r.id::text
          FROM driver_finance.driver_settlement_gl_runs r
         WHERE r.operating_company_id = $1::uuid
           AND r.settlement_id = $2::uuid
           AND r.status = 'posted'
           AND EXISTS (
             SELECT 1 FROM driver_finance.driver_settlement_gl_bills b
              WHERE b.run_id = r.id AND b.bill_journal_entry_id IS NOT NULL
           )
           -- 443.93: since ROUND 326 this pay-run close itself posts the per-load A/P chain and writes the run / bill
           -- anchors above. A settlement this close already claimed (payrun_gl_runs) is OURS — its retry must reach the
           -- idempotent existing-run path below, not be refused as "the other poster". The bill-payment poster never
           -- writes payrun_gl_runs, so its post (no claim here) is still refused.
           AND NOT EXISTS (
             SELECT 1 FROM driver_finance.payrun_gl_runs p
              WHERE p.operating_company_id = r.operating_company_id AND p.settlement_id = r.settlement_id
           )
         LIMIT 1
      `,
      [opco, settlementId]
    );
    if ((otherPoster.rowCount ?? 0) > 0) {
      throw new SettlementPayRunError(
        "SETTLEMENT_ALREADY_POSTED_BY_OTHER_POSTER",
        `Settlement ${settlement.display_id ?? settlement.id} was already posted by the bill-payment poster (driver_settlement_gl_runs ${otherPoster.rows[0]!.id}) — refusing to double-post via pay-run close`,
        { driver_settlement_gl_run_id: otherPoster.rows[0]!.id }
      );
    }

    // ── Compute each net term from a single authoritative source (no double counting). ────────────────
    const grossCents = dollarsToCents(settlement.gross_pay);
    const reimbursementsByType = await loadReimbursementsByType(client, opco, settlementId);
    const reimbursementsCents = Array.from(reimbursementsByType.values()).reduce((s, v) => s + v, 0);
    const detentionPayCents = await loadDetentionPayCents(client, opco, settlementId);
    const collectedDeductionIds: string[] = [];
    const deductionsByRoleLoad: Array<{ roleKey: string; loadId: string | null; cents: number }> = [];
    const deductionsByRole = await loadOtherDeductionsByRole(client, opco, settlementId, collectedDeductionIds, deductionsByRoleLoad);
    const deductionsCents = Array.from(deductionsByRole.values()).reduce((s, v) => s + v, 0);

    // ENG-01b (443.322, step 18781): settlement_lines deductions must equal driver_settlement_deductions
    // total at close time. A mismatch means the DSD table is stale — P-0119 class: settlement_lines has
    // a deduction row that was never mirrored into driver_settlement_deductions, so the close would
    // silently post the wrong amount. Fail closed in non-preview mode only; preview still shows numbers.
    if (input.previewOnly !== true) {
      const linesDeductionRes = await client.query<{ total_cents: string }>(
        `SELECT COALESCE(SUM(ROUND(ABS(amount) * 100)::bigint), 0)::text AS total_cents
           FROM driver_finance.settlement_lines
          WHERE settlement_id = $1
            AND line_type = 'deduction'
            AND is_active = true
            AND ${notVoided()}`,
        [settlementId]
      );
      const linesDeductionCents = parseInt(linesDeductionRes.rows[0].total_cents, 10);
      if (linesDeductionCents !== deductionsCents) {
        throw new SettlementPayRunError(
          "DEDUCTIONS_LINES_MISMATCH",
          `Settlement ${settlement.display_id ?? settlementId}: driver_settlement_deductions total ` +
            `${deductionsCents}c ≠ settlement_lines deductions ${linesDeductionCents}c — ` +
            `reconcile the deduction rows before closing.`,
          { settlement_id: settlementId, deductions_cents: deductionsCents, lines_deduction_cents: linesDeductionCents }
        );
      }
    }

    const chargebacksCents = await loadChargebacksCents(client, opco, settlementId);

    const onlyAdvanceIds = input.onlyAdvanceIds ? new Set(input.onlyAdvanceIds) : null;
    const recoverable = (await loadRecoverableAdvances(client, opco, settlement.driver_id)).filter(
      (a) => onlyAdvanceIds == null || onlyAdvanceIds.has(a.id)
    );
    const advanceRecoveriesCents = recoverable.reduce((s, a) => s + a.amount_cents, 0);

    // GO-22 B7 — blocking, non-deferrable decision, but ONLY when the caller opts in via
    // requireLoanDecision (the interactive payrun-close route sets this; idempotent/system/test
    // callers do not, and see zero behavior change). A real close (not preview) with ANY
    // outstanding advance/loan and no decision attached is refused outright; the FE reads
    // details.recoverable_advances / total_recoverable_cents to render the modal with real
    // numbers, then re-calls with loanRecoveryDecision set. Preview never blocks — it needs to
    // succeed so the modal has numbers to show in the first place, and it always previews at the
    // full-recovery default (the standing policy) since no decision exists yet at preview time.
    if (input.requireLoanDecision && recoverable.length > 0 && input.previewOnly !== true && !input.loanRecoveryDecision) {
      throw new SettlementPayRunError(
        "OUTSTANDING_LOAN_DECISION_REQUIRED",
        `Settlement ${settlement.display_id ?? settlement.id} driver carries ${recoverable.length} outstanding advance/loan row(s) totaling ${advanceRecoveriesCents}c — pass loanRecoveryDecision to proceed. This decision cannot be deferred, skipped, or defaulted silently.`,
        {
          recoverable_advances: recoverable.map((a) => ({ id: a.id, display_id: a.display_id, amount_cents: a.amount_cents })),
          total_recoverable_cents: advanceRecoveriesCents,
        }
      );
    }
    const loanDecision = input.loanRecoveryDecision ?? null;
    // Applied-this-close amount: full total unless an explicit partial cap was chosen. Preview
    // (no decision yet) also reads as full — showing the standing default, not a guess.
    const appliedAdvanceRecoveryCents =
      loanDecision?.mode === "partial" && loanDecision.partial_cents != null
        ? Math.max(0, Math.min(advanceRecoveriesCents, Math.round(loanDecision.partial_cents)))
        : advanceRecoveriesCents;

    const escrowBalanceBeforeCents = await readDriverEscrowBalanceCents(client, opco, settlement.driver_id);
    // M.3 (owner order 2026-09-05, transferred CC-1 -> CC-3): a load_bookended settlement already
    // accrued its escrow PER LOAD during its open life (settlement-engine.ts's
    // appendEscrowContributionLineIfMissing, called at every book-time/add-load/close-anchor point,
    // each capped against the balance-so-far). Applying computeCappedEscrowContributionCents's flat
    // DEFAULT_ESCROW_PER_SETTLEMENT_CONTRIBUTION_CENTS on top here would double-charge the driver —
    // this settlement model contributes the SUM of what it already accrued, never a fresh flat
    // amount. The flat per-settlement path stays live, unchanged, for every OTHER settlement_model
    // (never deleted, per the order's own wording).
    const escrowContributionCents =
      settlement.settlement_model === "load_bookended"
        ? await loadAccruedEscrowContributionCents(client, settlementId)
        : computeCappedEscrowContributionCents({
            currentBalanceCents: escrowBalanceBeforeCents,
            standardPerSettlementContributionCents:
              input.standardEscrowContributionCents != null && input.standardEscrowContributionCents > 0
                ? Math.round(input.standardEscrowContributionCents)
                : DEFAULT_ESCROW_PER_SETTLEMENT_CONTRIBUTION_CENTS,
          });

    let netCents =
      grossCents +
      reimbursementsCents +
      detentionPayCents -
      deductionsCents -
      escrowContributionCents -
      appliedAdvanceRecoveryCents -
      chargebacksCents;

    const breakdown: PayRunNetBreakdown = {
      gross_cents: grossCents,
      reimbursements_cents: reimbursementsCents,
      detention_pay_cents: detentionPayCents,
      deductions_cents: deductionsCents,
      chargebacks_cents: chargebacksCents,
      advance_recoveries_cents: appliedAdvanceRecoveryCents,
      escrow_contribution_cents: escrowContributionCents,
      escrow_balance_before_cents: escrowBalanceBeforeCents,
      net_cents: netCents,
    };

    // ROUND 389.3 RULING 1 — a negative net is not refused: the driver OWES the company. Net pay floors at $0.00 and the
    // shortfall posts Dr 1257 driver_negative_settlement_receivable (by role) against the same entry, balanced or abort.
    const shortfallCents = netCents < 0 ? -netCents : 0;
    if (shortfallCents > 0) {
      netCents = 0;
      breakdown.net_cents = 0;
      (breakdown as unknown as Record<string, unknown>).negative_settlement_receivable_cents = shortfallCents;
    }
    const shortfallAccountId = shortfallCents > 0 ? await resolvePayRunRoleAccount(client, opco, "driver_negative_settlement_receivable") : null;
    if (shortfallCents > 0 && !shortfallAccountId) {
      throw new SettlementPayRunError(
        "NEGATIVE_SETTLEMENT_RECEIVABLE_UNBOUND",
        `Settlement ${settlement.display_id ?? settlementId} leaves the driver owing ${shortfallCents}c but no 'driver_negative_settlement_receivable' role binding exists`,
        breakdown as unknown as Record<string, unknown>
      );
    }

    // SET-05 — re-assert net-pay floor AFTER escrow + advance + chargeback subtraction.
    // Deduction-apply already floors at apply-time; later withholdings can still breach it.
    const resolvedMinNet = await resolveSettlementMinNet(client, settlement.driver_id, opco);
    const ov = input.overrideFloor ?? null;
    const ovPct =
      ov && ov.pct !== null && ov.pct !== undefined && Number.isFinite(Number(ov.pct))
        ? Math.min(100, Math.max(0, Number(ov.pct)))
        : null;
    const ovCents =
      ov && ov.cents !== null && ov.cents !== undefined && Number.isFinite(Number(ov.cents))
        ? Math.max(0, Math.round(Number(ov.cents)))
        : null;
    const floorPct = ovPct ?? resolvedMinNet.pct;
    const floorMinCents = ovCents ?? resolvedMinNet.cents;
    const floorCents = Math.max(Math.round((grossCents * floorPct) / 100), floorMinCents);
    // Owner-locked: never silently cap. Closing below the resolved floor requires an explicit override object; row 28:
    // it is confirmed through recordOverride below (a catalog reason_code, or an Owner / Accountant plain confirm) —
    // a typed sentence is never the reason.
    const hasExplicitOverride = ov != null;

    if (netCents < floorCents) {
      if (!hasExplicitOverride) {
        throw new SettlementPayRunError(
          "NET_PAY_FLOOR_BREACH",
          `Settlement ${settlement.display_id ?? settlementId} net ${netCents}c is below the ${floorPct}% / ${floorMinCents}c floor (${floorCents}c) after escrow/advance/chargeback — pass overrideFloor.reason to proceed`,
          {
            ...breakdown,
            floor_cents: floorCents,
            floor_pct: floorPct,
            floor_min_cents: floorMinCents,
            min_net_pct_source: resolvedMinNet.pctSource,
            min_net_cents_source: resolvedMinNet.centsSource,
          } as unknown as Record<string, unknown>
        );
      }
      const floorOverride = await confirmOverride(client as never, {
        context: "settlement",
        operatingCompanyId: opco,
        actor: { userId: actor.userId, role: String(actor.role ?? "") },
        reasonCode: ov?.reason_code ?? null,
        systemReason: ov?.reason ?? null,
        entityType: "driver_finance.driver_settlements",
        entityId: settlementId,
        before: { net_cents: netCents, floor_cents: floorCents },
        after: { floor_override_pct: ovPct, floor_override_cents: ovCents },
      });
      if (!floorOverride.ok) {
        throw new SettlementPayRunError("OVERRIDE_REFUSED", `Net-pay floor override refused: ${floorOverride.error}`, {
          status: floorOverride.status,
          error: floorOverride.error,
        });
      }
      const ovReason = floorOverride.text;
      await appendCrudAudit(
        client,
        actor.userId,
        "driver_finance.settlement.payrun_floor_override",
        {
          resource_type: "driver_finance.driver_settlements",
          resource_id: settlementId,
          operating_company_id: opco,
          driver_id: settlement.driver_id,
          net_cents: netCents,
          floor_cents: floorCents,
          floor_pct: floorPct,
          floor_min_cents: floorMinCents,
          override_pct: ovPct,
          override_cents: ovCents,
          override_reason: ovReason,
          override_reason_code: floorOverride.reason_code,
          min_net_pct_source: resolvedMinNet.pctSource,
          min_net_cents_source: resolvedMinNet.centsSource,
        },
        "warning",
        "SET-05-NETPAY-FLOOR-CLOSE"
      );
    }

    // R-162 Guard B (Lead order, 2026-09-25) — the computed net must equal the signed AlwaysTrack
    // document's own TOTAL DUE for this settlement, when a document is on file. Root cause this
    // guard exists for: AUTH-013 (Set B escrow reactivation) silently pushed 5805/5806/5808/5813/
    // 5814 and 13 more Set-B settlements $50/$25 off their signed documents with NOTHING at close
    // time to catch it — verify-alwaystrack-parity only runs as a separate CI/local gate, never at
    // the actual close call. This is the missing runtime backstop, checked against the SAME source
    // findGroundTruthDocument reads for verify-alwaystrack-parity's own DRIVER_NET dimension — never
    // a second parse of the signed PDF text. No document on file for this settlement (or the
    // document's driver side is missing) => nothing to compare against, proceed unchanged.
    const groundTruthDoc = settlement.source_document_ref ? findGroundTruthDocument(settlement.source_document_ref) : null;
    if (groundTruthDoc && groundTruthDoc.driver_net_cents != null && groundTruthDoc.driver_net_cents !== netCents) {
      throw new SettlementPayRunError(
        "NET_PAY_DOCUMENT_MISMATCH",
        `Settlement ${settlement.display_id ?? settlementId} (document ${settlement.source_document_ref}) computed net ${netCents}c does not equal the signed document's TOTAL DUE ${groundTruthDoc.driver_net_cents}c (delta ${netCents - groundTruthDoc.driver_net_cents}c) — refusing to close`,
        {
          ...breakdown,
          source_document_ref: settlement.source_document_ref,
          document_total_due_cents: groundTruthDoc.driver_net_cents,
          delta_cents: netCents - groundTruthDoc.driver_net_cents,
        } as unknown as Record<string, unknown>
      );
    }

    // ROUND 389.3 RULING 1, step 2 — RECOVER the driver's open negative-settlement receivable (1257, his lines carry
    // entity_type 'driver') from this settlement's positive net, capped so net pay never falls below the resolved floor
    // and never goes negative (which would mint a new shortfall). One engine: it credits 1257 as an application inside the
    // same settlement entry the advance / deduction recoveries use. Skipped when a signed document fixes this net.
    let negativeSettlementRecoveryCents = 0;
    const nsrAccountId = netCents > 0 && !groundTruthDoc ? await resolvePayRunRoleAccount(client, opco, "driver_negative_settlement_receivable") : null;
    if (nsrAccountId) {
      const open = Number((await client.query<{ n: string }>(
        `SELECT COALESCE(sum(CASE debit_or_credit WHEN 'debit' THEN amount_cents ELSE -amount_cents END), 0)::text AS n
           FROM accounting.journal_entry_postings
          WHERE operating_company_id = $1::uuid AND account_id = $2::uuid AND entity_type = 'driver' AND entity_uuid = $3::uuid`,
        [opco, nsrAccountId, settlement.driver_id]
      )).rows[0]?.n ?? 0);
      negativeSettlementRecoveryCents = Math.max(0, Math.min(open, netCents - Math.max(0, floorCents)));
      if (negativeSettlementRecoveryCents > 0) {
        netCents -= negativeSettlementRecoveryCents;
        breakdown.net_cents = netCents;
        (breakdown as unknown as Record<string, unknown>).negative_settlement_recovery_cents = negativeSettlementRecoveryCents;
      }
    }

    const label = `Settlement ${settlement.display_id ?? settlement.id}`;

    // ── Resolve the credit target accounts (missing => STOP, never guess). ────────────────────────────
    // #3109 repointed sibling posters to the CoA-roles resolver; pay-run close was the residual gap
    // (still read catalogs.account_role_bindings directly → DRIVER_PAY_ACCOUNT_MISSING after owner
    // designated roles on chart_of_accounts_roles only).
    const driverPayAccount = await resolvePayRunRoleAccount(client, opco, "driver_pay_expense");
    if (!driverPayAccount) {
      throw new SettlementPayRunError(
        "DRIVER_PAY_ACCOUNT_MISSING",
        "No active 'driver_pay_expense' CoA role designation (chart_of_accounts_roles)"
      );
    }

    const legs: PayRunJeLegPreview[] = [
      { account_id: driverPayAccount, debit_or_credit: "debit", amount_cents: grossCents, description: `${label} — driver pay (gross)` },
    ];

    if (reimbursementsByType.size > 0) {
      // Dr reimbursement_expense (per type) — mirrors settlement-posting.service.ts's own
      // reimbursement leg and lifts net pay by the same amount, matching the header net
      // (gross - deductions + reimbursements) this JE must reconcile to. ROW 0
      // REIMBURSEMENT-PER-TYPE-GL (owner ruling 2026-09-10): resolve the SHARED per-type account
      // for each type present, then fan out one leg PER DISTINCT ACCOUNT (types sharing an account,
      // e.g. toll/scale/parking all -> toll_scale_expense, collapse into one leg) — fuel/toll/
      // scale/parking/other each debit their own owner-mapped account; lumper (and any
      // undesignated type/company) still debits the original generic reimbursement_expense
      // account, matching this function's pre-existing behavior exactly. Fails CLOSED (never
      // silently drops the reimbursement from the JE) if even the fallback account is unresolved —
      // same failure this function already raised before this fix.
      // 443.203 R — per LINE by the one rule (stamped account, else item account, type map only when item-less), the
      // same accounts the A/P chain posts; the type-only grouping previewed an itemed Scale line on 5310 Lumper.
      const reimbursementsByAccount = new Map<string, number>();
      const previewTypeCache = new Map<string | null, string | null>();
      const previewByType = async (t: string | null) => {
        if (!previewTypeCache.has(t)) previewTypeCache.set(t, await resolveReimbursementExpenseAccount(client, opco, t));
        return previewTypeCache.get(t) ?? null;
      };
      for (const it of await loadReimbursementPayItems(client, opco, settlementId, previewByType)) {
        reimbursementsByAccount.set(it.accountId, (reimbursementsByAccount.get(it.accountId) ?? 0) + it.cents);
      }
      for (const [accountId, cents] of reimbursementsByAccount) {
        legs.push({ account_id: accountId, debit_or_credit: "debit", amount_cents: cents, description: `${label} — driver reimbursement` });
      }
    }

    if (detentionPayCents > 0) {
      // DWELL-01-D3 slice 2 — Dr detention_pay_expense, mirroring reimbursement_expense's shape exactly
      // (a single debit leg; the JE balances overall against the final net-cash credit leg below, not
      // against a paired credit here). Lifts net pay by the same amount, matching the NET formula term.
      const detentionAcct = await resolvePayRunRoleAccount(client, opco, "detention_pay_expense");
      if (!detentionAcct) {
        throw new SettlementPayRunError(
          "DETENTION_PAY_EXPENSE_ACCOUNT_MISSING",
          "No active 'detention_pay_expense' CoA role designation for settlement detention pay"
        );
      }
      legs.push({ account_id: detentionAcct, debit_or_credit: "debit", amount_cents: detentionPayCents, description: `${label} — driver detention pay` });
    }

    for (const [roleKey, cents] of deductionsByRole) {
      const acct = await resolvePayRunRoleAccount(client, opco, roleKey);
      if (!acct) {
        throw new SettlementPayRunError(
          "DEDUCTION_RECOVERY_ACCOUNT_MISSING",
          `No active '${roleKey}' CoA role designation for a settlement deduction bucket`,
          { role_key: roleKey }
        );
      }
      legs.push({ account_id: acct, debit_or_credit: "credit", amount_cents: cents, description: `${label} — ${roleKey} recovery` });
    }

    if (chargebacksCents > 0) {
      const cbAcct = await resolvePayRunRoleAccount(client, opco, "abandonment_chargeback_recovery");
      if (!cbAcct) {
        throw new SettlementPayRunError(
          "CHARGEBACK_RECOVERY_ACCOUNT_MISSING",
          "No active 'abandonment_chargeback_recovery' CoA role designation for settlement chargebacks"
        );
      }
      legs.push({ account_id: cbAcct, debit_or_credit: "credit", amount_cents: chargebacksCents, description: `${label} — abandonment chargeback recovery` });
    }

    if (appliedAdvanceRecoveryCents > 0) {
      // ROUND 394 RULING 1 — Cr the driver's OWN 1245 sub-account, the same account the disbursement
      // debited (bridge + advance_recovery role parent), never the shared role account itself.
      // appliedAdvanceRecoveryCents, not the full advanceRecoveriesCents total — a B7 partial
      // loan-recovery decision caps what THIS settlement actually clears; the remainder stays a
      // receivable and posts again at the next close.
      const advAcct = await resolveDriverAdvanceSubAccountOptional(client, opco, settlement.driver_id);
      if (!advAcct) {
        throw new SettlementPayRunError(
          "DRIVER_ADVANCE_ACCOUNT_MISSING",
          `Driver ${settlement.driver_id} has no own Cash-Advance sub-account under the advance_recovery parent (driver_finance.driver_advance_accounts)`
        );
      }
      legs.push({ account_id: advAcct, debit_or_credit: "credit", amount_cents: appliedAdvanceRecoveryCents, description: `${label} — cash-advance recovery` });
    }

    if (escrowContributionCents > 0) {
      // Cr the driver's OWN Damage-Claim escrow LIABILITY sub-account (I3; fail-loud Liability + not-Faro).
      const escrow = await resolveDriverEscrowLiabilityAccount(client, opco, settlement.driver_id);
      legs.push({
        account_id: escrow.accountId,
        debit_or_credit: "credit",
        amount_cents: escrowContributionCents,
        description: `${label} — escrow contribution (capped @ ${ESCROW_CAP_LABEL})`,
      });
    }

    // ── Net cash disbursement leg (chosen payment method's gl_account_id). Records-only downstream. ────
    // ROUND 326 (owner 2026-10-02): net pay is a bill payment from a REAL bank — the payment method's bank, else the
    // operating bank (Bank of America). Never a holding / clearing account; no method chosen is not a refusal.
    let paymentMethod: { id: string; name: string; glAccountId: string } | null = null;
    if (input.paymentMethodId) paymentMethod = await resolvePaymentMethod(client, opco, input.paymentMethodId);
    let payoutBankAccountId: string | null = null;
    if (negativeSettlementRecoveryCents > 0 && nsrAccountId) {
      legs.push({ account_id: nsrAccountId, debit_or_credit: "credit", amount_cents: negativeSettlementRecoveryCents, description: `${label} — negative settlement recovered`, entity_type: "driver", entity_uuid: settlement.driver_id } as never);
    }
    if (shortfallCents > 0 && shortfallAccountId) {
      legs.push({ account_id: shortfallAccountId, debit_or_credit: "debit", amount_cents: shortfallCents, description: `${label} — negative settlement: owed by the driver`, entity_type: "driver", entity_uuid: settlement.driver_id } as never);
    }
    if (netCents > 0 && input.leaveNetOpen) {
      // R12 — the net stays on A/P for the driver; no bank account is read or credited.
      const apOpen = await resolvePayRunRoleAccount(client, opco, "ap_control");
      if (!apOpen) throw new SettlementPayRunError("AP_ACCOUNT_MISSING" as PayRunCloseErrorCode, "No A/P control account (ap_control) designated");
      legs.push({
        account_id: apOpen,
        debit_or_credit: "credit",
        amount_cents: netCents,
        description: `${label} — net driver pay left open on Accounts Payable (paid when the owner matches it in Banking)`,
      });
    } else if (netCents > 0) {
      try {
        payoutBankAccountId = await resolvePayoutBankAccountId(client as never, opco, paymentMethod?.glAccountId ?? null);
      } catch (e) {
        throw new SettlementPayRunError("PAYOUT_BANK_MISSING", (e as Error).message);
      }
      const bankGl = (await client.query<{ gl: string }>(`SELECT ledger_account_id::text AS gl FROM banking.bank_accounts WHERE id = $1::uuid`, [payoutBankAccountId])).rows[0]?.gl;
      legs.push({
        account_id: bankGl ?? paymentMethod?.glAccountId ?? "",
        debit_or_credit: "credit",
        amount_cents: netCents,
        description: `${label} — net driver pay (bill payment from the bank)`,
      });
    }

    // Assert the preview balances (debits == credits) up front — mirrors createJournalEntry's guard.
    const debitTotal = legs.filter((l) => l.debit_or_credit === "debit").reduce((s, l) => s + l.amount_cents, 0);
    const creditTotal = legs.filter((l) => l.debit_or_credit === "credit").reduce((s, l) => s + l.amount_cents, 0);
    if (debitTotal !== creditTotal || debitTotal <= 0) {
      throw new SettlementPayRunError(
        "UNBALANCED_ENTRY",
        `Pay-run JE preview does not balance (debits=${debitTotal}, credits=${creditTotal})`,
        { debit_total: debitTotal, credit_total: creditTotal }
      );
    }

    // ── FLAG OFF → PREVIEW ONLY: return the computed net + balanced JE preview, write NOTHING. ─────────
    if (!flagOn) {
      return {
        result: "previewed" as const,
        posting_enabled: false,
        settlement_id: settlementId,
        journal_entry_id: null,
        payrun_gl_run_id: null,
        breakdown,
        recovered_advance_ids: recoverable.map((a) => a.id),
        je_preview: legs,
        disbursement: { recorded: false, payment_method_id: paymentMethod?.id ?? null, payment_method_name: paymentMethod?.name ?? null },
      };
    }

    // ── FLAG ON → POST. Idempotent DOUBLE-POST GUARD: claim the per-settlement pay-run GL-run anchor row
    //   FIRST (UNIQUE (operating_company_id, settlement_id), ON CONFLICT DO NOTHING). If the row already
    //   exists (rowCount 0), a prior pay-run close already posted the balanced JE for this settlement — SKIP
    //   posting entirely and return the already-posted run (never double-post, never double-recover). ──────
    const claim = await claimSettlementPayRunInClientTx(client, {
      operatingCompanyId: opco, settlementId, actorUserId: actor.userId,
    });
    if (!claim.claimed) {
      // Already posted by an earlier close — read back the existing run's JE and return it unchanged.
      const existing = { rows: [claim.run] };
      let trip_close_stamp: Awaited<ReturnType<typeof stampTripClosedForBookendedSettlement>> | null = null;
      if (settlement.settlement_model === "load_bookended" && !settlement.trip_closed_at) {
        trip_close_stamp = await stampTripClosedForBookendedSettlement(client, {
          settlementId,
          operatingCompanyId: opco,
          actorUserId: actor.userId,
        });
      }
      // ROUND 16.2 CLOSE-CREATES-COMPANY-SETTLEMENT (owner 2026-09-06 20:3xZ) — "one close, two
      // settlements" (25-TASK #4) was wired into the driver-PWA tour-close path but NOT into this
      // payrun-close path — the exact path SETL-CLOSE-POST-A's real --apply calls. Same rule as
      // tour-close.service.ts: whenever the driver settlement ends up closed (freshly stamped now,
      // or already closed from an earlier call), the company settlement must exist alongside it.
      // Idempotent (find-or-create by exact period, at-most-one-link junction) — safe to call on
      // every re-entry, never a second computation.
      if (settlement.settlement_model === "load_bookended" && (trip_close_stamp?.stamped || settlement.trip_closed_at)) {
        await closeCompanySettlementAlongsideDriverSettlement(client, {
          operatingCompanyId: opco,
          driverSettlementId: settlementId,
          actorUserId: actor.userId,
        });
      }
      return {
        result: "posted" as const,
        posting_enabled: true,
        settlement_id: settlementId,
        journal_entry_id: existing.rows[0]?.journal_entry_id ?? null,
        payrun_gl_run_id: existing.rows[0]?.id ?? null,
        breakdown,
        recovered_advance_ids: [],
        je_preview: legs,
        disbursement: { recorded: false, payment_method_id: paymentMethod?.id ?? null, payment_method_name: paymentMethod?.name ?? null },
        trip_close_stamp,
      };
    }
    const payrunRunId = claim.run.id;

    // GO-22 B7 — recover oldest-first, capped at appliedAdvanceRecoveryCents (the loan decision's
    // choice, or the full total by default). A row fully covered by the remaining cap is closed
    // out exactly as before (recovered_in_settlement_id set, IDEMPOTENT: never double-recover). A
    // row only PARTIALLY covered keeps recovered_in_settlement_id NULL and instead has its
    // outstanding_balance reduced by what this close actually took — the remainder is still owed
    // and loadRecoverableAdvances will surface it again at the next settlement close, where B7's
    // gate asks again. Full-mode (the common/default case) recovers every row completely, so this
    // loop's behavior for that path is byte-identical to before this change.
    const recoveredIds: string[] = [];
    let remainingRecoveryCapCents = appliedAdvanceRecoveryCents;
    const recoverySnapshots: Array<{ id: string; liability_id: string | null; recovered_cents: number }> = [];
    for (const adv of recoverable) {
      if (remainingRecoveryCapCents <= 0) break;
      const takeCents = Math.min(remainingRecoveryCapCents, adv.amount_cents);
      if (takeCents >= adv.amount_cents) {
        const upd = await client.query(
          `
            UPDATE driver_finance.driver_advances
               SET recovered_in_settlement_id = $2::uuid, status = 'recovered', outstanding_balance = 0, updated_at = now()
             WHERE id = $1::uuid AND operating_company_id = $3::uuid
               AND recovered_in_settlement_id IS NULL      -- IDEMPOTENT: never double-recover
          `,
          [adv.id, settlementId, opco]
        );
        if ((upd.rowCount ?? 0) > 0) {
          recoveredIds.push(adv.id);
          recoverySnapshots.push({ id: adv.id, liability_id: adv.liability_id, recovered_cents: takeCents });
        }
        // LIABILITY-BALANCE-SYNC-AT-CLOSE (item 6, this pass): driver_finance.driver_liabilities is
        // the GL-facing liability record created alongside this advance at disbursement
        // (cash-advance-create.ts createDriverCashAdvanceCore), but until now nothing here ever
        // updated it when the advance was actually recovered through a settlement close — only
        // driver_advances.outstanding_balance moved, leaving driver_liabilities frozen at its
        // original balance forever, even after full recovery. That gap is what made
        // CASH-ADV-F9930's paid_to_date-based reversal guard (fixed separately) blind to the real
        // recovery path: a fully-recovered advance would still show paid_to_date=0 and could be
        // wrongly reversed. Full recovery here (this branch) means the liability is fully paid.
        if (adv.liability_id) {
          await client.query(
            `
              UPDATE driver_finance.driver_liabilities
                 SET current_balance = 0, paid_to_date = original_amount, updated_at = now()
               WHERE id = $1::uuid AND operating_company_id = $2::uuid
            `,
            [adv.liability_id, opco]
          );
        }
      } else {
        const remainingBalanceCents = adv.amount_cents - takeCents;
        const upd = await client.query(
          `
            UPDATE driver_finance.driver_advances
               SET outstanding_balance = $2::numeric, updated_at = now()
             WHERE id = $1::uuid AND operating_company_id = $3::uuid
               AND recovered_in_settlement_id IS NULL      -- IDEMPOTENT: never re-take an already-closed row
          `,
          [adv.id, (remainingBalanceCents / 100).toFixed(2), opco]
        );
        if ((upd.rowCount ?? 0) > 0) {
          recoveredIds.push(adv.id);
          recoverySnapshots.push({ id: adv.id, liability_id: adv.liability_id, recovered_cents: takeCents });
        }
        // LIABILITY-BALANCE-SYNC-AT-CLOSE — partial recovery: current_balance mirrors the advance's
        // remaining outstanding_balance; paid_to_date is derived from original_amount so it always
        // reflects the true cumulative recovery across every close that has touched this liability,
        // not just this one (a liability can be partially recovered across several settlements).
        if (adv.liability_id) {
          await client.query(
            `
              UPDATE driver_finance.driver_liabilities
                 SET current_balance = $2::numeric,
                     paid_to_date = original_amount - $2::numeric,
                     updated_at = now()
               WHERE id = $1::uuid AND operating_company_id = $3::uuid
            `,
            [adv.liability_id, (remainingBalanceCents / 100).toFixed(2), opco]
          );
        }
      }
      remainingRecoveryCapCents -= takeCents;
    }

    if (recoverable.length > 0) {
      await appendCrudAudit(
        client,
        actor.userId,
        "driver_finance.settlement.loan_recovery_decision",
        {
          settlement_id: settlementId,
          driver_id: settlement.driver_id,
          decided_by_user_id: loanDecision?.decided_by_user_id ?? actor.userId,
          mode: loanDecision?.mode ?? "full",
          reason: loanDecision?.reason ?? null,
          total_outstanding_cents: advanceRecoveriesCents,
          applied_this_close_cents: appliedAdvanceRecoveryCents,
          rolled_forward_cents: advanceRecoveriesCents - appliedAdvanceRecoveryCents,
        },
        "info",
        "GO-22-B7"
      );
    }

    // Escrow contribution → escrow ledger 'hold' + refreshed running balance (never a release). Best-effort
    // upsert of the per-driver escrow_balances summary so the next pay-run reads the new running balance.
    if (escrowContributionCents > 0) {
      await recordEscrowContribution(client, {
        operatingCompanyId: opco,
        driverId: settlement.driver_id,
        settlementId,
        loadId: settlement.first_load_id ?? null,
        amountCents: escrowContributionCents,
        balanceBeforeCents: escrowBalanceBeforeCents,
        label,
      });
    }

    // ACCT-F5652 — closeSettlementPayRun runs its ENTIRE body inside one caller-owned transaction on
    // `client` (this connection), already holding `FOR UPDATE` locks (loadSettlement,
    // loadRecoverableAdvances) and an uncommitted `payrun_gl_runs` idempotency claim + driver_advances
    // recovery stamps. Calling `createJournalEntry` without a client previously opened a SECOND,
    // independent connection that BEGINs, inserts, and COMMITs the JE on its own — a permanently-posted
    // JE that survives even if THIS connection later rolls back (any failure in the escrow posting,
    // disbursement recording, or audit insert below undoes the payrun_gl_runs claim, but not the
    // already-committed JE). Because the idempotency claim rolls back with this connection, a natural
    // retry after such a failure would find no existing run and post a SECOND balanced JE for the same
    // settlement — an unguarded double-post. Fixed the same way ACCT-F5643/F5644/F5645/F5651 fixed this
    // exact non-atomic-second-connection class elsewhere in this codebase: post on THIS connection via
    // `client` + `suppressSideEffects`, then explicitly run the JE's QBO sync-job/push side effects AFTER
    // this transaction commits (mirroring factoring-posting/poster.service.ts's own funding-path pattern).
    // ROUND 326 queue items 2–5 (CC-1, owner rulings 2026-10-02) — the pay-run posts as the per-load A/P chain, on
    // THIS transaction: one A/P bill per load numbered as the load (driver as vendor), advances applied to their own
    // load's bill, deductions / chargebacks / escrow applied as non-cash bill payments with one application JE, net
    // pay as a bill payment from the bank. The former single clearing JE (Cr 2170 Driver Net-Pay Clearing) is retired
    // — unreachable — per the competing-engine order (docs/bus/00-OWNER-LAW-2026-10-02-BUILD-ONLY-COMPETING-ENGINE-AUDIT.md).
    const reimbAccountCache = new Map<string | null, string | null>();
    const payItems = await loadSettlementPayItems(client, opco, settlementId, {
      driverPay: driverPayAccount,
      detention: await resolvePayRunRoleAccount(client, opco, "detention_pay_expense"),
      reimbursementByType: async (t) => {
        if (!reimbAccountCache.has(t)) reimbAccountCache.set(t, await resolveReimbursementExpenseAccount(client, opco, t));
        return reimbAccountCache.get(t) ?? null;
      },
    });
    const sumKind = (k: ApChainPayItem["kind"]) => payItems.filter((i) => i.kind === k).reduce((acc, i) => acc + i.cents, 0);
    if (sumKind("reimbursement") !== reimbursementsCents || sumKind("detention_pay") !== detentionPayCents) {
      throw new SettlementPayRunError("PAY_ITEMS_DO_NOT_TIE", `${label}: reimbursement / detention lines do not tie to the pay-run figures`, {
        reimbursements_lines_cents: sumKind("reimbursement"), reimbursements_cents: reimbursementsCents,
        detention_lines_cents: sumKind("detention_pay"), detention_cents: detentionPayCents,
      });
    }
    const applications: ApChainApplication[] = [];
    if (recoverySnapshots.length) {
      const own = await resolveDriverAdvanceSubAccountOptional(client, opco, settlement.driver_id);
      if (!own) throw new SettlementPayRunError("DRIVER_ADVANCE_ACCOUNT_MISSING", `Driver ${settlement.driver_id} has no Cash-Advance account (driver_advance_accounts) to apply the advance against`);
      const links = await client.query<{ id: string; load_id: string | null }>(
        `SELECT a.id::text, COALESCE(a.load_id, db.load_id)::text AS load_id FROM driver_finance.driver_advances a
           LEFT JOIN driver_finance.driver_bills db ON db.id = a.linked_driver_bill_id
          WHERE a.id = ANY($1::uuid[]) AND a.operating_company_id = $2::uuid`,
        [recoverySnapshots.map((r) => r.id), opco]
      );
      const loadOf = new Map(links.rows.map((r) => [r.id, r.load_id]));
      for (const r of recoverySnapshots) applications.push({ kind: "advance", cents: r.recovered_cents, accountId: own, advanceId: r.id, preferredLoadId: loadOf.get(r.id) ?? null, description: "cash advance applied" });
    }
    // D5 — one application per (role, load): a deduction is applied to its own load's bill (preferredLoadId).
    for (const { roleKey, loadId, cents } of deductionsByRoleLoad) {
      const acct = await resolvePayRunRoleAccount(client, opco, roleKey);
      if (!acct) throw new SettlementPayRunError("DEDUCTION_RECOVERY_ACCOUNT_MISSING", `No active '${roleKey}' CoA role designation for a settlement deduction bucket`, { role_key: roleKey });
      applications.push({ kind: "deduction", cents, accountId: acct, preferredLoadId: loadId, description: `${roleKey.replace(/_/g, " ")}` });
    }
    if (negativeSettlementRecoveryCents > 0 && nsrAccountId) {
      applications.push({ kind: "deduction", cents: negativeSettlementRecoveryCents, accountId: nsrAccountId, description: "negative settlement recovered", entityDriverId: settlement.driver_id });
    }
    if (chargebacksCents > 0) {
      const cbAcct = await resolvePayRunRoleAccount(client, opco, "abandonment_chargeback_recovery");
      if (!cbAcct) throw new SettlementPayRunError("CHARGEBACK_RECOVERY_ACCOUNT_MISSING", "No active 'abandonment_chargeback_recovery' CoA role designation for settlement chargebacks");
      applications.push({ kind: "chargeback", cents: chargebacksCents, accountId: cbAcct, description: "abandonment chargeback" });
    }
    if (escrowContributionCents > 0) {
      const escrow = await resolveDriverEscrowLiabilityAccount(client, opco, settlement.driver_id);
      // D5 — escrow accrued per load (escrow_contribution lines carry their load) is applied to that load's bill when the
      // lines tie to the contribution exactly; otherwise one application as before.
      const perLoad = (await client.query<{ load_id: string | null; cents: string }>(
        `SELECT sl.load_id::text AS load_id, SUM(round(abs(sl.amount) * 100))::bigint::text AS cents
           FROM driver_finance.settlement_lines sl
          WHERE sl.settlement_id = $1::uuid AND sl.line_type = 'escrow_contribution' AND sl.is_active = true AND sl.voided_at IS NULL
          GROUP BY sl.load_id`,
        [settlementId]
      )).rows;
      const perLoadTotal = perLoad.reduce((n, r) => n + Number(r.cents), 0);
      if (perLoad.length > 1 && perLoadTotal === escrowContributionCents) {
        for (const r of perLoad) applications.push({ kind: "escrow", cents: Number(r.cents), accountId: escrow.accountId, preferredLoadId: r.load_id, description: `escrow contribution (capped @ ${ESCROW_CAP_LABEL})` });
      } else {
        applications.push({ kind: "escrow", cents: escrowContributionCents, accountId: escrow.accountId, description: `escrow contribution (capped @ ${ESCROW_CAP_LABEL})` });
      }
    }
    let chain: Awaited<ReturnType<typeof postSettlementApChainInClientTx>>;
    try {
      chain = await postSettlementApChainInClientTx(client as never, {
        operatingCompanyId: opco,
        settlementId,
        driverId: settlement.driver_id,
        label,
        billDate: settlement.period_end,
        actorUserId: actor.userId,
        driverPayAccountId: driverPayAccount,
        grossCents,
        payItems,
        applications,
        netCents,
        shortfallCents,
        shortfallAccountId,
        payoutBankAccountId,
        paymentReference: input.paymentReference ?? null,
        leaveNetOpen: input.leaveNetOpen === true,
      });
    } catch (e) {
      if (e instanceof SettlementApChainError) throw new SettlementPayRunError(e.code as PayRunCloseErrorCode, e.message, e.details);
      throw e;
    }
    const je = { id: chain.application_journal_entry_id ?? chain.bills.find((b) => b.bill_journal_entry_id)?.bill_journal_entry_id ?? "" };
    await client.query(
      `UPDATE driver_finance.payrun_gl_runs SET journal_entry_id = NULLIF($3, '')::uuid
        WHERE id = $1::uuid AND operating_company_id = $2::uuid`,
      [payrunRunId, opco, je.id]
    );

    // SETL-POST-01 (lead ROUND 13, 2026-09-06): migration 202607520000 added driver_settlements.
    // posted_at/posted_by_user_id anticipating this exact stamp ("posted_at <- post UPDATE (now())")
    // but the write never landed in either live poster — a settlement genuinely posted through THIS
    // path still read posted_at IS NULL forever. COALESCE guards a re-entrant call (the idempotency
    // claim above already prevents a double-post; this only protects against overwriting a real
    // timestamp if this branch is ever reached twice for the same run).
    // ENG-01 (443.322): status='closed' is set here, in the same UPDATE that stamps posted_at,
    // satisfying migration 202616230800's trigger for non-load-bookended models. For load_bookended
    // settlements this close is the second step after stampTripClosedForBookendedSettlement (which
    // no longer sets status='closed' itself — it leaves status='open'); this UPDATE flips it atomically.
    await client.query(
      // ROUND 443 (prod-fork e2e): record HOW the net was paid — nothing ever wrote pay_method, so the feed gate's
      // settlement.header_complete failed every closed settlement. Owner ROUND 326: net pay is a bill payment from a
      // real bank — the chosen payment method's bank, else the operating bank; no method chosen is not a refusal.
      // SETL-HEADER-05-PAYRUN (Row 82/86, 2026-11-13): mirror the same COALESCE that
      // settlement-bill-payment-posting.service.ts SETL-HEADER-05 writes — the payrun-close path
      // creates accounting bills via the AP chain but never stamped the header backlink. $5 is the
      // first accounting_bill_id from the AP chain (NULL for salaried-zero settlements with no bills).
      `UPDATE driver_finance.driver_settlements
          SET posted_at = COALESCE(posted_at, now()), posted_by_user_id = COALESCE(posted_by_user_id, $3::uuid),
              status = CASE WHEN status = 'open' THEN 'closed' ELSE status END,
              pay_method = COALESCE(pay_method, $4),
              accounting_bill_id = COALESCE(accounting_bill_id, $5::uuid)
        WHERE id = $1::uuid AND operating_company_id = $2::uuid`,
      [settlementId, opco, actor.userId, input.leaveNetOpen ? (netCents > 0 ? "open_ap_unpaid" : "no_net_pay") : paymentMethod?.name ?? (netCents > 0 ? "bank_bill_payment" : "no_net_pay"), chain.bills[0]?.accounting_bill_id ?? null]
    );

    // Lead ROUND 330.6 ruling 1: a settlement re-posted against loads of a REVERSED settlement links to it both ways
    // (predecessor / successor). The reversed settlement's bill numbers are never reused — the chain refuses a live
    // duplicate and the reversed bills keep theirs — so the link is how the screen explains two bills for one load.
    const predecessor = await client.query<{ id: string }>(
      `SELECT p.id::text
         FROM driver_finance.driver_settlements p
        WHERE p.operating_company_id = $1::uuid AND p.driver_id = $3::uuid AND p.id <> $2::uuid
          AND p.status = 'cancelled' AND p.reversed_at IS NOT NULL AND p.successor_settlement_id IS NULL
          AND EXISTS (
            SELECT 1 FROM driver_finance.driver_settlement_gl_bills pb
             JOIN driver_finance.driver_settlement_gl_bills nb ON nb.load_id = pb.load_id AND nb.settlement_id = $2::uuid
            WHERE pb.settlement_id = p.id
          )
        ORDER BY p.reversed_at DESC
        LIMIT 1`,
      [opco, settlementId, settlement.driver_id]
    );
    if (predecessor.rows[0]) {
      await client.query(
        `UPDATE driver_finance.driver_settlements SET predecessor_settlement_id = $3::uuid, updated_at = now()
          WHERE id = $1::uuid AND operating_company_id = $2::uuid AND predecessor_settlement_id IS NULL`,
        [settlementId, opco, predecessor.rows[0].id]
      );
      await client.query(
        `UPDATE driver_finance.driver_settlements SET successor_settlement_id = $3::uuid, updated_at = now()
          WHERE id = $1::uuid AND operating_company_id = $2::uuid AND successor_settlement_id IS NULL`,
        [predecessor.rows[0].id, opco, settlementId]
      );
    }

    // ROUND 297 driver-profile audit (CC-1): the deductions this close just COLLECTED (applied to the load bills as
    // non-cash bill payments in the chain above) are no longer owed — they read 'applied' with nothing remaining.
    // Before, apply-time only stamped applied_to_settlement_id, so every collected deduction read 'pending' at its full
    // amount forever (all 67 on prod; 45 already on closed settlements). The settlement reverser
    // (restoreSettlementDeductionsInClientTx) returns them to 'pending' with the full amount.
    if (collectedDeductionIds.length) {
      const stamped = await client.query<{ id: string }>(
        `UPDATE driver_finance.driver_settlement_deductions
            SET status = 'applied', remaining_balance_cents = 0, updated_at = now()
          WHERE operating_company_id = $1::uuid AND applied_to_settlement_id = $2::uuid
            AND id = ANY($3::uuid[]) AND voided_at IS NULL
          RETURNING id::text`,
        [opco, settlementId, collectedDeductionIds]
      );
      if (stamped.rows.length !== collectedDeductionIds.length) {
        throw new SettlementPayRunError("DEDUCTION_STATE_TRANSITION_FAILED", `${label}: ${stamped.rows.length} of ${collectedDeductionIds.length} collected deductions could be marked applied`);
      }
    }

    // ACCT-F26307 — same gap as SETL-POST-01 immediately above, on the header's MONEY fields this
    // time: this function computes grossCents/deductionsCents(+escrow+advance+chargeback)/
    // reimbursementsCents(+detentionPayCents)/netCents and posts a JE that is BY CONSTRUCTION
    // correct (the JE's own postings ARE these numbers), but never wrote any of them back onto
    // driver_finance.driver_settlements — the fields the driver statement, every report, and the
    // owner's own live reads actually show. Measured live 2026-09-13 USMCA: settlements 5772/5801/
    // 5802/5803 all posted a fully correct, penny-exact-to-the-signed-document JE through this exact
    // path and then sat at net_pay=0.00 (or a stale value) on the header forever — a reader had no
    // way to tell "posted correctly, header never synced" apart from "never posted; broken." This is
    // the SAME root cause pattern ACCT-F26307 in settlement-bill-payment-posting.service.ts fixes for
    // the sibling canonical Bill+BillPayment poster. Unconditional overwrite is correct here for the
    // identical reason: these fields are not owner-entered facts, they are exactly what this
    // transaction just computed and is about to (or already did) make true on the ledger.
    // detentionPayCents folds into reimbursements_total (no separate header column exists for it,
    // and it is a debit-side addition to net exactly like a reimbursement) so a settlement that pays
    // detention still satisfies the header's own net = gross - deductions + reimbursements identity.
    await client.query(
      `UPDATE driver_finance.driver_settlements
          SET gross_pay = $2::numeric, deductions_total = $3::numeric, reimbursements_total = $4::numeric,
              net_pay = $5::numeric, updated_at = now()
        WHERE id = $1::uuid AND operating_company_id = $6::uuid`,
      [
        settlementId,
        (grossCents / 100).toFixed(2),
        ((deductionsCents + escrowContributionCents + appliedAdvanceRecoveryCents + chargebacksCents) / 100).toFixed(2),
        ((reimbursementsCents + detentionPayCents) / 100).toFixed(2),
        (netCents / 100).toFixed(2),
        opco,
      ]
    );

    // ACCT-R-01: keep accounting.escrow_accounts.balance_cents (the GL-linked liability balance
    // releaseDriverEscrowSeparation() trusts) in sync with the driver_finance.escrow_balances /
    // escrow_ledger contribution just recorded above. The JE leg already credited the driver's escrow
    // liability sub-account (resolveDriverEscrowLiabilityAccount, above) — this does NOT post a second
    // JE, it only appends the accounting.escrow_postings audit row so the existing DB trigger
    // (accounting.apply_escrow_posting_delta, migration 0234) applies the balance delta.
    if (escrowContributionCents > 0) {
      // ACCT-F11093 (row 22): escrow is per load. A load_bookended contribution IS the sum of its per-load
      // escrow_contribution lines, so the posting carries that split (load + source line + cents); its document date is
      // the composite JE's entry_date (the settlement period end), stamped by recordEscrowPostingOnly. A split that does
      // not tie, or a line with no load, refuses the close by name — never a posting the register cannot place on a load.
      let escrowLoads: EscrowPostingLoadSplit[] | null = null;
      if (settlement.settlement_model === "load_bookended") {
        const split = await loadSettlementEscrowLoadSplit(client, opco, settlementId);
        if (split.lines_without_load > 0 || split.total_cents !== escrowContributionCents) {
          throw new SettlementPayRunError(
            "ESCROW_CONTRIBUTION_NOT_PER_LOAD",
            `${label}: escrow contribution ${escrowContributionCents} cents does not split onto its loads ` +
              `(${split.lines_without_load} escrow line(s) with no load; lines total ${split.total_cents} cents)`
          );
        }
        escrowLoads = split.loads;
      }
      await recordEscrowPostingOnly(client, {
        operating_company_id: opco,
        driver_id: settlement.driver_id,
        posting_type: "deposit",
        amount_cents: escrowContributionCents,
        source_type: "driver_settlement",
        source_id: settlementId,
        note: `${label} — escrow contribution (capped @ ${ESCROW_CAP_LABEL})`,
        posted_by_user_id: actor.userId,
        linked_journal_entry_id: je.id,
        loads: escrowLoads,
      });
    }

    // Records-only disbursement: stamp the chosen method + reference + both-way bank-txn link. No money moves.
    let disbursementRecorded = false;
    if (paymentMethod) {
      disbursementRecorded = await recordSettlementDisbursement(client, {
        operatingCompanyId: opco,
        settlementId,
        paymentMethodName: paymentMethod.name,
        paymentReference: input.paymentReference ?? null,
        bankTxnId: input.bankTxnId ?? null,
      });
    }

    await appendCrudAudit(
      client as never,
      actor.userId,
      "driver_finance.settlement.payrun_closed",
      {
        resource_type: "driver_finance.driver_settlements",
        resource_id: settlementId,
        operating_company_id: opco,
        driver_id: settlement.driver_id,
        journal_entry_id: je.id,
        ...breakdown,
        recovered_advance_ids: recoveredIds,
        recovery_snapshots: recoverySnapshots,
        payment_method_id: paymentMethod?.id ?? null,
      },
      "info",
      "SETTLEMENT-PAYRUN-CLOSE"
    );

    let trip_close_stamp: Awaited<ReturnType<typeof stampTripClosedForBookendedSettlement>> | null = null;
    if (settlement.settlement_model === "load_bookended" && !settlement.trip_closed_at) {
      trip_close_stamp = await stampTripClosedForBookendedSettlement(client, {
        settlementId,
        operatingCompanyId: opco,
        actorUserId: actor.userId,
      });
    }
    // ROUND 16.2 CLOSE-CREATES-COMPANY-SETTLEMENT — same rule as the idempotent-reentry branch
    // above: whenever the driver settlement ends up closed, the company settlement must exist
    // alongside it, in this SAME transaction (a failure here rolls back the whole payrun close).
    if (settlement.settlement_model === "load_bookended" && (trip_close_stamp?.stamped || settlement.trip_closed_at)) {
      await closeCompanySettlementAlongsideDriverSettlement(client, {
        operatingCompanyId: opco,
        driverSettlementId: settlementId,
        actorUserId: actor.userId,
      });
    }

    return {
      result: "posted" as const,
      posting_enabled: true,
      settlement_id: settlementId,
      journal_entry_id: je.id,
      payrun_gl_run_id: payrunRunId,
      breakdown,
      recovered_advance_ids: recoveredIds,
      je_preview: legs,
      disbursement: { recorded: disbursementRecorded, payment_method_id: paymentMethod?.id ?? null, payment_method_name: paymentMethod?.name ?? null },
      trip_close_stamp,
      ap_chain: chain,
    };
  };
  const scopedResult = transaction ? await execute(transaction.client) : await scoped(actor, opco, execute);

  // ACCT-F5652 — run the freshly-posted JE's QBO sync-job/push side effects only now, AFTER the
  // transaction above has committed, so a rolled-back JE (this branch never ran) never leaves a sync
  // job or QBO push artifact behind, and a JE that WAS committed always gets its side effects queued
  // exactly once. `__freshJeInput`/`__freshJeId` are only present on the fresh-post branch — every
  // early-return path (flag-off, preview, already-posted read-back) omits them, so a retry that hits
  // the idempotency claim never re-enqueues.
  const { __freshJeInput, __freshJeId, ...result } = scopedResult as SettlementPayRunResult & {
    __freshJeInput?: CreateJournalEntryInput;
    __freshJeId?: string;
  };
  if (__freshJeInput && __freshJeId && !transaction) {
    await enqueueJournalEntrySideEffects(__freshJeInput, __freshJeId, actor.userId);
  }

  return result;
}

/** Record the escrow contribution to the per-driver ledger ('hold') + refresh the running-balance summary. */
async function recordEscrowContribution(
  client: DbClient,
  args: {
    operatingCompanyId: string;
    driverId: string;
    settlementId: string;
    loadId: string | null;
    amountCents: number;
    balanceBeforeCents: number;
    label: string;
  }
): Promise<void> {
  const balanceId = await ensureEscrowBalanceRow(client as never, args.operatingCompanyId, args.driverId);
  // ENG-03: stamp settlement_id + load_id so every escrow hold is traceable to its source settlement and load.
  await client.query(
    `
      INSERT INTO driver_finance.escrow_ledger
        (operating_company_id, driver_id, escrow_balance_id, settlement_id, load_id, transaction_type, amount_cents, description)
      VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'hold', $6, $7)
    `,
    [args.operatingCompanyId, args.driverId, balanceId, args.settlementId, args.loadId ?? null, signedEscrowLedgerAmountCents("hold", args.amountCents), `${args.label} — escrow contribution (capped @ ${ESCROW_CAP_LABEL})`]
  );
}

/**
 * Records-only disbursement (reuse point 5): TMS RECORDS how the net was paid (the chosen payment method,
 * a reference, and a both-way bank-txn link) but NEVER moves money. Stamps payment metadata on the
 * settlement; leaves payment_state untouched (the actual bank movement/reconciliation is a separate step).
 * Returns whether a row was stamped.
 */
async function recordSettlementDisbursement(
  client: DbClient,
  args: {
    operatingCompanyId: string;
    settlementId: string;
    paymentMethodName: string;
    paymentReference: string | null;
    bankTxnId: string | null;
  }
): Promise<boolean> {
  // ACCT-F5657 — the bind array previously passed [operatingCompanyId, settlementId, ...] against a
  // SQL text expecting $1=id (the settlement's own uuid) and $2=operating_company_id — the exact
  // reverse order. A settlement id is never a valid operating_company_id (or vice versa), so `WHERE
  // id = $1 AND operating_company_id = $2` could never match any row: this was a PERMANENT, SILENT
  // no-op. payment_method/payment_bank_reference/paid_via_bank_txn_id were never written on any
  // pay-run close (posting flag ON or not), so the settlement's disbursement never linked to a bank
  // transaction and `disbursement.recorded` always reported false to the caller. Not a GL/debits-vs-
  // credits defect (the JE itself posts correctly on a separate table) — a linkage/audit-trail loss.
  const upd = await client.query(
    `
      UPDATE driver_finance.driver_settlements
         SET payment_method = $3,
             payment_bank_reference = COALESCE($4, payment_bank_reference),
             paid_via_bank_txn_id = COALESCE($5::uuid, paid_via_bank_txn_id),
             updated_at = now()
       WHERE id = $1::uuid AND operating_company_id = $2::uuid
    `,
    [args.settlementId, args.operatingCompanyId, args.paymentMethodName, args.paymentReference, args.bankTxnId]
  );
  return (upd.rowCount ?? 0) > 0;
}

/**
 * ROUND 137 (owner, direct, 2026-09-23) — USMCA-LOAD-BOOKENDED-SETTLEMENTS-NEVER-POST-GL fix.
 *
 * The load-bookended trip-close path (settlements-load-bookended.service.ts's
 * stampTripClosedForBookendedSettlement, called from tour-close.routes.ts and
 * tour-readout.routes.ts's office close-tour route) stamps status='closed'/trip_closed_at and
 * returns — it never posts the settlement's GL. Every OTHER path that reaches this point
 * (settlement-payrun-close.routes.ts, and this file's own internal calls at claimSettlementPayRun
 * time) goes through closeSettlementPayRun, which both stamps (idempotently, if not already
 * stamped) AND posts. The gap is specifically the two trip-close ROUTES that call the stamp
 * function directly and stop.
 *
 * closeSettlementPayRun manages its OWN connection/transaction internally (no `client` param) and
 * reads the settlement's CURRENT status to decide postability — calling it from inside the
 * trip-close write's own still-open transaction would read pre-commit state. This function is
 * therefore called by its callers ONLY AFTER their own trip-close transaction has committed
 * (see tour-close.routes.ts / tour-readout.routes.ts) — never nested inside it.
 *
 * The settlement has never been disbursed (payment_state='unpaid', payment_method=NULL, confirmed
 * live for every USMCA load_bookended settlement) — real cash never moved for it at trip-close, so
 * the payment leg goes to the "Driver Net-Pay Clearing" method (a LIABILITY/clearing GL account,
 * not cash), the SAME mechanism the owner already approved and used successfully for 13 other
 * USMCA settlements (ROUND 16.22, scripts/ops/setl-close-post-a-apply.ts) — reused here, not
 * reinvented. Resolved BY NAME (not hardcoded, unlike the one-off ops script) so this stays
 * correct if the clearing method's id ever differs across environments.
 *
 * FAIL-SOFT BY DESIGN: a driver's (or office user's) "close tour" action must not hard-fail
 * because a backend GL posting hit a snag — the trip IS closed either way (that write already
 * committed). A posting failure here is caught, audited loudly (never swallowed silently), and
 * left for scripts/verify-settlement-close-posts-gl.mjs to catch and someone to retry — the guard
 * exists specifically so this failure mode is never invisible.
 */
export async function postLoadBookendedSettlementGlAfterClose(
  args: { operatingCompanyId: string; settlementId: string; actorUserId: string }
): Promise<{ posted: boolean; journal_entry_id: string | null; error: string | null }> {
  try {
    const methodRes = await withCurrentUser(args.actorUserId, async (client) => {
      await client.query(`SELECT set_config('app.operating_company_id', $1::text, true)`, [args.operatingCompanyId]);
      return client.query<{ id: string }>(
        `SELECT id::text FROM catalogs.payment_methods
          WHERE operating_company_id = $1::uuid AND display_name = 'Driver Net-Pay Clearing' LIMIT 1`,
        [args.operatingCompanyId]
      );
    });
    const clearingMethodId = methodRes.rows[0]?.id;
    if (!clearingMethodId) {
      const msg = `postLoadBookendedSettlementGlAfterClose: no "Driver Net-Pay Clearing" payment method found for company ${logSafe(args.operatingCompanyId)} -- refusing to guess an account, not posting.`;
      console.error(msg);
      return { posted: false, journal_entry_id: null, error: msg };
    }

    const result = await closeSettlementPayRun(
      {
        operatingCompanyId: args.operatingCompanyId,
        settlementId: args.settlementId,
        paymentMethodId: clearingMethodId,
        previewOnly: false,
        // LEAD 443.339 — owner ruling R12 (2026-10-11, "You do not touch banking ... I match later in banking"): the NET stays
        // open on Accounts Payable for the driver; the payment is born when the owner matches the real bank line. Without
        // this the clearing method wrote an ACH bill payment crediting 1000 Bank of America with no bank line behind it
        // (P-0113/0117/0119/0120 on 10-24: $2,772.61 book-only — the bank tie-out's gl_only bill_payment bucket).
        leaveNetOpen: true,
      },
      { userId: args.actorUserId }
    );

    if (result.result === "posted") {
      // Covers both a fresh post and the idempotent re-entry branch (already claimed by an
      // earlier close) -- both return result:"posted" (see the claim-guard branch above).
      return { posted: true, journal_entry_id: result.journal_entry_id, error: null };
    }
    // "previewed" only happens if the flag flipped OFF between the trip-close and this call --
    // real, but not this function's job to fix (the guard will catch it as still-unposted).
    const msg = `postLoadBookendedSettlementGlAfterClose: settlement ${logSafe(args.settlementId)} closed but did not post (result=${logSafe(result.result)}, posting_enabled=${logSafe(result.posting_enabled)}).`;
    console.error(msg);
    return { posted: false, journal_entry_id: null, error: msg };
  } catch (e) {
    const msg = `postLoadBookendedSettlementGlAfterClose: settlement ${logSafe(args.settlementId)} threw while posting: ${logSafe(e)}`;
    console.error(msg);
    return { posted: false, journal_entry_id: null, error: msg };
  }
}

/**
 * ENG-61 (443.336): Called by route handlers AFTER their trip-close transaction commits. Finds
 * every open load_bookended settlement for the given load whose trip_closed_at is now set (the
 * new post-ENG-61 state: status='open' + trip_closed_at IS NOT NULL), then posts each via
 * postLoadBookendedSettlementGlAfterClose which calls closeSettlementPayRun — the only function
 * that can satisfy tg_settlement_close_requires_posting (sets status='closed' + posted_at atomically).
 *
 * FAIL-SOFT: matching postLoadBookendedSettlementGlAfterClose's own design — a GL post failure
 * must not surface as an HTTP 500 to the driver or dispatcher. The settlement stays open but with
 * trip_closed_at set; verify-final-load-close-posts.mjs catches and alerts on it.
 */
export async function postFinalLoadSettlementsGl(opts: {
  loadId: string;
  actorUserId: string;
  /** The entity the caller acted under. The load must belong to it — a load id alone never selects the books. */
  operatingCompanyId: string;
}): Promise<void> {
  // Confirm the load belongs to the caller's operating company before posting anything to its books
  // (CLS-JOIN-ENTITY-UNSCOPED: a bare load id from another entity must not select that entity's GL).
  let operatingCompanyId: string | null = null;
  try {
    const companyRes = await withCurrentUser(opts.actorUserId, async (client) => {
      await client.query(`SELECT set_config('app.bypass_rls', 'lucia', true)`);
      return client.query<{ operating_company_id: string }>(
        `SELECT operating_company_id::text FROM mdata.loads
          WHERE id = $1::uuid AND operating_company_id = $2::uuid AND soft_deleted_at IS NULL LIMIT 1`,
        [opts.loadId, opts.operatingCompanyId]
      );
    });
    operatingCompanyId = companyRes.rows[0]?.operating_company_id ?? null;
  } catch (err) {
    console.warn({ err, load_id: opts.loadId }, "postFinalLoadSettlementsGl_opco_lookup_failed");
    return;
  }
  if (!operatingCompanyId) {
    // Not silent: the caller's entity does not own this load, so nothing is posted and it is logged.
    console.warn({ load_id: opts.loadId, operating_company_id: opts.operatingCompanyId }, "postFinalLoadSettlementsGl_load_not_in_entity");
    return;
  }

  let settlementIds: string[] = [];
  try {
    const settRes = await withCurrentUser(opts.actorUserId, async (client) => {
      await client.query(`SELECT set_config('app.operating_company_id', $1::text, true)`, [operatingCompanyId]);
      return client.query<{ id: string }>(
        `SELECT id::text
           FROM driver_finance.driver_settlements
          WHERE operating_company_id = $1::uuid
            AND settlement_model = 'load_bookended'
            AND status = 'open'
            AND trip_closed_at IS NOT NULL
            AND ${notVoided()}
            AND last_load_id = $2::uuid`,
        [operatingCompanyId, opts.loadId]
      );
    });
    settlementIds = settRes.rows.map((r) => r.id);
  } catch (err) {
    console.warn({ err, load_id: opts.loadId }, "postFinalLoadSettlementsGl_query_failed");
    return;
  }

  for (const settlementId of settlementIds) {
    const r = await postLoadBookendedSettlementGlAfterClose({
      operatingCompanyId,
      settlementId,
      actorUserId: opts.actorUserId,
    });
    if (!r.posted) {
      console.warn({ load_id: opts.loadId, settlement_id: settlementId, error: r.error }, "postFinalLoadSettlementsGl_post_failed");
    }
  }
}
