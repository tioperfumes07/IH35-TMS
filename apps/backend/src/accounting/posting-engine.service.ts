import { resolvePostingSourceEntity, resolvePostingSourceLoad, postingPartyClass, PostingLineIsAlreadyAReversalError, UnclassifiedPostingSourceTypeError, RelatedPartyPostingWithoutPartyError, PostingLoadOfAnotherCompanyError, PostingLineAlreadyReversedError, type PostingLineWrite, type PostingWriterClient } from "./posting-line-writer.js";
import { withCurrentUser } from "../auth/db.js";
import { boundJeMemo, sourceDocumentLabel } from "./je-memo.js";
import { bankAccountHiddenFilterSql, isBankAccountHideEnabled } from "../banking/bank-account-visibility.js";
import { resolveRoleAccountOptional, resolveReimbursementExpenseAccount, resolveRoleAccount } from "./coa-roles/resolver.service.js";
import { driverReceivableFor } from "../driver-finance/driver-receivable-roles.js";
import { STANDING_LATCH_JE_PREDICATE } from "./revrec-delivery-posting/standing-latch-predicate.js";
import { DriverAdvanceAccountError, resolveDriverAdvanceSubAccount } from "../driver-finance/driver-advance-account-resolver.js";
import { resolveBillLineDebitAccount, BillLineAccountError } from "./bill-account-resolver.js";
import {
  assertLoadRevenueHasSourceLoad,
  InvoiceLoadSourceRequiredError as SharedInvoiceLoadSourceError,
} from "./invoice-linkage-guards.js";
import { releaseBankLinesNamingDocument, resolveReversalDate, todayIso } from "./posting-reversal-context.js";
import { companyBusinessDate } from "../lib/company-business-date.js";
// ACCT-LINK-01 regression fix (GO-1405 Recipe B, 2026-08-29): this canonical poster's own
// createJournalEntryHeader() never populated journal_entry_type_id -- confirmed the dominant
// contributor to live density staying at 46/2214 (2%) despite journal-entries.service.ts's
// "never leave NULL" comment, since manual/API-created JEs are a small minority of total volume.
import { hasJournalEntryTypeColumn, resolveJournalEntryTypeId } from "./journal-entry-type-resolver.js";
// ACCT-F59 second arm — single source of truth for "this load is delivered"; see
// loadReachedDeliveryEvidence below for why this is imported rather than re-listed.
// SYS-F5509 — imported from the small leaf module the predicate lives in, not the full latch module
// (which itself depends on accounting/invoice-send.service.ts) — importing the latch module here
// closed an import cycle: invoice-gl -> posting-engine -> delivery-evidence-latch -> invoice-send ->
// invoice-gl. Same function, same behavior, just a narrower dependency.
import { isDeliveryEvidenceStatus } from "../dispatch/delivery-evidence-status.js";

// CHAIN-05 (BLOCK-03) adds "bank_categorization" (a categorized bank-feed line → direction-aware balanced
// JE; built by buildBankCategorizationLines). NOTE: kept on ONE line — verify-posting-engine-mvp-contract
// prefix-matches the leading four MVP types on a single line.
/**
 * The posting source types, as ONE list.
 *
 * This used to be a hand-written union PLUS a hand-written array inside assertKnownSourceType() — two
 * copies of the same truth, which is a drift waiting to happen: adding a type to the union without the
 * array compiles fine and then throws UNKNOWN_SOURCE_TYPE at runtime, and adding it to the array
 * without the union fails to typecheck at every call site. The union is now DERIVED from the array, so
 * a new source type is a one-line change that cannot be half-applied.
 */
export const POSTING_SOURCE_TYPES = [
  "invoice",
  "bill",
  "customer_payment",
  "bill_payment",
  "cash_advance",
  "driver_advance",
  "expense",
  "bank_categorization",
  "driver_reimbursement",
  "transfer",
  // LOAN-02: related-party lending (owner/spouse/employee/driver, both directions). Posts through the
  // shared poster onto accounting.journal_entries — no new GL math, no second ledger.
  "related_party_loan",
  // GO-CLOSE-188 DEFECT A: the customer_payment poster's own JE (Dr undeposited_funds/cash_clearing /
  // Cr AR) is correct but stops at a HOLDING account. Nothing ever swept that balance into the real
  // bank register, so the actual cash account never saw the collection. This source type posts the
  // missing second leg -- Dr the real bank's ledger_account_id / Cr the payment's original holding
  // account -- fired once, at the moment bank-recon MATCHES the payment to its real bank_transaction
  // (match.service.ts), reusing this same idempotent/period-gated poster. sourceId = accounting.payments.id.
  "customer_payment_deposit",
  // ROUND 261 (same GO-CLOSE-188 DEFECT A class, factoring side): the factoring-advance poster's
  // FUNDING JE (Dr cash_clearing / Dr reserve / Dr fees / Cr factoring_advance_liability) correctly
  // books the wire as received, but cash_clearing (Undeposited Funds, role "cash_clearing") is a
  // HOLDING account too — match.service.ts's acceptMatchWithResolveDifference had branches to sweep
  // this exact holding-account balance for "payment" and "bill_payment" but NONE for
  // "factoring_advance", so a matched factoring advance set its bank-recon status correctly and
  // never moved its GL out of cash_clearing. Live-confirmed: factoring_advance is the single
  // largest contributor to account 1090's live pileup ($427,887.92 net across 131 postings).
  // sourceId = accounting.factoring_advances.id; the covering bank transaction is resolved via the
  // REVERSE pointer banking.bank_transactions.matched_factoring_advance_id (already written by the
  // existing match path — no new column, no migration needed).
  "factoring_advance_deposit",
  // ROUND 312 B-2 — QBO Make Deposit: one JE for a basket of UF receipts (Dr bank / Cr UF + optional cash-back).
  // sourceId = accounting.deposits.id. Distinct from per-payment customer_payment_deposit match sweeps.
  "bank_deposit",
  // BANK-F91038 — bill-payment Amount to Credit (overpay). sourceId = accounting.vendor_credits.id.
  // ONLY when vendor_credits.source_bill_payment_id is set (cash left a bank on a bill payment).
  // Lines reuse bill_payment accounts exactly: Dr ap_control / Cr the payment's bank ledger —
  // no new GL math. ROUND 373.4: a manual vendor credit that names its account posts Dr ap_control / Cr that account.
  "vendor_credit",
  // ROUND 373.4 — a credit memo that names its account: Dr that income / contra-income account / Cr ar_control, at
  // creation. sourceId = accounting.credit_memos.id. Credits whose GL is owned elsewhere (payment overpayment, Faro
  // short-pay write-down) carry no account and never reach this poster.
  "credit_memo",
  // CUSTOMER REFUNDS (owner 2026-11-27 22:40 CT "Build refund engine") — paying a customer's credit back: Dr ar_control / Cr the
  // bank (or cash) ledger the money left from. sourceId = accounting.customer_refunds.id. The credit memo it refunds already
  // posted Cr A/R; this is the leg that clears that credit balance.
  "customer_refund",
  // VENDOR REFUNDS (mirror of customer_refund) — a vendor pays back a vendor credit: Dr the bank (or cash) ledger the money came
  // into / Cr ap_control. sourceId = accounting.vendor_refunds.id. The vendor credit it refunds already posted Dr A/P.
  "vendor_refund",
  // ROUND 394 RULING 2 — a driver liability that is a DRIVER RECEIVABLE (accident damage, civil / internal
  // fine) posts at creation: Dr the receivable role (1255 / 1256) / Cr the matching recovery role.
  // sourceId = driver_finance.driver_liabilities.id. A write-off is the reversal of this posting.
  "driver_liability",
] as const;

export type PostingSourceType = (typeof POSTING_SOURCE_TYPES)[number];
export type PostingPurpose = "initial_post" | "reversal" | "repost";

/**
 * BANK-F04 — the canonical poster CAN now re-post a source transaction whose previous posting was
 * reversed. This is the capability BANK-F03 declared missing.
 *
 * WHY IT COULD NOT BEFORE. The batch idempotency key is
 *     ih35:posting-mvp:v1:<opco>:<type>:<source_id>:<line_id>:<posting_purpose>
 * and PostingPurpose had two members, so exactly ONE `initial_post` batch could ever exist per source
 * transaction. Calling the poster after a reversal returned the EXISTING batch and reported success.
 * Proven on a prod fork: 20 reversed bank categorizations, fuel down exactly $4,593.94, target
 * accounts ZERO lines, `posted: true` carrying the ORIGINAL journal-entry id. The expense did not move
 * to the right account — it vanished.
 *
 * HOW IT WORKS NOW. A corrected posting uses purpose `repost` and carries an explicit
 * `repost_revision` (1 for the first correction, 2 for a correction of that correction, ...). The
 * revision is appended to the idempotency key, so each successive correction gets a DISTINCT key and
 * posts a NEW balanced batch, while a genuine double-submit of the SAME correction repeats the SAME
 * revision, hits the SAME key, and still dedups exactly as before.
 *
 * WHY THE REVISION IS EXPLICIT RATHER THAN INFERRED. The obvious design is to derive it from how many
 * batches are already reversed. That is silently wrong here: the reversal path this actually serves
 * (reverseJournalEntryNoFlip) does NOT touch accounting.posting_batches at all — only postVoidReversal
 * marks batch_status='reversed' (line ~2211). An inferred revision would therefore compute 0 on the
 * live path and collide with the original key, reproducing the very defect this closes. Explicit beats
 * inferred when the inference is silently wrong.
 *
 * ADDITIVE BY CONSTRUCTION: the revision segment is appended ONLY for `repost`, so `initial_post` and
 * `reversal` keys are byte-identical to every key already stored in accounting.posting_batches. No
 * existing caller, and no already-posted batch, changes behaviour.
 */
export const POSTING_ENGINE_SUPPORTS_REPOST = true;
type BatchStatus = "queued" | "in_progress" | "posted" | "reversed" | "failed";

type DbClient = {
  query: <T = Record<string, unknown>>(sql: string, values?: unknown[]) => Promise<{ rows: T[]; rowCount?: number }>;
};

type PostingLineDraft = {
  account_id: string;
  debit_or_credit: "debit" | "credit";
  amount_cents: number;
  description: string | null;
  source_transaction_line_id: string | null;
  relationship_role?: string | null;
  /**
   * GO-19-09 — QBO Class reporting dimension (catalogs.classes), copied from the source bill/expense
   * HEADER onto each of its own debit (cost) lines only — never the AP/cash balancing credit line,
   * which would net the class to $0 in ACCT-R-15's SUM(debit-credit) class-variance report. Optional
   * so every other existing caller/source type is unaffected (defaults to NULL on insert).
   */
  class_id?: string | null;
  /** BANK-F3 (ROUND 442.1): the vendor/customer on this line — carried to journal_entry_postings so the
   * posting appears in vendor history, the vendor register and 1099 totals. Set only on the category leg
   * of bank_categorization entries; the bank leg carries no entity. */
  entity_uuid?: string | null;
  entity_type?: string | null;
};

type PostingDraft = {
  postingDate: string;
  memo: string;
  lines: PostingLineDraft[];
  accountResolutionTrace?: Array<Record<string, unknown>>;
};

type PostSourceInput = {
  operating_company_id: string;
  source_transaction_type: PostingSourceType;
  source_transaction_id: string;
  source_transaction_line_id?: string | null;
  posting_purpose?: PostingPurpose;
  /**
   * Required when posting_purpose === "repost": which correction this is (1-based). Appended to the
   * idempotency key so successive corrections are distinct while a double-submit of the same
   * correction still dedups. Ignored for initial_post / reversal.
   */
  repost_revision?: number;
  // Optional credit (cash/bank) account for cash_advance postings. When omitted, the
  // company-default cash-like account is used (same fallback as bill_payment). B5's approve
  // path passes the operator-chosen source account here. Ignored by other source types.
  credit_account_id?: string | null;
  /** 443.37 — the settlement this bill posting belongs to; stamped at INSERT via the writer (bill source only). */
  settlement_id?: string | null;
};

type ReverseBatchInput = {
  operating_company_id: string;
  source_transaction_type: PostingSourceType;
  source_transaction_id: string;
};

type BackfillInput = {
  operating_company_id: string;
  // CHAIN-06 GAP #1 kill switch — the backfill sweep posts invoice A/R too, so it must honor the same
  // per-entity INVOICE_AR_GL_POSTING_ENABLED gate. Resolved by the caller (route) and passed in.
  // Safe-by-default: when omitted or false, the sweep SKIPS invoices and posts nothing for them.
  invoiceArPostingEnabled?: boolean;
};

type Actor = {
  userId: string;
};

export type PostingErrorCode =
  | "UNKNOWN_SOURCE_TYPE"
  | "SOURCE_NOT_FOUND"
  | "INVOICE_NOT_POSTING_ELIGIBLE"
  | "BILL_NOT_POSTING_ELIGIBLE"
  | "PAYMENT_NOT_POSTING_ELIGIBLE"
  | "BILL_AP_NOT_POSTED"
  | "PERIOD_LOCKED"
  | "UNBALANCED_ENTRY"
  | "REVERSAL_NOT_BALANCED"
  | "POSTING_LINE_ALREADY_REVERSED"
  | "ACCOUNT_MAPPING_MISSING"
  | "CREDIT_ACCOUNT_CROSS_ENTITY"
  | "ADVANCE_NOT_POSTING_ELIGIBLE"
  | "BILL_LINE_ACCOUNT_UNRESOLVED"
  | "INVOICE_LINE_REVENUE_UNRESOLVED"
  | "INVOICE_LOAD_SOURCE_REQUIRED"
  | "INVOICE_REVREC_LATCH_OWNS_LOAD"
  | "EXPENSE_NOT_POSTING_ELIGIBLE"
  | "BANK_CATEGORIZATION_NOT_POSTING_ELIGIBLE"
  | "TRANSFER_NOT_POSTING_ELIGIBLE"
  | "QBO_BILL_POST_GL_REFUSED"
  | "QBO_BILL_PAYMENT_POST_GL_REFUSED"
  | "EXPENSE_POST_GL_REFUSED"
  | "QBO_CUSTOMER_PAYMENT_POST_GL_REFUSED"
  | "QBO_INVOICE_POST_GL_REFUSED"
  | "POSTING_BATCH_SETTLED_WITHOUT_LINES"
  | "POSTING_BATCH_RECLAIM_HAS_LINES"
  | "DEPOSIT_ALREADY_AT_BANK"
  | "DEPOSIT_BANK_LEDGER_ACCOUNT_MISSING"
  | "VENDOR_CREDIT_NO_CASH_ORIGIN"
  | "VENDOR_CREDIT_NO_ACCOUNT"
  | "CREDIT_MEMO_NO_ACCOUNT";

export class PostingEngineError extends Error {
  code: PostingErrorCode;

  constructor(code: PostingErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

// Per-line invoice revenue must resolve to that line's mapped income account (the line's explicit
// account_id override → its Product/Service item's default_income_account_id). There is NO default
// revenue account: a revenue-bearing line with no resolvable income account FAILS CLOSED (refuse to
// post) instead of silently lumping revenue into a generic/native 4100 account. Mirrors the
// ControlAccountDesignationError fail-closed contract the AR-control fix added — owner decision
// (ACCOUNTING-1, locked 2026-06-30): revenue = hard-fail, no default account.
export class InvoiceRevenueAccountError extends PostingEngineError {
  invoice_line_id: string | null;
  display_order: number | null;
  qbo_item_id: string | null;

  constructor(
    operatingCompanyId: string,
    invoiceLineId: string | null,
    displayOrder: number | null,
    qboItemId: string | null,
    detail?: string
  ) {
    super(
      "INVOICE_LINE_REVENUE_UNRESOLVED",
      detail ??
        `invoice_line_revenue_account_unresolved: invoice line ${invoiceLineId ?? "(none)"} ` +
          `(display_order=${displayOrder ?? "?"}, qbo_item_id=${qboItemId ?? "none"}) has no mapped, ` +
          `active income account for operating_company_id=${operatingCompanyId}. Map the line's ` +
          `Product/Service item to an income account (catalogs.items.default_income_account_id) or set ` +
          `the line's account_id — refusing to post revenue to a default account (HOLD designate if ` +
          `role/map missing; do not invent CoA accounts).`
    );
    this.invoice_line_id = invoiceLineId;
    this.display_order = displayOrder;
    this.qbo_item_id = qboItemId;
  }
}

export class InvoiceLoadSourceRequiredError extends PostingEngineError {
  constructor(detail?: string) {
    super(
      "INVOICE_LOAD_SOURCE_REQUIRED",
      detail ??
        "invoice_load_source_required: load-revenue invoice lines require accounting.invoices.source_load_id " +
          "(create via from-load) — refusing orphan load revenue post."
    );
  }
}

/**
 * ACCT-F59 — REVREC/INVOICE DOUBLE-RECOGNITION INTERLOCK.
 *
 * The DISP-01 two-event delivery latch and the invoice A/R poster BOTH credit revenue and BOTH debit
 * A/R for the same load, so running both over one load double-states revenue AND A/R:
 *   latch Event 1  DR Unbilled Revenue / CR Freight Revenue   ← revenue recognized
 *   latch Event 2  DR A/R              / CR Unbilled Revenue  ← A/R established
 *   invoice post   DR A/R              / CR income (per line) ← revenue + A/R recognized AGAIN
 *
 * revrec-delivery-posting/poster.service.ts already documents the incompatibility and instructs that
 * INVOICE_AR_GL_POSTING_ENABLED be kept OFF for load-sourced invoices while the latch is ON. That is
 * an instruction in a comment, not a control: on prod both flags are ON for TRANSP and USMCA
 * (verified 2026-08-01, lib.feature_flag_overrides read with bypass, visible == n_live_tup). Nothing
 * had double-posted yet only because zero of 11,977 invoices carried source_load_id — they are all
 * QBO clone history. The ND-INV-01 proforma pipeline creates load-sourced invoices at
 * delivered_pending_docs, so the first genuinely delivered load arms it. This makes the interlock a
 * mechanism instead of a comment.
 *
 * KEYED ON THE LATCH ROW, NOT ON THE FLAG — deliberately. If the flag were consulted, turning
 * REVENUE_RECOGNITION_POST_ENABLED off AFTER a load had already earned would reopen the hole: the
 * Event 1 revenue is on the books whether or not the flag is still on. An active latch row is the
 * durable fact that the load's revenue is already recognized. More protective reading wins.
 *
 * REFUSE, never silently skip. A refusal surfaces as a named posting error (and in the backfill
 * sweep as a recorded failure with its message) — a visible, correctable exception. A silent skip
 * would leave an invoice looking posted while its GL effect lived somewhere else.
 *
 * Releasing the interlock is the LATCH's job: `is_active` is the latch's own liveness flag, so
 * deactivating the latch row when its journal entry is reversed both un-blocks this invoice and
 * lets the load re-recognize. That reconciliation is tracked separately — today a reversal leaves
 * the latch row active (proven on prod: load L-20260624-0083's two rows are still status='posted',
 * is_active=true after their 2026-08-01 owner-authorized reversal).
 */
export class InvoiceRevrecLatchOwnsLoadError extends PostingEngineError {
  source_load_id: string;

  constructor(sourceLoadId: string, invoiceLabel: string, detail?: string) {
    super(
      "INVOICE_REVREC_LATCH_OWNS_LOAD",
      detail ??
        `invoice_revrec_latch_owns_load: ${invoiceLabel} is sourced from load ${sourceLoadId}, which ` +
          `already carries an active accounting.load_revenue_recognition_postings row. That load's ` +
          `revenue and A/R are recognized by the DISP-01 two-event delivery latch; posting this ` +
          `invoice would credit revenue and debit A/R a second time. Refusing to post. If the latch ` +
          `entry was reversed, deactivate its latch row (is_active=false) — do not post around it.`
    );
    this.source_load_id = sourceLoadId;
  }
}

const REVREC_LATCH_REGCLASS = "accounting.load_revenue_recognition_postings";

/**
 * True when the load already has an active revenue-recognition latch row (either event).
 *
 * Event 1 duplicates the revenue credit; Event 2 duplicates the A/R debit — either one alone means
 * the invoice would double-post, so ANY active row blocks.
 *
 * `to_regclass` first: on an environment where migration 202609290000 has not been applied the latch
 * table does not exist, so no latch can have posted and there is nothing to double. Returning false
 * there is the correct answer, not a fail-open — the poster itself refuses with `latch_table_missing`
 * on that same environment, so the two are consistent.
 */
async function revrecLatchOwnsLoad(
  client: DbClient,
  operatingCompanyId: string,
  loadId: string
): Promise<boolean> {
  const present = await client.query<{ ok: boolean }>(`SELECT to_regclass($1::text) IS NOT NULL AS ok`, [
    REVREC_LATCH_REGCLASS,
  ]);
  if (!present.rows[0]?.ok) return false;

  const res = await client.query<{ id: string }>(
    `
      SELECT p.id::text
      FROM accounting.load_revenue_recognition_postings p
      WHERE p.operating_company_id = $1::uuid
        AND p.load_id = $2::uuid
        AND p.is_active
        AND ${STANDING_LATCH_JE_PREDICATE}
      LIMIT 1
    `,
    [operatingCompanyId, loadId]
  );
  return Boolean(res.rows[0]?.id);
}

/**
 * ACCT-F59 SECOND ARM — the load has REACHED delivery evidence, so the latch either has recognized it
 * or is about to, in this same request.
 *
 * WHY THIS EXISTS. `revrecLatchOwnsLoad` above asks "does a latch row exist YET?", which is a question
 * about the past. On the delivery transition the invoice posts FIRST and the latch posts SECOND, inside
 * one handler (`dispatch/loads.routes.ts`: convertProformaToOfficial -> sendDraftInvoice -> latchOn-
 * DeliveryEvidence). Measured on prod for load L-20260806-0008: the invoice JE landed at
 * 07:14:33.413711 and the latch's earn JE at 07:14:33.886651 — **473 ms later**. So the interlock ran,
 * honestly found no latch row, allowed the post, and `4000 Freight/Line-haul Income` was credited twice
 * for the same $1,875.50. Nothing was misconfigured and no guard was missing: the check was simply
 * one-directional — it blocked invoice-after-latch and was blind to latch-after-invoice.
 *
 * Asking "has this load reached delivery evidence?" is a question about the load's OWN state, which is
 * already true when the invoice posts. That makes the interlock ORDER-INDEPENDENT: reordering the
 * handler, adding a fourth delivery path, or posting the invoice a millisecond earlier can no longer
 * reopen the defect. Fixing the ordering alone would have left correctness resting on statement order in
 * one function — the next edit to that block silently undoes it.
 *
 * Reuses `isDeliveryEvidenceStatus` rather than re-listing the statuses: that helper is deliberately the
 * single definition of "delivered" shared by the office and driver paths, and duplicating it here is
 * exactly how the two would drift apart.
 */
async function loadReachedDeliveryEvidence(
  client: DbClient,
  operatingCompanyId: string,
  loadId: string
): Promise<boolean> {
  const res = await client.query<{ status: string | null }>(
    `
      SELECT l.status::text AS status
      FROM mdata.loads l
      WHERE l.operating_company_id = $1::uuid
        AND l.id = $2::uuid
        AND l.soft_deleted_at IS NULL
      LIMIT 1
    `,
    [operatingCompanyId, loadId]
  );
  const status = res.rows[0]?.status ?? null;
  return status ? isDeliveryEvidenceStatus(status) : false;
}

type PostingResult = {
  result: "posted" | "already_posted" | "reversed";
  posting_batch_id: string;
  journal_entry_id: string;
  journal_entry_posting_ids: string[];
  idempotency_key: string;
  posting_purpose: PostingPurpose;
  source_transaction_type: PostingSourceType;
  source_transaction_id: string;
  account_resolution_trace?: Array<Record<string, unknown>>;
};

const INVOICE_ELIGIBLE_STATUSES = new Set(["sent", "partial", "paid", "factored"]);
const PERIOD_LOCKED_TOKEN = "IH35_CLOSED_PERIOD";

function assertKnownSourceType(value: string): asserts value is PostingSourceType {
  // Reads the SAME array the type is derived from — the runtime check and the compile-time type can no
  // longer disagree.
  if (!(POSTING_SOURCE_TYPES as readonly string[]).includes(value)) {
    throw new PostingEngineError("UNKNOWN_SOURCE_TYPE", `Unknown source_transaction_type: ${value}`);
  }
}

function normalizeSourceType(value: string): PostingSourceType {
  const normalized = value.trim().toLowerCase();
  assertKnownSourceType(normalized);
  return normalized;
}

// ACCT-LINK-05: catalogs.posting_templates is a code-mirrored catalog (MUST 3.18.5.4) keyed by
// template_code. Every posting_batches row stamps source_template_code (the PostingSourceType code
// constant it was built from) unconditionally, and best-effort resolves posting_template_id when a
// matching active template row exists. LST-F03 made templates per-entity (`operating_company_id`) —
// resolve MUST filter the posting opco or a seeded row on entity A can stamp entity B's batch.
// Until the owner seeds catalogs.posting_templates this always returns null (0 rows on prod
// 2026-07-28 lucia) — expected, not an error; new batches self-resolve once seeded.
export async function resolvePostingTemplateId(
  client: DbClient,
  templateCode: string,
  operatingCompanyId: string
): Promise<string | null> {
  const res = await client.query<{ id: string }>(
    `SELECT id::text
       FROM catalogs.posting_templates
      WHERE template_code = $1
        AND operating_company_id = $2::uuid
        AND is_active = true
        AND deactivated_at IS NULL
      LIMIT 1`,
    [templateCode, operatingCompanyId]
  );
  return res.rows[0]?.id ?? null;
}

function normalizeSourceId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new PostingEngineError("SOURCE_NOT_FOUND", "source_transaction_id must not be empty");
  if (/[^\x20-\x7E]/.test(trimmed)) {
    throw new PostingEngineError("SOURCE_NOT_FOUND", "source_transaction_id contains unsupported control characters");
  }
  const uuidLike = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  return uuidLike.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

function normalizeSourceLineId(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const normalized = normalizeSourceId(raw);
  return normalized || null;
}

export function buildPostingMvpIdempotencyKey(input: {
  operating_company_id: string;
  source_transaction_type: PostingSourceType;
  source_transaction_id: string;
  source_transaction_line_id: string | null;
  posting_purpose: PostingPurpose;
  repost_revision?: number | null;
}) {
  // ADDITIVE: appended ONLY for `repost`, so initial_post/reversal keys are byte-identical to before.
  const revisionSuffix = input.posting_purpose === "repost" ? [String(input.repost_revision ?? 1)] : [];
  return [
    "ih35:posting-mvp:v1",
    input.operating_company_id.toLowerCase(),
    input.source_transaction_type,
    input.source_transaction_id,
    input.source_transaction_line_id ?? "-",
    input.posting_purpose,
    ...revisionSuffix,
  ].join(":");
}

async function resolveArAccountForCompany(client: DbClient, operatingCompanyId: string): Promise<string | null> {
  return resolveRoleAccountOptional(client, operatingCompanyId, "ar_control");
}

async function resolveApAccountForCompany(client: DbClient, operatingCompanyId: string): Promise<string | null> {
  return resolveRoleAccountOptional(client, operatingCompanyId, "ap_control");
}

async function resolveCashLikeAccountForCompany(client: DbClient, operatingCompanyId: string): Promise<string | null> {
  return (
    (await resolveRoleAccountOptional(client, operatingCompanyId, "undeposited_funds")) ??
    (await resolveRoleAccountOptional(client, operatingCompanyId, "cash_clearing"))
  );
}

/**
 * ACCT-F345 — the cash account a DISBURSEMENT credits when the operator did not pick a source.
 *
 * WHY THIS IS NOT resolveCashLikeAccountForCompany. That helper returns undeposited_funds, then
 * cash_clearing. Both are RECEIPT-side clearing accounts — "money received, not yet deposited" — and
 * crediting one for money LEAVING the business is wrong by definition. On USMCA it drove
 * 1090 Undeposited Funds to a -$350.00 credit balance (a negative asset) and left the books claiming
 * $250 more at Bank of America than the bank actually held, so the bank reconciliation could not tie.
 *
 * AND ITS "FALLBACK" WAS NOT ONE: USMCA maps BOTH undeposited_funds AND cash_clearing to the SAME
 * account (1090). A two-tier chain where both tiers resolve identically offers the appearance of a
 * second chance and none of the substance — there was no configuration in which an un-sourced
 * disbursement could reach the real operating bank.
 *
 * FAILS CLOSED. Returns null when operating_bank is not designated, and every caller raises
 * ACCOUNT_MAPPING_MISSING. A refused post is recoverable in seconds; a silent post to the wrong
 * control account is the family that produced ACCT-F330, F331 and F333 — each found weeks later.
 * Never falls back to a clearing account: that is the defect, not a safety net.
 */
async function resolveDisbursementCashAccountForCompany(
  client: DbClient,
  operatingCompanyId: string
): Promise<string | null> {
  return resolveRoleAccountOptional(client, operatingCompanyId, "operating_bank");
}

// CHAIN-04 — resolve a bank account's cash GL account via the bank->GL bridge
// banking.bank_accounts.ledger_account_id (the column the Cash-GL setup screen reads/writes; FK to
// catalogs.accounts added by migration 202606280100, backfilled by 202606300070). Returns null when
// the bank account is not found for this entity OR has no ledger_account_id mapped (caller fails
// closed). Deliberately does NOT read a "coa-account" column — no such column exists on
// banking.bank_accounts and reading it was the documented CHAIN-04 bug.
async function resolveBankLedgerAccountId(
  client: DbClient,
  operatingCompanyId: string,
  bankAccountId: string
): Promise<string | null> {
  // BANK-ACCOUNT-HIDE: an account hidden for THIS entity resolves to no bridge, so the caller fails
  // closed rather than post to it (flag OFF by default — see docs/accounting/BANK-ACCOUNT-ENTITY-HIDE-DESIGN.md).
  const hideOn = await isBankAccountHideEnabled(client, operatingCompanyId);
  const res = await client.query<{ ledger_account_id: string | null }>(
    `
      SELECT ledger_account_id::text AS ledger_account_id
      FROM banking.bank_accounts
      WHERE id = $1::uuid
        AND operating_company_id = $2::uuid
        ${bankAccountHiddenFilterSql(hideOn, "banking.bank_accounts")}
      LIMIT 1
    `,
    [bankAccountId, operatingCompanyId]
  );
  return res.rows[0]?.ledger_account_id ?? null;
}

// ACCT-F5653 — a caller-supplied credit_account_id (the operator's chosen source/bank account at
// approve/disburse time — cash-advance approve, driver-advance disburse, driver-reimbursement
// immediate pay) previously went straight into a journal_entry_postings.account_id write with NO
// check that it belongs to THIS company's chart of accounts. accounting.journal_entry_postings'
// account_id FK to catalogs.accounts is a single-column FK (migration 0092), not a composite
// (operating_company_id, account_id) constraint, so nothing at the schema level stops a UUID
// belonging to a DIFFERENT entity's chart of accounts from being posted under this entity's
// operating_company_id — catalogs.accounts' own FORCE RLS only guards direct reads/writes of that
// table, never FK references made from a foreign INSERT. A cross-entity (or simply mistyped/stale)
// UUID here would silently attribute a dollar amount to another entity's GL account, or render a
// foreign account's name/number on this entity's own JE preview/GL screens. Mirrors
// resolveBankLedgerAccountId's own operating_company_id-scoped lookup immediately above — fail
// closed on no match, never silently substitute or accept.
async function verifyCreditAccountBelongsToCompany(
  client: DbClient,
  operatingCompanyId: string,
  creditAccountId: string | null
): Promise<string | null> {
  if (creditAccountId === null) return null;
  const res = await client.query<{ id: string }>(
    `SELECT id::text FROM catalogs.accounts WHERE id = $1::uuid AND operating_company_id = $2::uuid LIMIT 1`,
    [creditAccountId, operatingCompanyId]
  );
  if (!res.rows[0]?.id) {
    throw new PostingEngineError(
      "CREDIT_ACCOUNT_CROSS_ENTITY",
      `credit_account_id ${creditAccountId} does not resolve to a catalogs.accounts row owned by ` +
        `operating_company_id=${operatingCompanyId} — refusing to post a caller-supplied account that ` +
        `does not exist or belongs to a different entity.`
    );
  }
  return res.rows[0].id;
}

/**
 * Customer payment deposit GL resolver.
 * Values historically written into accounting.payments.deposited_to_account_id include:
 * - catalogs.accounts.id (correct — posting debit)
 * - banking.bank_accounts.id (legacy customer-payments path — bridge via ledger_account_id)
 * - free-text "ops_checking" (broken slug — never a GL id)
 * Fail soft to undeposited_funds / cash_clearing so historical rows can still post.
 */
export async function resolveCustomerPaymentDepositAccount(
  client: DbClient,
  operatingCompanyId: string,
  depositedTo: string | null | undefined
): Promise<string | null> {
  const raw = depositedTo?.trim() || null;
  if (!raw || raw === "ops_checking") {
    return resolveCashLikeAccountForCompany(client, operatingCompanyId);
  }

  const uuidOk = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(raw);
  if (!uuidOk) {
    return resolveCashLikeAccountForCompany(client, operatingCompanyId);
  }

  const coa = await client.query<{ id: string }>(
    `
      SELECT id::text AS id
      FROM catalogs.accounts
      WHERE id = $1::uuid
        AND operating_company_id = $2::uuid
        AND deactivated_at IS NULL
        -- is_postable: a non-postable HEADER account (e.g. a parent roll-up) must never become the
        -- debit leg. A historical row pointing at one now falls through to the bank bridge and then
        -- to the undeposited_funds / cash_clearing role, both of which enforce postability.
        AND is_postable = true
      LIMIT 1
    `,
    [raw, operatingCompanyId]
  );
  if (coa.rows[0]?.id) return coa.rows[0].id;

  const bankLedger = await resolveBankLedgerAccountId(client, operatingCompanyId, raw);
  if (bankLedger) return bankLedger;

  return resolveCashLikeAccountForCompany(client, operatingCompanyId);
}

// Exported for reuse by sibling posters (e.g. FIN-22 lease ASC 842) so the closed-period gate is
// enforced identically everywhere (no duplicated period-lock logic). Additive — no behavior change.
export async function ensureOpenPeriod(client: DbClient, operatingCompanyId: string, postingDate: string) {
  const cutoff = await client.query<{ cutoff: string | null }>(
    `SELECT accounting.closed_period_cutoff($1::uuid)::text AS cutoff`,
    [operatingCompanyId]
  );
  const closedThrough = cutoff.rows[0]?.cutoff;
  if (closedThrough && postingDate <= closedThrough) {
    throw new PostingEngineError(
      "PERIOD_LOCKED",
      `${PERIOD_LOCKED_TOKEN} closed_through=${closedThrough} txn_date=${postingDate}`
    );
  }
}

async function getExistingPostingResultByIdempotencyKey(
  client: DbClient,
  operatingCompanyId: string,
  idempotencyKey: string,
  postingPurpose: PostingPurpose,
  sourceType: PostingSourceType,
  sourceId: string
): Promise<PostingResult | null> {
  const batchRes = await client.query<{ id: string; batch_status: BatchStatus }>(
    `
      SELECT id::text, batch_status
      FROM accounting.posting_batches
      WHERE operating_company_id = $1::uuid
        AND idempotency_key = $2
      LIMIT 1
    `,
    [operatingCompanyId, idempotencyKey]
  );
  const batch = batchRes.rows[0];
  if (!batch || (batch.batch_status !== "posted" && batch.batch_status !== "reversed")) return null;

  const rows = await client.query<{ posting_id: string; journal_entry_uuid: string }>(
    `
      SELECT id::text AS posting_id, journal_entry_uuid::text
      FROM accounting.journal_entry_postings
      WHERE operating_company_id = $1::uuid
        AND posting_batch_id = $2::uuid
      ORDER BY line_sequence ASC, created_at ASC
    `,
    [operatingCompanyId, batch.id]
  );
  const postingIds = rows.rows.map((r) => r.posting_id);
  const journalEntryId = rows.rows[0]?.journal_entry_uuid ?? "";
  if (!journalEntryId || postingIds.length === 0) return null;

  return {
    result: batch.batch_status === "reversed" ? "reversed" : "already_posted",
    posting_batch_id: batch.id,
    journal_entry_id: journalEntryId,
    journal_entry_posting_ids: postingIds,
    idempotency_key: idempotencyKey,
    posting_purpose: postingPurpose,
    source_transaction_type: sourceType,
    source_transaction_id: sourceId,
  };
}

async function getPostingBySource(
  client: DbClient,
  operatingCompanyId: string,
  sourceType: PostingSourceType,
  sourceId: string,
  postingPurpose: PostingPurpose
): Promise<PostingResult | null> {
  // Source-level posting/reversal batches always use a NULL line component. posting_purpose already
  // distinguishes initial vs reversal. Using sourceId here only for reversal made the pre-check key
  // differ from the key inserted below (which uses NULL), defeating retry/concurrency idempotency.
  const lineId = null;
  const key = buildPostingMvpIdempotencyKey({
    operating_company_id: operatingCompanyId,
    source_transaction_type: sourceType,
    source_transaction_id: sourceId,
    source_transaction_line_id: lineId,
    posting_purpose: postingPurpose,
  });
  return getExistingPostingResultByIdempotencyKey(client, operatingCompanyId, key, postingPurpose, sourceType, sourceId);
}

/**
 * ACCT-F212 — does this source document carry the SAMPLE flag?
 *
 * Every journal entry the canonical poster writes inherits the sample flag of the document it posts.
 * Without this, a SAMPLE invoice (tagged) produced a REAL journal entry, so the subledger and the
 * ledger disagreed about the same transaction: the invoice was excluded from a real-money report while
 * its own GL lines were counted. That is the ACCT-F211 contradiction on the main posting path rather
 * than the void path, and it reaches far more rows.
 *
 * ONLY the five source types whose tables actually carry is_sample_data are mapped — verified on prod
 * (migration 202612370000). Everything else returns false rather than guessing: a fuel event or a bank
 * categorisation has no sample column, and inventing one would be fabricating a financial
 * classification. Defaulting false keeps real books real, which is the safe direction here because the
 * poster's output is the ledger itself.
 */
export const SAMPLE_TAGGED_SOURCE_TABLES: Partial<Record<PostingSourceType, string>> = {
  invoice: "accounting.invoices",
  bill: "accounting.bills",
  expense: "accounting.expenses",
  bill_payment: "accounting.bill_payments",
  customer_payment: "accounting.payments",
};

// ACCT-F353 stage 2 — exported so the JE writers OUTSIDE the canonical poster (void reversals,
// amortization, settlement-posting, fuel-overage, period-close, bank-recon-match) can derive the
// SAME sample flag from a source row that DOES carry it, rather than each reinventing this lookup
// (or worse, silently defaulting false for a document type that actually has the column).
export async function readSourceIsSampleData(
  client: DbClient,
  operatingCompanyId: string,
  sourceType: PostingSourceType,
  sourceId: string
): Promise<boolean> {
  const table = SAMPLE_TAGGED_SOURCE_TABLES[sourceType];
  if (!table) return false;
  const res = await client.query<{ is_sample_data: boolean }>(
    `
      SELECT COALESCE(is_sample_data, false) AS is_sample_data
      FROM ${table}
      WHERE id = $1::uuid AND operating_company_id = $2::uuid
      LIMIT 1
    `,
    [sourceId, operatingCompanyId]
  );
  return res.rows[0]?.is_sample_data === true;
}

// ACCT-LINK-01 regression fix: maps this poster's own source-type vocabulary to the subset of
// catalogs.journal_entry_types.code that has an exact, unambiguous match. Anything not listed here
// falls through to resolveJournalEntryTypeId's own memo-heuristic → GENERAL fallback -- the same
// safe behavior the manual/API path already had, never a guess dressed up as a specific type.
const POSTING_SOURCE_TYPE_TO_JE_TYPE_CODE: Partial<Record<PostingSourceType, string>> = {
  invoice: "SALES_INVOICE",
  bill: "BILL",
  customer_payment: "PAYMENT_RECEIPT",
  bill_payment: "BILL_PAYMENT",
  transfer: "TRANSFER",
};

async function createJournalEntryHeader(
  client: DbClient,
  operatingCompanyId: string,
  entryDate: string,
  memo: string,
  createdByUserId: string,
  isSampleData: boolean,
  sourceType?: PostingSourceType
) {
  const typeColPresent = await hasJournalEntryTypeColumn(client);
  const typeId = typeColPresent
    ? await resolveJournalEntryTypeId(client, {
        journal_entry_type_code: sourceType ? POSTING_SOURCE_TYPE_TO_JE_TYPE_CODE[sourceType] : undefined,
        source: "auto",
        memo,
      })
    : null;
  const created = typeColPresent
    ? await client.query<{ id: string }>(
        `
      INSERT INTO accounting.journal_entries (
        operating_company_id,
        entry_date,
        memo,
        status,
        source,
        journal_entry_type_id,
        created_by_user_id,
        qbo_sync_pending,
        is_sample_data,
        created_at,
        updated_at
      )
      VALUES ($1::uuid, $2::date, $3, 'posted', 'auto', $4::uuid, $5::uuid, true, $6, now(), now())
      RETURNING id::text
    `,
        [operatingCompanyId, entryDate, memo, typeId, createdByUserId, isSampleData]
      )
    : await client.query<{ id: string }>(
        `
      INSERT INTO accounting.journal_entries (
        operating_company_id,
        entry_date,
        memo,
        status,
        source,
        created_by_user_id,
        qbo_sync_pending,
        is_sample_data,
        created_at,
        updated_at
      )
      VALUES ($1::uuid, $2::date, $3, 'posted', 'auto', $4::uuid, true, $5, now(), now())
      RETURNING id::text
    `,
        [operatingCompanyId, entryDate, memo, createdByUserId, isSampleData]
      );
  const journalEntryId = created.rows[0]?.id;
  if (!journalEntryId) throw new Error("posting_journal_entry_create_failed");
  return journalEntryId;
}

async function insertPostingLines(input: {
  client: DbClient;
  operatingCompanyId: string;
  journalEntryId: string;
  postingBatchId: string;
  idempotencyKey: string;
  sourceType: PostingSourceType;
  sourceId: string;
  lines: PostingLineDraft[];
  settlement_id?: string | null;
}) {
  // ROUND 391 — the posting insert and its transaction_source_links row used to live here, inline.
  // Eight OTHER services also INSERT INTO accounting.journal_entry_postings directly, and only one of
  // them (fuel-posting) ever wrote the spine row, which is the whole of the 3,908 postings measured
  // with no lineage. Both statements now live in ONE writer (posting-line-writer.ts) that every door
  // calls, so a posting without its lineage row is not something a caller can choose to write.
  return postValidatedPostingLinesInClientTx(
    input.client as unknown as PostingWriterClient,
    input.lines.map((line, index) => ({
      operating_company_id: input.operatingCompanyId,
      journal_entry_uuid: input.journalEntryId,
      line_sequence: index + 1,
      account_id: line.account_id,
      debit_or_credit: line.debit_or_credit,
      amount_cents: line.amount_cents,
      description: line.description,
      source_transaction_type: input.sourceType,
      source_transaction_id: input.sourceId,
      source_transaction_line_id: line.source_transaction_line_id,
      posting_batch_id: input.postingBatchId,
      idempotency_key: input.idempotencyKey,
      class_id: line.class_id ?? null,
      relationship_role: line.relationship_role ?? "source_transaction",
      entity_uuid: line.entity_uuid ?? null,
      entity_type: line.entity_type ?? null,
      settlement_id: input.settlement_id ?? null,
    }))
  );
}

function assertBalanced(lines: PostingLineDraft[]) {
  const debitTotal = lines.filter((l) => l.debit_or_credit === "debit").reduce((sum, l) => sum + l.amount_cents, 0);
  const creditTotal = lines.filter((l) => l.debit_or_credit === "credit").reduce((sum, l) => sum + l.amount_cents, 0);
  if (debitTotal <= 0 || creditTotal <= 0 || debitTotal !== creditTotal) {
    throw new PostingEngineError(
      "UNBALANCED_ENTRY",
      `Posting must be balanced (debits=${debitTotal}, credits=${creditTotal})`
    );
  }
}

async function buildInvoiceLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const invoiceRes = await client.query<{
    id: string;
    status: string;
    issue_date: string;
    total_cents: number;
    tax_cents: number;
    display_id: string | null;
    source_load_id: string | null;
    source_system: string | null;
    customer_id: string | null;
  }>(
    `
      SELECT
        id::text,
        status::text,
        issue_date::text,
        total_cents::bigint AS total_cents,
        tax_cents::bigint AS tax_cents,
        display_id,
        source_load_id::text,
        source_system::text,
        customer_id::text
      FROM accounting.invoices
      WHERE operating_company_id = $1::uuid
        AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const invoice = invoiceRes.rows[0];
  if (!invoice) throw new PostingEngineError("SOURCE_NOT_FOUND", "Invoice not found");
  // ROUND 443.117: QBO metadata is reconciliation provenance, never GL ownership.
  // The native document posts through this engine's source idempotency and eligibility checks.
  if (!INVOICE_ELIGIBLE_STATUSES.has(invoice.status)) {
    throw new PostingEngineError(
      "INVOICE_NOT_POSTING_ELIGIBLE",
      `Invoice status ${invoice.status} is not posting-eligible`
    );
  }

  // ACCT-F59 — refuse before resolving any account: if the DISP-01 latch already recognized this
  // load, the invoice's A/R + revenue legs are already on the books and posting again doubles both.
  //
  // TWO ARMS, deliberately. The first asks whether a latch row exists YET (invoice-after-latch). The
  // second asks whether the LOAD has reached delivery evidence at all (latch-after-invoice) — the
  // 473 ms race that put $1,875.50 of duplicate revenue on prod. Only the second arm is
  // order-independent; see loadReachedDeliveryEvidence above.
  if (invoice.source_load_id) {
    const latchOwns = await revrecLatchOwnsLoad(client, operatingCompanyId, invoice.source_load_id);
    const delivered = latchOwns
      ? false
      : await loadReachedDeliveryEvidence(client, operatingCompanyId, invoice.source_load_id);
    if (latchOwns || delivered) {
      throw new InvoiceRevrecLatchOwnsLoadError(
        invoice.source_load_id,
        invoice.display_id ? `Invoice ${invoice.display_id}` : `Invoice ${sourceId}`,
        latchOwns
          ? undefined
          : `invoice_revrec_latch_owns_load: ${
              invoice.display_id ? `Invoice ${invoice.display_id}` : `Invoice ${sourceId}`
            } is sourced from load ${invoice.source_load_id}, which has REACHED DELIVERY EVIDENCE. The ` +
            `DISP-01 two-event latch owns this load's revenue and A/R; it posts later in the same ` +
            `delivery transition, so a latch row may not exist yet at this instant. Posting this ` +
            `invoice would credit revenue a second time 473ms before the latch does. Refusing to post. ` +
            `The invoice's A/R belongs to latch Event 2 (DR A/R / CR Unbilled) — do not post around it.`
      );
    }
  }

  const arAccountId = await resolveArAccountForCompany(client, operatingCompanyId);
  if (!arAccountId) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "AR account mapping is missing");

  // PER-LINE revenue resolution (owner decision ACCOUNTING-1, 2026-06-30): each revenue-bearing invoice
  // line credits the income account mapped to THAT line — its explicit account_id (Block 33, migration
  // 0221), else its Product/Service item's catalogs.items.default_income_account_id (keyed on qbo_item_id).
  // Both candidate accounts must be active (deactivated_at IS NULL) + postable. No default fallback:
  // a line with no resolvable income account FAILS CLOSED below.
  const lineRows = await client.query<{
    id: string | null;
    line_type: string | null;
    line_total_cents: number | null;
    display_order: number | null;
    description: string | null;
    qbo_item_id: string | null;
    income_account_id: string | null;
  }>(
    `
      SELECT
        il.id::text AS id,
        il.line_type::text AS line_type,
        il.line_total_cents::bigint AS line_total_cents,
        il.display_order,
        il.description,
        il.qbo_item_id,
        COALESCE(expl.id, itm.id)::text AS income_account_id
      FROM accounting.invoice_lines il
      LEFT JOIN catalogs.accounts expl
        ON expl.id = il.account_id
        AND expl.operating_company_id = $2::uuid
        AND expl.deactivated_at IS NULL
        AND expl.is_postable = true
      LEFT JOIN catalogs.items it
        ON it.qbo_item_id = il.qbo_item_id
        AND it.operating_company_id = $2::uuid
        AND it.deactivated_at IS NULL
      LEFT JOIN catalogs.accounts itm
        ON itm.id = it.default_income_account_id
        AND itm.operating_company_id = $2::uuid
        AND itm.deactivated_at IS NULL
        AND itm.is_postable = true
        -- REVENUE MUST CREDIT AN INCOME ACCOUNT. catalogs.items.default_income_account_id is not
        -- type-constrained, and on prod at least one TRANSP item ("Driver Deduction-Escrow for
        -- Claims") points it at a LIABILITY (2026-Damage Claim Escrow). For a driver DEDUCTION that
        -- credit is correct — escrow is a liability — but this is the INVOICE revenue resolver, so if
        -- that item ever lands on a customer invoice the poster would credit a liability as revenue:
        -- income understated, liabilities overstated, and nothing raised. Restricting the join makes
        -- the account unresolvable instead, which routes to the existing fail-closed error naming the
        -- line — a refusal a human can act on, rather than a silent misclassification.
        AND itm.account_type IN ('Income', 'Revenue', 'OtherIncome')
      WHERE il.invoice_id = $1::uuid
        -- ACCT-F5655 — void-not-delete means a soft-deleted line STAYS in accounting.invoice_lines
        -- carrying its original amount. recomputeInvoiceTotals (shared.ts, ACCT-F156) already excludes
        -- soft-deleted lines from invoices.total_cents, but this poster read the same table without
        -- that predicate — so a line removed from a draft invoice before it was sent/posted would still
        -- be booked to revenue and A/R here, permanently overstating both by the removed line's amount
        -- (the JE is internally balanced, so assertBalanced and the DB trigger both pass; nothing else
        -- catches the divergence from the invoice's own total). Zero soft-deleted invoice lines exist
        -- today (matching shared.ts's own "armed but not yet fired" note), so this has never produced a
        -- wrong number — applying the SAME already-decided exclusion this poster simply missed.
        AND il.soft_deleted_at IS NULL
      ORDER BY il.display_order ASC, il.id ASC
    `,
    [sourceId, operatingCompanyId]
  );

  // P-INVOICE P0 (#3177): load-revenue lines fail closed without source_load_id (Law §9 load hop).
  try {
    assertLoadRevenueHasSourceLoad(invoice.source_load_id, lineRows.rows);
  } catch (err) {
    if (err instanceof SharedInvoiceLoadSourceError) {
      throw new InvoiceLoadSourceRequiredError(err.message);
    }
    throw err;
  }

  // LV-JE-MEMO-RECORD-NOT-VISIBLE — same class as buildBillLines/buildExpenseLines: this is the
  // PERMANENT JE memo text (see `memo: \`${descriptionBase} posting\`` below), not an error message —
  // unlike the InvoiceRevrecLatchOwnsLoadError uses of `Invoice ${sourceId}` above, which are thrown
  // diagnostics, not stored data. journal-entries.service.ts's list resolver ties this JE to its
  // invoice via journal_entry_postings.source_transaction_id, not memo text, so an honest "Invoice"
  // with no id is strictly better than a raw UUID nobody can read.
  const descriptionBase = invoice.display_id ? `Invoice ${invoice.display_id}` : "Invoice";
  const accountResolutionTrace: Array<Record<string, unknown>> = [];
  const revenueCredits: PostingLineDraft[] = [];
  let revenueTotal = 0;

  for (const row of lineRows.rows) {
    // Tax is posted from the invoice header (tax_cents) to sales_tax_payable below — a 'tax' line
    // is not a revenue line and is intentionally not resolved to an income account.
    if ((row.line_type ?? "").toLowerCase() === "tax") continue;
    const lineCents = row.line_total_cents != null ? Number(row.line_total_cents) : 0;
    if (lineCents <= 0) continue; // non-revenue-bearing line (zero/credit) — nothing to post.
    if (!row.income_account_id) {
      // HARD FAIL — no default. Refuse to post revenue to a generic / invented account.
      throw new InvoiceRevenueAccountError(operatingCompanyId, row.id, row.display_order, row.qbo_item_id);
    }
    revenueCredits.push({
      account_id: row.income_account_id,
      debit_or_credit: "credit",
      amount_cents: lineCents,
      description: row.description ? `${descriptionBase} Revenue — ${row.description}` : `${descriptionBase} Revenue`,
      source_transaction_line_id: row.id ?? null,
    });
    revenueTotal += lineCents;
    accountResolutionTrace.push({
      invoice_line_id: row.id,
      display_order: row.display_order,
      qbo_item_id: row.qbo_item_id,
      account_id: row.income_account_id,
      method: "invoice_line_income_account",
    });
  }

  const taxAmount = Math.max(0, Number(invoice.tax_cents ?? 0));
  let salesTaxPayableAccountId: string | null = null;
  if (taxAmount > 0) {
    salesTaxPayableAccountId = await resolveRoleAccountOptional(client, operatingCompanyId, "sales_tax_payable");
    if (!salesTaxPayableAccountId) {
      throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "Sales tax payable account mapping is missing");
    }
  }

  if (revenueCredits.length === 0 && taxAmount <= 0) {
    // No revenue-bearing lines and no header tax — nothing resolvable. Fail loud (mirror the bill path's
    // empty/unresolved fail-closed) rather than emitting a zero/AR-only entry.
    throw new InvoiceRevenueAccountError(operatingCompanyId, null, null, null, "Invoice has no revenue-bearing lines to resolve");
  }

  const creditLines: PostingLineDraft[] = [...revenueCredits];
  if (taxAmount > 0 && salesTaxPayableAccountId) {
    creditLines.push({
      account_id: salesTaxPayableAccountId,
      debit_or_credit: "credit",
      amount_cents: taxAmount,
      description: `${descriptionBase} Sales tax payable`,
      source_transaction_line_id: null,
    });
  }

  // AR debit is built from the resolved parts (per-line revenue + header tax) so the entry is balanced
  // by construction regardless of any header total_cents drift.
  const arAmount = revenueTotal + taxAmount;
  return {
    postingDate: invoice.issue_date,
    memo: `${descriptionBase} posting`,
    accountResolutionTrace,
    lines: [
      {
        account_id: arAccountId,
        debit_or_credit: "debit",
        amount_cents: arAmount,
        description: `${descriptionBase} AR`,
        source_transaction_line_id: null,
        entity_uuid: invoice.customer_id ?? null,
        entity_type: invoice.customer_id ? "customer" : null,
      },
      ...creditLines,
    ],
  };
}

async function resolveBillCategoryAccount(client: DbClient, categoryId: string): Promise<string | null> {
  const fromMetadata = await client.query<{ account_id: string | null }>(
    `
      SELECT
        COALESCE(
          NULLIF(metadata->>'account_id', ''),
          NULLIF(metadata->>'account_uuid', ''),
          NULLIF(metadata->>'coa_account_id', '')
        ) AS account_id
      FROM catalogs.expense_categories
      WHERE id = $1::uuid
      LIMIT 1
    `,
    [categoryId]
  );
  const maybe = fromMetadata.rows[0]?.account_id?.trim() ?? "";
  return maybe || null;
}

async function buildBillLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const billRes = await client.query<{
    id: string;
    status: string;
    bill_date: string;
    amount_cents: number | null;
    total_amount: string | null;
    coa_account_id: string | null;
    memo: string | null;
    bill_number: string | null;
    revoked_at: string | null;
    source_system: string | null;
    class_id: string | null;
    mdata_vendor_id: string | null;
  }>(
    `
      SELECT
        id::text,
        status::text,
        bill_date::text,
        amount_cents::bigint,
        total_amount::text,
        coa_account_id::text,
        memo,
        bill_number,
        revoked_at::text,
        source_system::text,
        class_id::text,
        mdata_vendor_id::text
      FROM accounting.bills
      WHERE operating_company_id = $1::uuid
        AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const bill = billRes.rows[0];
  if (!bill) throw new PostingEngineError("SOURCE_NOT_FOUND", "Bill not found");
  if (bill.revoked_at || bill.status === "void" || bill.status === "voided") {
    throw new PostingEngineError("BILL_NOT_POSTING_ELIGIBLE", "Voided bill is not posting-eligible");
  }
  // LV-060 — A DRAFT IS NOT A LIABILITY YET.
  //
  // This guard refused voided bills and stopped there, so a bill still in `draft` posted happily.
  // It happened: bill f8f8e5a4-8c66-4d16-a4c9-44beff6b79e2 (TRK, $25.00, auto-created from work order
  // WO-TEST-TRUCK-1-IS-08-03-2026-0001) is status='draft' on prod with TWO transaction_source_links —
  // DR Repair & Maintenance / CR Accounts Payable — and a NULL bill_number. The books therefore carry
  // an expense and an A/P liability for a document nobody finalised and that has no number to cite.
  //
  // Draft is the state where amounts, the vendor and the account mapping can all still change. Posting
  // it recognises an obligation that may never exist, and correcting it later needs a reversing entry
  // for money that should not have moved.
  //
  // Safe to enforce, measured rather than assumed (prod 2026-08-05): of the 5 TMS-native bills, the 3
  // `unpaid` and 1 `paid` are all posted and all finalised; exactly ONE `draft` is posted — this
  // defect. No legitimate posting path depends on posting a draft.
  if (bill.status === "draft") {
    throw new PostingEngineError(
      "BILL_NOT_POSTING_ELIGIBLE",
      "Draft bill is not posting-eligible — a draft is not yet an approved liability. Finalise the bill (its amounts, vendor and account mapping can still change) before posting to the ledger."
    );
  }

  const apAccountId = await resolveApAccountForCompany(client, operatingCompanyId);
  if (!apAccountId) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "AP account mapping is missing");

  // Each line carries account_id (explicit override), category_kind, category_code (migration 0220).
  const lineRows = await client.query<{
    id: string | null;
    line_sequence: number | null;
    amount: string | null;
    description: string | null;
    account_id: string | null;
    category_kind: string | null;
    category_code: string | null;
    class_id: string | null;
    item_id: string | null;
  }>(
    `
      SELECT
        bl.id::text,
        bl.line_sequence,
        bl.amount::text,
        bl.description,
        bl.account_id::text,
        bl.category_kind,
        bl.category_code,
        bl.class_id::text,
        bl.item_id::text AS item_id
      FROM accounting.bill_lines bl
      WHERE bl.bill_id::uuid = $1::uuid
        AND bl.voided_at IS NULL
      ORDER BY bl.line_sequence ASC
    `,
    [sourceId]
  );

  const debitLines: PostingLineDraft[] = [];
  const accountResolutionTrace: Array<Record<string, unknown>> = [];

  // A bill with no lines cannot be resolved under the canonical order (no silent header/expense_default
  // fallback any longer) — FAIL LOUD, same as the draft preview's EMPTY_BILL.
  if (lineRows.rows.length === 0) {
    throw new PostingEngineError("BILL_LINE_ACCOUNT_UNRESOLVED", "Bill has no lines to resolve");
  }

  for (const row of lineRows.rows) {
    const amountCents = Math.round(Number(row.amount ?? "0") * 100);
    // THE ONE shared resolver — identical to the draft preview: explicit override → category map →
    // uncategorized (QBO-25) → FAIL LOUD. The dropped silent header/expense_default tiers are gone.
    let resolved;
    try {
      resolved = await resolveBillLineDebitAccount(client, operatingCompanyId, {
        explicit_account_id: row.account_id,
        category_kind: row.category_kind,
        category_code: row.category_code,
        item_id: row.item_id,
      });
    } catch (err) {
      if (err instanceof BillLineAccountError) {
        throw new PostingEngineError(
          "BILL_LINE_ACCOUNT_UNRESOLVED",
          `Bill line ${row.id ?? row.line_sequence ?? "unknown"}: [${err.code}] ${err.message}`
        );
      }
      throw err;
    }
    accountResolutionTrace.push({
      bill_line_id: row.id,
      line_sequence: row.line_sequence,
      method: resolved.method,
      account_id: resolved.account_id,
    });
    debitLines.push({
      account_id: resolved.account_id,
      debit_or_credit: "debit",
      amount_cents: amountCents,
      description: row.description ?? `Bill line ${row.line_sequence ?? ""}`.trim(),
      source_transaction_line_id: row.id ?? null,
      relationship_role: null,
      // GO-19-09 — header-level Class, applied to every cost line; never the AP credit line below.
      // ROUND 316: a line's own Class (class = unit on lease bills, one line per unit / trailer) wins over the header.
      class_id: row.class_id ?? bill.class_id,
    });
  }

  const totalDebit = debitLines.reduce((sum, line) => sum + line.amount_cents, 0);
  // LV-JE-MEMO-RECORD-NOT-VISIBLE — same fix as buildExpenseLines' label below: bill_number is
  // 96.6% populated live (ACCT-F5708), but the rare null case previously baked the raw bill UUID into
  // the permanent JE memo. journal-entries.service.ts's list resolver ties this JE to its bill via
  // journal_entry_postings.source_transaction_id, not memo text, so an honest "Bill" with no id is
  // strictly better than a raw UUID.
  const billLabel = bill.bill_number ? `Bill ${bill.bill_number}` : "Bill";
  return {
    postingDate: bill.bill_date,
    memo: `${billLabel} posting`,
    lines: [
      ...debitLines,
      {
        account_id: apAccountId,
        debit_or_credit: "credit",
        amount_cents: totalDebit,
        description: `${billLabel} AP`,
        source_transaction_line_id: null,
        entity_uuid: bill.mdata_vendor_id ?? null,
        entity_type: bill.mdata_vendor_id ? "vendor" : null,
      },
    ],
    accountResolutionTrace,
  };
}

// GAP-EXPENSES Phase 2 Step 3 — expense → balanced JE (cash-basis primary). Mirrors buildBillLines.
// DR each expense_line (category → resolveBillCategoryAccount → uncategorized_expense role → fail loud);
// a direct line-less expense's single uncategorized expense_lines row is synthesized by the post action
// BEFORE this runs (so total = SUM(lines) holds). CR cash (payment_account_uuid) else AP-with-vendor;
// orphan guard (no payment account AND no vendor) fails loud. amounts are integer cents already.
async function buildExpenseLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const expRes = await client.query<{
    id: string;
    status: string;
    posting_status: string;
    transaction_date: string;
    total_amount_cents: number | null;
    payment_account_uuid: string | null;
    vendor_uuid: string | null;
    memo: string | null;
    expense_number: string | null;
    qbo_purchase_id: string | null;
    class_id: string | null;
    is_credit: boolean | null;
  }>(
    `
      SELECT id::text, status::text, posting_status::text, transaction_date::text,
             total_amount_cents::bigint, payment_account_uuid::text, vendor_uuid::text, memo, expense_number,
             qbo_purchase_id::text, class_id::text, COALESCE(to_jsonb(e) ->> 'is_credit', 'false')::boolean AS is_credit
      FROM accounting.expenses e
      WHERE operating_company_id = $1::uuid AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const exp = expRes.rows[0];
  if (!exp) throw new PostingEngineError("SOURCE_NOT_FOUND", "Expense not found");
  if (exp.status === "void" || exp.posting_status === "reversed") {
    throw new PostingEngineError("EXPENSE_NOT_POSTING_ELIGIBLE", "Voided/reversed expense is not posting-eligible");
  }

  const lineRows = await client.query<{
    id: string | null;
    line_sequence: number | null;
    amount_cents: number | null;
    description: string | null;
    expense_category_uuid: string | null;
    expense_account_uuid: string | null;
  }>(
    `
      SELECT id::text, line_sequence, amount_cents::bigint, description,
             expense_category_uuid::text, expense_account_uuid::text
      FROM accounting.expense_lines
      WHERE expense_id = $1::uuid
      ORDER BY line_sequence ASC
    `,
    [sourceId]
  );

  const uncategorizedAccount = await resolveRoleAccountOptional(client, operatingCompanyId, "uncategorized_expense");
  const debitLines: PostingLineDraft[] = [];
  const accountResolutionTrace: Array<Record<string, unknown>> = [];

  if (lineRows.rows.length === 0) {
    // Safety net: a direct expense should have had its uncategorized line synthesized by the post
    // action. If it reached here line-less, DR the uncategorized account for the header total.
    const totalCents = exp.total_amount_cents != null ? Number(exp.total_amount_cents) : 0;
    if (!uncategorizedAccount) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "uncategorized_expense role account is unresolved");
    debitLines.push({
      account_id: uncategorizedAccount,
      debit_or_credit: "debit",
      amount_cents: totalCents,
      description: exp.memo ?? "Uncategorized expense",
      source_transaction_line_id: null,
      relationship_role: "expense_uncategorized_synthesized",
      // GO-19-09 — header-level Class, applied to every cost line; never the credit line below.
      class_id: exp.class_id,
    });
    accountResolutionTrace.push({ expense_line_id: null, method: "synthesized_uncategorized", account_id: uncategorizedAccount });
  } else {
    for (const row of lineRows.rows) {
      const amountCents = row.amount_cents != null ? Number(row.amount_cents) : 0;
      let accountId: string | null = null;
      let method: string | null = null;
      // Prefer a DIRECT GL account on the line (e.g. driverless Record-Expense, where the form's QBO
      // category was resolved server-side to a catalogs.accounts id). Falls back to the existing
      // category→metadata.account_id mapping, then the uncategorized role.
      if (row.expense_account_uuid) {
        accountId = row.expense_account_uuid;
        method = "line_direct_account";
      }
      if (!accountId && row.expense_category_uuid) {
        accountId = await resolveBillCategoryAccount(client, row.expense_category_uuid);
        if (accountId) method = "expense_category_mapping";
      }
      if (!accountId && uncategorizedAccount) {
        accountId = uncategorizedAccount;
        method = "uncategorized_role";
      }
      if (!accountId) {
        throw new PostingEngineError(
          "ACCOUNT_MAPPING_MISSING",
          `Expense line ${row.id ?? row.line_sequence ?? "unknown"} has no resolvable debit account`
        );
      }
      accountResolutionTrace.push({ expense_line_id: row.id, line_sequence: row.line_sequence, method, account_id: accountId });
      debitLines.push({
        account_id: accountId,
        debit_or_credit: "debit",
        amount_cents: amountCents,
        description: row.description ?? `Expense line ${row.line_sequence ?? ""}`.trim(),
        source_transaction_line_id: row.id ?? null,
        relationship_role: method === "uncategorized_role" ? "expense_uncategorized" : null,
        // GO-19-09 — header-level Class, applied to every cost line; never the credit line below.
        class_id: exp.class_id,
      });
    }
  }

  const totalDebit = debitLines.reduce((sum, line) => sum + line.amount_cents, 0);

  // CREDIT side — canonical guard #9 (ROUND 290.2, owner law): a Bill IS Accounts Payable; an
  // expense document is not. An expense may credit ONLY a real payment instrument (1000 Bank,
  // 2510 Dreamline, 1295 Relay Fuel Wallet, or any other catalogs.accounts row an operator sets as
  // payment_account_uuid) — never account 2000 A/P. The former "else if (exp.vendor_uuid)" branch
  // here credited AP as a deliberate "accrual exception" for a vendor-owed expense with no payment
  // account yet set; measured live 2026-09-30 (ROUND 290 engine audit) that this produced 3 real
  // expense documents crediting 2000 ($566.35 total) — an expense document representing money owed
  // and not yet paid to a vendor is exactly what a BILL is for (accounting.bills + createBill() +
  // postBillGlIfEnabled(), which legitimately credits 2000). An expense with a vendor but no
  // payment account must now fail loud and be entered as a Bill instead, never silently credit AP.
  let creditAccount: string | null;
  let creditRole: string;
  if (exp.payment_account_uuid) {
    creditAccount = exp.payment_account_uuid; // a catalogs.accounts id (the bank/cash account)
    creditRole = "expense_cash_payment";
  } else {
    // ORPHAN GUARD (canonical guard #9): no payment account → fail loud. A vendor alone does not
    // make an expense postable — money owed and unpaid to a vendor is a Bill, not an Expense.
    throw new PostingEngineError(
      "ACCOUNT_MAPPING_MISSING",
      exp.vendor_uuid
        ? "Expense has a vendor but no payment account — an unpaid vendor obligation is a Bill (accounting.bills), not an Expense. Enter it as a Bill instead of posting this Expense."
        : "Expense has neither a payment account nor a vendor — cannot post (no orphan payable)."
    );
  }

  // LV-JE-MEMO-RECORD-NOT-VISIBLE — expense_number is NULL by design for driverless/unattributed
  // expenses (no load to scope a load-scoped number to; see expenses.routes.ts + migration
  // 202608131400's header). The old ${sourceId} fallback baked the raw expense UUID straight into the
  // permanent JE memo text for every one of those rows. journal-entries.service.ts's list resolver
  // already ties this JE to its expense via journal_entry_postings.source_transaction_id (not memo
  // text), so the memo itself no longer needs to carry an identifier for display to work — an honest
  // "Expense" with no id is strictly better than a raw UUID nobody can read.
  const label = exp.expense_number ? `Expense ${exp.expense_number}` : "Expense";
  const lines: PostingLineDraft[] = [
    ...debitLines,
    {
      account_id: creditAccount,
      debit_or_credit: "credit",
      amount_cents: totalDebit,
      description: `${label} ${creditRole === "expense_ap" ? "AP" : "payment"}`,
      source_transaction_line_id: null,
      relationship_role: creditRole,
    },
  ];
  // LEAD 443.258.5 (writer shape B): a card CREDIT (QBO Purchase Credit=true — e.g. a fuel-card statement discount) is
  // the same document with the sides flipped: Dr the payment account (the card) / Cr the category. Nothing else differs.
  if (exp.is_credit === true) {
    for (const l of lines) l.debit_or_credit = l.debit_or_credit === "debit" ? "credit" : "debit";
    lines[lines.length - 1].relationship_role = "expense_card_credit";
  }
  return {
    postingDate: exp.transaction_date,
    memo: exp.is_credit === true ? `${label} card credit posting` : `${label} posting`,
    lines,
    accountResolutionTrace,
  };
}

async function buildCustomerPaymentLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const paymentRes = await client.query<{
    id: string;
    payment_date: string;
    amount_cents: number;
    display_id: string | null;
    deposited_to_account_id: string | null;
    voided_at: string | null;
    source_system: string | null;
    qbo_payment_id: string | null;
  }>(
    `
      SELECT id::text, payment_date::text, amount_cents::bigint, display_id, deposited_to_account_id, voided_at::text,
             source_system::text, qbo_payment_id
      FROM accounting.payments
      WHERE operating_company_id = $1::uuid
        AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const payment = paymentRes.rows[0];
  if (!payment) throw new PostingEngineError("SOURCE_NOT_FOUND", "Customer payment not found");
  if (payment.voided_at) throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Voided customer payment is not posting-eligible");


  const arAccountId = await resolveArAccountForCompany(client, operatingCompanyId);
  if (!arAccountId) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "AR account mapping is missing");

  // Resolve deposit GL: catalogs.accounts UUID, OR banking.bank_accounts.id → ledger_account_id,
  // OR legacy slug "ops_checking" / blank → undeposited_funds / cash_clearing. Never post a slug.
  let debitCashAccount = await resolveCustomerPaymentDepositAccount(
    client,
    operatingCompanyId,
    payment.deposited_to_account_id
  );
  if (!debitCashAccount) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "Cash account mapping is missing");

  // LV-JE-MEMO-RECORD-NOT-VISIBLE — see buildBillLines/buildExpenseLines: honest "Customer payment"
  // with no id beats baking the raw payment UUID into the permanent JE memo.
  const label = payment.display_id ? `Customer payment ${payment.display_id}` : "Customer payment";
  const amount = Number(payment.amount_cents ?? 0);
  return {
    postingDate: payment.payment_date,
    memo: `${label} posting`,
    lines: [
      {
        account_id: debitCashAccount,
        debit_or_credit: "debit",
        amount_cents: amount,
        description: `${label} cash`,
        source_transaction_line_id: null,
      },
      {
        account_id: arAccountId,
        debit_or_credit: "credit",
        amount_cents: amount,
        description: `${label} AR`,
        source_transaction_line_id: null,
      },
    ],
  };
}

// GO-CLOSE-188 DEFECT A — the deposit-sweep leg. sourceId is the SAME accounting.payments.id the
// original customer_payment poster used; this is a SECOND, independent posting under a different
// source_transaction_type (its own idempotency key, its own posting_batches row), not a repost of the
// first. Fires once, from match.service.ts, at the moment a bank_transaction is matched to this
// payment -- that match is exactly the fact ("this money really arrived at this real bank account")
// the sweep needs and had no other way to learn.
async function buildCustomerPaymentDepositSweepLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const paymentRes = await client.query<{
    id: string;
    payment_date: string;
    amount_cents: number;
    display_id: string | null;
    deposited_to_account_id: string | null;
    voided_at: string | null;
    source_system: string | null;
    qbo_payment_id: string | null;
    source_bank_transaction_id: string | null;
  }>(
    `
      SELECT id::text, payment_date::text, amount_cents::bigint, display_id, deposited_to_account_id, voided_at::text,
             source_system::text, qbo_payment_id, source_bank_transaction_id::text
      FROM accounting.payments
      WHERE operating_company_id = $1::uuid
        AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const payment = paymentRes.rows[0];
  if (!payment) throw new PostingEngineError("SOURCE_NOT_FOUND", "Customer payment not found");
  if (payment.voided_at) throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Voided customer payment is not deposit-sweep eligible");
  const alreadyDeposited = await client.query(
    `
      SELECT 1 FROM accounting.deposit_lines dl
      JOIN accounting.deposits d ON d.id = dl.deposit_id
      WHERE dl.source_payment_id = $1::uuid AND d.voided_at IS NULL
      LIMIT 1
    `,
    [payment.id]
  );
  if (alreadyDeposited.rows[0]) {
    throw new PostingEngineError(
      "DEPOSIT_ALREADY_AT_BANK",
      "Customer payment already included on a live bank deposit (Make Deposit) — match sweep skipped"
    );
  }
  if (!payment.source_bank_transaction_id) {
    throw new PostingEngineError(
      "PAYMENT_NOT_POSTING_ELIGIBLE",
      "Customer payment has no source_bank_transaction_id yet — deposit-sweep requires a confirmed bank-recon match"
    );
  }

  const bankRes = await client.query<{ bank_ledger_account_id: string | null }>(
    `
      SELECT ba.ledger_account_id::text AS bank_ledger_account_id
      FROM banking.bank_transactions bt
      JOIN banking.bank_accounts ba ON ba.id = bt.bank_account_id
      WHERE bt.id = $1::uuid
        AND bt.operating_company_id = $2::uuid
      LIMIT 1
    `,
    [payment.source_bank_transaction_id, operatingCompanyId]
  );
  const bankLedgerAccountId = bankRes.rows[0]?.bank_ledger_account_id ?? null;
  if (!bankLedgerAccountId) {
    throw new PostingEngineError(
      "DEPOSIT_BANK_LEDGER_ACCOUNT_MISSING",
      "Matched bank account has no ledger_account_id — cannot sweep into an unbridged bank register (see ACCT-F10109 for the class of bug this guards)"
    );
  }

  const holdingAccount = await resolveCustomerPaymentDepositAccount(client, operatingCompanyId, payment.deposited_to_account_id);
  if (!holdingAccount) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "Cash account mapping is missing");

  if (holdingAccount === bankLedgerAccountId) {
    // The original receipt was ALREADY posted straight to this real bank account (deposited_to_account_id
    // was the bank itself, not a holding account) — nothing to sweep. Caller treats this as a no-op skip.
    throw new PostingEngineError("DEPOSIT_ALREADY_AT_BANK", "Customer payment already posted directly to the matched bank account — no deposit-sweep needed");
  }

  const label = payment.display_id ? `Customer payment ${payment.display_id}` : "Customer payment";
  const amount = Number(payment.amount_cents ?? 0);
  return {
    postingDate: payment.payment_date,
    memo: `${label} deposit`,
    lines: [
      {
        account_id: bankLedgerAccountId,
        debit_or_credit: "debit",
        amount_cents: amount,
        description: `${label} deposited to bank`,
        source_transaction_line_id: null,
      },
      {
        account_id: holdingAccount,
        debit_or_credit: "credit",
        amount_cents: amount,
        description: `${label} cleared from holding`,
        source_transaction_line_id: null,
      },
    ],
  };
}

// ROUND 261 (GO-CLOSE-188 DEFECT A, factoring side) — see POSTING_SOURCE_TYPES comment. Mirrors
// buildCustomerPaymentDepositSweepLines's shape exactly (same holding->bank sweep), sourced from
// accounting.factoring_advances instead of accounting.payments, and resolving the covering bank
// transaction via the REVERSE pointer (banking.bank_transactions.matched_factoring_advance_id) since
// factoring_advances itself carries no source_bank_transaction_id column.
async function buildFactoringAdvanceDepositSweepLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const advanceRes = await client.query<{
    id: string;
    advanced_at: string | null;
    display_id: string | null;
    invoice_total_cents: number;
    reserve_amount_cents: number | null;
    factor_fee_cents: number | null;
    wire_fee_cents: number | null;
    cash_rsv_cents: number | null;
    voided_at: string | null;
    source_system: string | null;
  }>(
    `
      SELECT id::text, advanced_at::text, display_id, invoice_total_cents::bigint,
             reserve_amount_cents::bigint, factor_fee_cents::bigint, wire_fee_cents::bigint,
             cash_rsv_cents::bigint, voided_at::text, source_system::text
      FROM accounting.factoring_advances
      WHERE operating_company_id = $1::uuid
        AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const advance = advanceRes.rows[0];
  if (!advance) throw new PostingEngineError("SOURCE_NOT_FOUND", "Factoring advance not found");
  if (advance.voided_at) throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Voided factoring advance is not deposit-sweep eligible");
  const alreadyDeposited = await client.query(
    `
      SELECT 1 FROM accounting.deposit_lines dl
      JOIN accounting.deposits d ON d.id = dl.deposit_id
      WHERE dl.source_factoring_advance_id = $1::uuid AND d.voided_at IS NULL
      LIMIT 1
    `,
    [advance.id]
  );
  if (alreadyDeposited.rows[0]) {
    throw new PostingEngineError(
      "DEPOSIT_ALREADY_AT_BANK",
      "Factoring advance already included on a live bank deposit (Make Deposit) — match sweep skipped"
    );
  }

  const bankRes = await client.query<{ bank_ledger_account_id: string | null }>(
    `
      SELECT ba.ledger_account_id::text AS bank_ledger_account_id
      FROM banking.bank_transactions bt
      JOIN banking.bank_accounts ba ON ba.id = bt.bank_account_id
      WHERE bt.operating_company_id = $2::uuid
        AND bt.voided_at IS NULL
        AND (
          bt.matched_factoring_advance_id = $1::uuid
          -- ROUND 326 queue item 12: a batch wire matched to several advances carries ONE pointer (the first
          -- advance); every advance on it is found by its own reconciliation match row.
          -- ACCT-F11071: only a LIVE match covers the advance. Undo leaves the row as match_state 'released'
          -- (never deleted); the old "<> 'rejected'" test still counted it, so a re-match of the same advance to a
          -- line on ANOTHER bank account could sweep 1090 into the released line's bank register (LIMIT 1, no order).
          OR EXISTS (
            SELECT 1 FROM banking.reconciliation_matches rm
             WHERE rm.bank_transaction_id = bt.id
               AND rm.ledger_entry_kind = 'factoring_advance'
               AND rm.ledger_entry_id::text = $1::text
               AND rm.voided_at IS NULL
               AND rm.match_state IN ('auto_matched', 'user_matched')
          )
        )
      ORDER BY (bt.matched_factoring_advance_id = $1::uuid) DESC NULLS LAST, bt.transaction_date DESC, bt.id
      LIMIT 1
    `,
    [advance.id, operatingCompanyId]
  );
  const bankLedgerAccountId = bankRes.rows[0]?.bank_ledger_account_id ?? null;
  if (!bankLedgerAccountId) {
    throw new PostingEngineError(
      "PAYMENT_NOT_POSTING_ELIGIBLE",
      "Factoring advance has no matched bank transaction yet — deposit-sweep requires a confirmed bank-recon match"
    );
  }

  const holdingAccount = await resolveRoleAccount(client, operatingCompanyId, "cash_clearing");
  if (!holdingAccount) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "cash_clearing account mapping is missing");

  if (holdingAccount === bankLedgerAccountId) {
    throw new PostingEngineError("DEPOSIT_ALREADY_AT_BANK", "Factoring advance already posted directly to the matched bank account — no deposit-sweep needed");
  }

  const label = advance.display_id ? `Factoring advance ${advance.display_id}` : "Factoring advance";
  const amount = Math.abs(
    Number(advance.invoice_total_cents ?? 0) -
      Number(advance.reserve_amount_cents ?? 0) -
      Number(advance.factor_fee_cents ?? 0) -
      Number(advance.wire_fee_cents ?? 0) -
      Number(advance.cash_rsv_cents ?? 0)
  );
  return {
    postingDate: advance.advanced_at ?? companyBusinessDate(),
    memo: `${label} deposit`,
    lines: [
      {
        account_id: bankLedgerAccountId,
        debit_or_credit: "debit",
        amount_cents: amount,
        description: `${label} wire deposited to bank`,
        source_transaction_line_id: null,
      },
      {
        account_id: holdingAccount,
        debit_or_credit: "credit",
        amount_cents: amount,
        description: `${label} cleared from cash_clearing`,
        source_transaction_line_id: null,
      },
    ],
  };
}

/** ROUND 312 B-2 — QBO Make Deposit. sourceId = accounting.deposits.id.
 * Dr bank (amount_deposited) + optional Dr cash_back_account (cash_back) / Cr UF (total_receipts). */
async function buildBankDepositLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const depRes = await client.query<{
    id: string;
    display_id: string;
    deposit_date: string;
    bank_ledger_account_id: string;
    undeposited_funds_account_id: string | null;
    total_receipts_cents: number;
    cash_back_cents: number;
    amount_deposited_cents: number;
    cash_back_account_id: string | null;
    memo: string | null;
    voided_at: string | null;
  }>(
    `
      SELECT id::text, display_id, deposit_date::text,
             bank_ledger_account_id::text, undeposited_funds_account_id::text,
             total_receipts_cents::bigint, cash_back_cents::bigint, amount_deposited_cents::bigint,
             cash_back_account_id::text, memo, voided_at::text
      FROM accounting.deposits
      WHERE operating_company_id = $1::uuid AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const dep = depRes.rows[0];
  if (!dep) throw new PostingEngineError("SOURCE_NOT_FOUND", "Bank deposit not found");
  if (dep.voided_at) throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Voided bank deposit is not posting-eligible");

  const totalReceipts = Number(dep.total_receipts_cents ?? 0);
  const cashBack = Number(dep.cash_back_cents ?? 0);
  const deposited = Number(dep.amount_deposited_cents ?? 0);
  if (!Number.isFinite(totalReceipts) || totalReceipts <= 0) {
    throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Bank deposit has no receipt total");
  }
  if (deposited + cashBack !== totalReceipts) {
    throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Bank deposit amount math does not balance");
  }

  const label = `Deposit ${dep.display_id}`;
  const lines: PostingLineDraft[] = [];
  if (deposited > 0) {
    lines.push({
      account_id: dep.bank_ledger_account_id,
      debit_or_credit: "debit",
      amount_cents: deposited,
      description: `${label} to bank`,
      source_transaction_line_id: null,
    });
  }
  if (cashBack > 0) {
    if (!dep.cash_back_account_id) {
      throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "Cash-back account missing on deposit");
    }
    lines.push({
      account_id: dep.cash_back_account_id,
      debit_or_credit: "debit",
      amount_cents: cashBack,
      description: `${label} cash back`,
      source_transaction_line_id: null,
    });
  }
  // ROUND 441.5 Phase 2 — "add funds" lines (line_type 'account', QBO's Add funds to this deposit) credit their own
  // account: income, a liability (2410 related-party loan), equity (3000 owner's capital). Only the receipt remainder
  // clears Undeposited Funds; a deposit with no receipt lines never touches it. Existing deposits (receipts only)
  // post exactly as before.
  const accountLinesRes = await client.query<{ id: string; account_id: string; amount_cents: string; description: string | null }>(
    `SELECT id::text, account_id::text, amount_cents::bigint::text AS amount_cents, description
       FROM accounting.deposit_lines
      WHERE deposit_id = $1::uuid AND operating_company_id = $2::uuid AND line_type = 'account'
      ORDER BY sort_order, id`,
    [dep.id, operatingCompanyId]
  );
  let accountLinesTotal = 0;
  for (const l of accountLinesRes.rows) {
    const cents = Number(l.amount_cents);
    accountLinesTotal += cents;
    lines.push({
      account_id: l.account_id,
      debit_or_credit: "credit",
      amount_cents: cents,
      description: l.description ? `${label} — ${l.description}` : `${label} funds added`,
      source_transaction_line_id: null,
    });
  }
  const undepositedClearanceCents = totalReceipts - accountLinesTotal;
  if (undepositedClearanceCents < 0) {
    throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Bank deposit account lines exceed the deposit total");
  }
  if (undepositedClearanceCents > 0) {
    if (!dep.undeposited_funds_account_id) {
      throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "Bank deposit has receipt lines but no Undeposited Funds account");
    }
    lines.push({
      account_id: dep.undeposited_funds_account_id,
      debit_or_credit: "credit",
      amount_cents: undepositedClearanceCents,
      description: `${label} cleared from Undeposited Funds`,
      source_transaction_line_id: null,
    });
  }

  return {
    postingDate: dep.deposit_date,
    memo: dep.memo ? `${label} — ${dep.memo}` : `${label} posting`,
    lines,
  };
}

async function buildBillPaymentLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const paymentRes = await client.query<{
    id: string;
    bill_id: string | null;
    payment_date: string;
    amount_cents: number | null;
    amount: string | null;
    from_bank_account_id: string | null;
    cc_account_id: string | null;
    revoked_at: string | null;
    status: string;
    settlement_deduction_noncash: boolean | null;
  }>(
    `
      SELECT
        id::text,
        bill_id::text,
        payment_date::text,
        amount_cents::bigint,
        amount::text,
        from_bank_account_id::text,
        cc_account_id::text,
        revoked_at::text,
        status::text,
        COALESCE(settlement_deduction_noncash, false) AS settlement_deduction_noncash
      FROM accounting.bill_payments
      WHERE operating_company_id = $1::uuid
        AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const payment = paymentRes.rows[0];
  if (!payment) throw new PostingEngineError("SOURCE_NOT_FOUND", "Bill payment not found");
  if (payment.revoked_at || payment.status === "void") {
    throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Voided bill payment is not posting-eligible");
  }
  // SETTLEMENT-BILL-PAYMENT: a non-cash settlement DEDUCTION bill_payment (advance repaid / escrow
  // withheld — from_bank_account_id NULL) exists ONLY to close its bill's A/P in the subledger. Its GL
  // is OWNED by the settlement deduction JE (Dr A/P / Cr the driver's own sub-account). Posting it here
  // (Dr A/P / Cr bank) would double-reduce A/P and credit cash it never touched — refuse (skip).
  if (payment.settlement_deduction_noncash === true) {
    throw new PostingEngineError(
      "PAYMENT_NOT_POSTING_ELIGIBLE",
      "Non-cash settlement-deduction bill payment — GL is owned by the settlement deduction JE; not independently posting-eligible"
    );
  }

  // Every native bill payment requires its bill's native A/P leg, regardless of import provenance.
  if (!payment.bill_id) {
    throw new PostingEngineError("BILL_AP_NOT_POSTED", "Bill payment has no bill_id; cannot verify the bill's A/P leg is posted");
  }
  const billSrcRes = await client.query<{ source_system: string | null; bill_number: string | null }>(
    `
      SELECT source_system::text, bill_number
      FROM accounting.bills
      WHERE operating_company_id = $1::uuid
        AND id::text = $2
      LIMIT 1
    `,
    [operatingCompanyId, payment.bill_id]
  );

  // CHAIN-04 GAP #3 — accrual-sequencing guard (bill-posted-first). The payment JE always does
  // DR ap_control / CR bank, which ASSUMES CHAIN-03 already posted DR expense / CR ap_control for
  // this bill. If the bill's A/P leg was never posted, debiting ap_control here has no matching
  // credit -> A/P goes NEGATIVE and the QBO A/P tie-out breaks. Refuse to post; NEVER post an A/P
  // leg from the payment path (design doc §10-A open decision #2 = enforce bill-posted-first).
  const billPosting = await getPostingBySource(client, operatingCompanyId, "bill", payment.bill_id, "initial_post");
  if (!billPosting || billPosting.result !== "already_posted") {
    throw new PostingEngineError(
      "BILL_AP_NOT_POSTED",
      `Bill ${payment.bill_id} A/P leg is not posted (CHAIN-03) — refusing to post the bill payment to avoid a negative A/P`
    );
  }

  // ROUND 363-CC1-B — the payment clears the payable ITS OWN BILL credited, not a hard-wired ap_control. QuickBooks:
  // a bill payment debits the A/P account on the bill. A driver bill from the settlement chain credits the account
  // the pay-run designated (historically 2170 Driver Net-Pay Clearing); debiting 2000 for it would leave 2000 with a
  // wrong-side debit and the bill's own payable never cleared. Read from the bill's posted, unreversed credit leg;
  // exactly one PAYABLE account -> that account, otherwise (none / several) the company's ap_control, as before.
  // "Payable" is a liability the bill owes through: subtype Accounts Payable (A/P), or the liability bound to the
  // driver_payroll_clearing role. Never an asset, income or escrow line a mis-posted legacy bill credited (measured
  // 2026-10-03: the #22918 adoption bills credit 7200 / 1245 / 2100-00-nnn — those are refused here, ap_control used).
  const billPayable = await client.query<{ account_id: string }>(
    `
      SELECT DISTINCT p.account_id::text AS account_id
        FROM accounting.journal_entry_postings p
        JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid AND j.status = 'posted' AND j.voided_at IS NULL
        JOIN catalogs.accounts a ON a.id = p.account_id AND a.account_type = 'Liability'
       WHERE p.operating_company_id = $1::uuid
         AND p.source_transaction_type = 'bill' AND p.source_transaction_id = $2
         AND p.debit_or_credit = 'credit'
         AND p.reversal_of_line_id IS NULL AND p.reversed_by_line_id IS NULL
         AND (a.account_subtype = 'Accounts Payable (A/P)'
              OR EXISTS (SELECT 1 FROM accounting.chart_of_accounts_roles r
                          WHERE r.account_id = a.id AND r.role = 'driver_payroll_clearing' AND r.is_active))
    `,
    [operatingCompanyId, payment.bill_id]
  );
  const apAccountId =
    billPayable.rows.length === 1 ? billPayable.rows[0].account_id : await resolveApAccountForCompany(client, operatingCompanyId);
  if (!apAccountId) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "AP account mapping is missing");

  // CHAIN-04 GAP #2 — bank leg fix. The engine used to CR resolveCashLikeAccountForCompany
  // (undeposited_funds / cash_clearing) and IGNORE the payment's own from_bank_account_id. Fix:
  // credit the REAL bank the money left, via the bank->GL bridge banking.bank_accounts.ledger_account_id
  // (migrations 202606280100 FK + 202606300070 backfill). NB: a "coa-account" column does NOT exist on
  // banking.bank_accounts (reading it was the documented bug) — never read it. Fail-closed if the chosen
  // bank has no ledger_account_id.
  // CC-PAYMENT GAP FIX — a bill paid BY CREDIT CARD (bill-payments/cc-payment.routes.ts) carries
  // cc_account_id instead of from_bank_account_id: cc_account_id is already a catalogs.accounts id (the
  // route validates it is an active credit-card-type account before the insert), so credit it directly —
  // no bridge lookup needed. Dr ap_control / Cr the CC-liability account.
  // When the payment carries NEITHER (e.g. a cash payment recorded without a bank), keep the
  // company-default cash-like fallback (mirrors buildCustomerPaymentLines' deposited_to_account_id-then-
  // cash-like resolution).
  let cashAccountId: string | null;
  let creditRole: "bank" | "cc" | "operating_bank";
  if (payment.from_bank_account_id) {
    cashAccountId = await resolveBankLedgerAccountId(client, operatingCompanyId, payment.from_bank_account_id);
    if (!cashAccountId) {
      throw new PostingEngineError(
        "ACCOUNT_MAPPING_MISSING",
        `Bank ledger account mapping is missing (banking.bank_accounts.ledger_account_id) for from_bank_account_id ${payment.from_bank_account_id}`
      );
    }
    creditRole = "bank";
  } else if (payment.cc_account_id) {
    cashAccountId = payment.cc_account_id;
    creditRole = "cc";
  } else {
    // ACCT-F345 — last-resort bill-payment credit is operating_bank, never receipt-side clearing.
    // Function-level (not file-level): customer payments may still call resolveCashLikeAccountForCompany.
    // Live 2026-08-28: USMCA e8010d5a $1,200 and e12d04d9 $150 unreversed CR 1090; 8122d6e8 reversed;
    // TRANSP dcbe5700 $5 CR QBO-168. Owner: TRANSP WF …6103 / QBO-1150040141 is operating bank.
    cashAccountId = await resolveDisbursementCashAccountForCompany(client, operatingCompanyId);
    if (!cashAccountId) {
      throw new PostingEngineError(
        "ACCOUNT_MAPPING_MISSING",
        `operating_bank is not bound for operating_company_id=${operatingCompanyId} — refusing to credit undeposited_funds/cash_clearing on a bill payment outflow`
      );
    }
    creditRole = "operating_bank";
  }

  const amount = Number(payment.amount_cents ?? Math.round(Number(payment.amount ?? "0") * 100));
  // JE-MEMO-STORES-RAW-UUID-AT-POSTER — name the bill, not the payment's own uuid. billSrcRes is
  // already fetched above for the source_system check; bill_number rides along for free.
  const billNumber = billSrcRes.rows[0]?.bill_number;
  const label = billNumber ? `Bill payment for bill ${billNumber}` : "Bill payment";
  return {
    postingDate: payment.payment_date,
    memo: `${label} posting`,
    lines: [
      {
        account_id: apAccountId,
        debit_or_credit: "debit",
        amount_cents: amount,
        description: `${label} AP`,
        source_transaction_line_id: null,
      },
      {
        account_id: cashAccountId,
        debit_or_credit: "credit",
        amount_cents: amount,
        description: `${label} ${creditRole === "cc" ? "CC liability" : "cash"}`,
        source_transaction_line_id: null,
      },
    ],
  };
}

/**
 * BANK-F91038 — cash-backed vendor credit from bill-payment overpay.
 * Same accounts as buildBillPaymentLines (Dr A/P / Cr bank). Refuses when
 * source_bill_payment_id is NULL so manual vendor credits stay subledger-only.
 */
/**
 * ROUND 373.4 — a credit memo reduces what the customer owes and the income it corrects: Dr the account it names /
 * Cr A/R. Posted at creation, on the creating transaction. A credit memo without an account is one whose GL is owned
 * elsewhere (payment overpayment, Faro short-pay write-down) and is never posted here.
 */
async function buildCreditMemoLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const res = await client.query<{
    id: string; display_id: string | null; issue_date: string; amount_cents: number; account_id: string | null;
    voided_at: string | null; status: string; source_system: string | null;
  }>(
    `SELECT id::text, display_id, issue_date::text, amount_cents::bigint AS amount_cents, account_id::text,
            voided_at::text, status::text, source_system::text
       FROM accounting.credit_memos
      WHERE operating_company_id = $1::uuid AND id::text = $2
      LIMIT 1
      FOR UPDATE`,
    [operatingCompanyId, sourceId]
  );
  const memo = res.rows[0];
  if (!memo) throw new PostingEngineError("SOURCE_NOT_FOUND", "Credit memo not found");
  if (memo.voided_at || memo.status === "voided") {
    throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Voided credit memo is not posting-eligible");
  }
  if (!memo.account_id) {
    throw new PostingEngineError("CREDIT_MEMO_NO_ACCOUNT", "This credit memo names no account — its GL is owned elsewhere or it was never coded");
  }
  const ar = await resolveArAccountForCompany(client, operatingCompanyId);
  if (!ar) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "AR account mapping is missing");
  const amount = Number(memo.amount_cents ?? 0);
  if (amount <= 0) throw new PostingEngineError("UNBALANCED_ENTRY", "Credit memo amount_cents must be positive");
  const label = memo.display_id ? `Credit memo ${memo.display_id}` : "Credit memo";
  return {
    postingDate: memo.issue_date,
    memo: `${label} posting`,
    lines: [
      { account_id: memo.account_id, debit_or_credit: "debit", amount_cents: amount, description: `${label} — income reduced`, source_transaction_line_id: null, relationship_role: "source_transaction" },
      { account_id: ar, debit_or_credit: "credit", amount_cents: amount, description: `${label} AR`, source_transaction_line_id: null, relationship_role: "source_transaction" },
    ],
  };
}

async function buildCustomerRefundLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const res = await client.query<{
    id: string; display_id: string; refund_date: string; amount_cents: number; bank_ledger_account_id: string;
    voided_at: string | null; method: string; reference: string | null; memo_label: string | null;
  }>(
    `SELECT r.id::text, r.display_id, r.refund_date::text, r.amount_cents::bigint AS amount_cents, r.bank_ledger_account_id::text,
            r.voided_at::text, r.method, r.reference, cm.display_id AS memo_label
       FROM accounting.customer_refunds r
       JOIN accounting.credit_memos cm ON cm.id = r.credit_memo_id AND cm.operating_company_id = r.operating_company_id
      WHERE r.operating_company_id = $1::uuid AND r.id::text = $2
      LIMIT 1
      FOR UPDATE OF r`,
    [operatingCompanyId, sourceId]
  );
  const refund = res.rows[0];
  if (!refund) throw new PostingEngineError("SOURCE_NOT_FOUND", "Customer refund not found");
  if (refund.voided_at) throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Voided customer refund is not posting-eligible");
  const ar = await resolveArAccountForCompany(client, operatingCompanyId);
  if (!ar) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "AR account mapping is missing");
  const amount = Number(refund.amount_cents ?? 0);
  if (amount <= 0) throw new PostingEngineError("UNBALANCED_ENTRY", "Customer refund amount_cents must be positive");
  const label = `Refund ${refund.display_id}${refund.memo_label ? ` of credit memo ${refund.memo_label}` : ""}`;
  const via = `${refund.method}${refund.reference ? ` ${refund.reference}` : ""}`;
  return {
    postingDate: refund.refund_date,
    memo: `${label} (${via})`,
    lines: [
      { account_id: ar, debit_or_credit: "debit", amount_cents: amount, description: `${label} — customer credit cleared`, source_transaction_line_id: null, relationship_role: "source_transaction" },
      { account_id: refund.bank_ledger_account_id, debit_or_credit: "credit", amount_cents: amount, description: `${label} — paid by ${via}`, source_transaction_line_id: null, relationship_role: "source_transaction" },
    ],
  };
}

async function buildVendorRefundLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const res = await client.query<{
    id: string; display_id: string; refund_date: string; amount_cents: number; bank_ledger_account_id: string;
    voided_at: string | null; method: string; reference: string | null; credit_label: string | null;
  }>(
    `SELECT r.id::text, r.display_id, r.refund_date::text, r.amount_cents::bigint AS amount_cents, r.bank_ledger_account_id::text,
            r.voided_at::text, r.method, r.reference, vc.display_id AS credit_label
       FROM accounting.vendor_refunds r
       JOIN accounting.vendor_credits vc ON vc.id = r.vendor_credit_id AND vc.operating_company_id = r.operating_company_id
      WHERE r.operating_company_id = $1::uuid AND r.id::text = $2
      LIMIT 1
      FOR UPDATE OF r`,
    [operatingCompanyId, sourceId]
  );
  const refund = res.rows[0];
  if (!refund) throw new PostingEngineError("SOURCE_NOT_FOUND", "Vendor refund not found");
  if (refund.voided_at) throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Voided vendor refund is not posting-eligible");
  const ap = await resolveApAccountForCompany(client, operatingCompanyId);
  if (!ap) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "AP account mapping is missing");
  const amount = Number(refund.amount_cents ?? 0);
  if (amount <= 0) throw new PostingEngineError("UNBALANCED_ENTRY", "Vendor refund amount_cents must be positive");
  const label = `Vendor refund ${refund.display_id}${refund.credit_label ? ` of vendor credit ${refund.credit_label}` : ""}`;
  const via = `${refund.method}${refund.reference ? ` ${refund.reference}` : ""}`;
  return {
    postingDate: refund.refund_date,
    memo: `${label} (${via})`,
    lines: [
      { account_id: refund.bank_ledger_account_id, debit_or_credit: "debit", amount_cents: amount, description: `${label} — received by ${via}`, source_transaction_line_id: null, relationship_role: "source_transaction" },
      { account_id: ap, debit_or_credit: "credit", amount_cents: amount, description: `${label} — vendor credit cleared`, source_transaction_line_id: null, relationship_role: "source_transaction" },
    ],
  };
}

async function buildVendorCreditOverpayLines(
  client: DbClient,
  operatingCompanyId: string,
  sourceId: string
): Promise<PostingDraft> {
  const creditRes = await client.query<{
    id: string;
    display_id: string | null;
    issue_date: string;
    amount_cents: number;
    source_bill_payment_id: string | null;
    account_id: string | null;
    voided_at: string | null;
    status: string;
  }>(
    `
      SELECT
        id::text,
        display_id,
        issue_date::text,
        amount_cents::bigint AS amount_cents,
        source_bill_payment_id::text,
        account_id::text,
        voided_at::text,
        status::text
      FROM accounting.vendor_credits
      WHERE operating_company_id = $1::uuid
        AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const credit = creditRes.rows[0];
  if (!credit) throw new PostingEngineError("SOURCE_NOT_FOUND", "Vendor credit not found");
  if (credit.voided_at || credit.status === "voided") {
    throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Voided vendor credit is not posting-eligible");
  }
  if (!credit.source_bill_payment_id) {
    // ROUND 373.4 — a manual vendor credit reduces what we owe the vendor and the cost it corrects: Dr A/P / Cr the
    // expense account it names. One without an account (a QBO mirror) is not posting-eligible — never guessed.
    if (!credit.account_id) {
      throw new PostingEngineError(
        "VENDOR_CREDIT_NO_ACCOUNT",
        "This vendor credit names no expense account — a manual vendor credit posts Dr A/P / Cr the account it reduces"
      );
    }
    const ap = await resolveApAccountForCompany(client, operatingCompanyId);
    if (!ap) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "AP account mapping is missing");
    const manualAmount = Number(credit.amount_cents ?? 0);
    if (manualAmount <= 0) throw new PostingEngineError("UNBALANCED_ENTRY", "Vendor credit amount_cents must be positive");
    const manualLabel = credit.display_id ? `Vendor credit ${credit.display_id}` : "Vendor credit";
    return {
      postingDate: credit.issue_date,
      memo: `${manualLabel} posting`,
      lines: [
        { account_id: ap, debit_or_credit: "debit", amount_cents: manualAmount, description: `${manualLabel} AP`, source_transaction_line_id: null, relationship_role: "source_transaction" },
        { account_id: credit.account_id, debit_or_credit: "credit", amount_cents: manualAmount, description: `${manualLabel} — expense reduced`, source_transaction_line_id: null, relationship_role: "source_transaction" },
      ],
    };
  }

  const paymentRes = await client.query<{
    from_bank_account_id: string | null;
    cc_account_id: string | null;
    payment_date: string;
    revoked_at: string | null;
  }>(
    `
      SELECT
        from_bank_account_id::text,
        cc_account_id::text,
        payment_date::text,
        revoked_at::text
      FROM accounting.bill_payments
      WHERE operating_company_id = $1::uuid
        AND id::text = $2
      LIMIT 1
    `,
    [operatingCompanyId, credit.source_bill_payment_id]
  );
  const payment = paymentRes.rows[0];
  if (!payment) {
    throw new PostingEngineError("SOURCE_NOT_FOUND", "Vendor credit source bill payment not found");
  }
  if (payment.revoked_at) {
    throw new PostingEngineError("PAYMENT_NOT_POSTING_ELIGIBLE", "Source bill payment is voided");
  }

  const apAccountId = await resolveApAccountForCompany(client, operatingCompanyId);
  if (!apAccountId) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "AP account mapping is missing");

  let cashAccountId: string | null;
  let creditRole: "bank" | "cc" | "operating_bank";
  if (payment.from_bank_account_id) {
    cashAccountId = await resolveBankLedgerAccountId(client, operatingCompanyId, payment.from_bank_account_id);
    if (!cashAccountId) {
      throw new PostingEngineError(
        "ACCOUNT_MAPPING_MISSING",
        `Bank ledger account mapping is missing for from_bank_account_id ${payment.from_bank_account_id}`
      );
    }
    creditRole = "bank";
  } else if (payment.cc_account_id) {
    cashAccountId = payment.cc_account_id;
    creditRole = "cc";
  } else {
    cashAccountId = await resolveDisbursementCashAccountForCompany(client, operatingCompanyId);
    if (!cashAccountId) {
      throw new PostingEngineError(
        "ACCOUNT_MAPPING_MISSING",
        `operating_bank is not bound for operating_company_id=${operatingCompanyId}`
      );
    }
    creditRole = "operating_bank";
  }

  const amount = Number(credit.amount_cents ?? 0);
  if (amount <= 0) {
    throw new PostingEngineError("UNBALANCED_ENTRY", "Vendor credit amount_cents must be positive");
  }
  const label = credit.display_id ? `Vendor credit ${credit.display_id}` : "Vendor credit";
  return {
    postingDate: credit.issue_date || payment.payment_date,
    memo: `${label} posting (bill-payment overpay)`,
    lines: [
      {
        account_id: apAccountId,
        debit_or_credit: "debit",
        amount_cents: amount,
        description: `${label} AP`,
        source_transaction_line_id: null,
        relationship_role: "source_transaction",
      },
      {
        account_id: cashAccountId,
        debit_or_credit: "credit",
        amount_cents: amount,
        description: `${label} ${creditRole === "cc" ? "CC liability" : "cash"}`,
        source_transaction_line_id: null,
        relationship_role: "source_transaction",
      },
    ],
  };
}

// ROUND 394 RULING 1 — the advance debit account: the driver's OWN 1245 sub-account, resolved through
// driver_finance.driver_advance_accounts and checked against the advance_recovery role parent. Both
// advance builders use it; a missing link is a named PostingEngineError, never a shared fallback.
async function resolveDriverAdvanceDebitAccount(client: DbClient, operatingCompanyId: string, driverId: string | null): Promise<string> {
  if (!driverId) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "Driver advance has no driver_id to resolve the driver's own Cash-Advance sub-account");
  try {
    return await resolveDriverAdvanceSubAccount(client, operatingCompanyId, driverId);
  } catch (err) {
    if (err instanceof DriverAdvanceAccountError) throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", `${err.code}: ${err.message}`);
    throw err;
  }
}

// Cash advance posting (modeled on buildBillPaymentLines):
//   DEBIT  the cash_advance mapped account (B1 expense_category_account_map, resolved by
//          category + operating_company_id — never hardcoded).
//   CREDIT the operator-chosen source/bank account (creditAccountId, passed by B5's approve
//          path) or, when omitted, the company-default cash-like account (bill_payment fallback).
// Posts only when status='approved'. The central postSourceTransaction emits the audit spine
// (transaction_source_links) and assertBalanced enforces debit==credit.
async function buildCashAdvanceLines(
  client: DbClient,
  operatingCompanyId: string,
  sourceId: string,
  creditAccountId: string | null
): Promise<PostingDraft> {
  const requestRes = await client.query<{
    id: string;
    requested_amount_cents: string;
    driver_id: string;
    status: string;
    posting_date: string;
    display_id: string | null;
    from_bank_account_id: string | null;
  }>(
    `
      SELECT
        id::text,
        requested_amount_cents::bigint,
        driver_id::text,
        status::text,
        COALESCE(reviewed_at, submitted_at, created_at)::date::text AS posting_date,
        display_id,
        from_bank_account_id::text
      FROM driver_finance.cash_advance_requests
      WHERE operating_company_id = $1::uuid
        AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const request = requestRes.rows[0];
  if (!request) throw new PostingEngineError("SOURCE_NOT_FOUND", "Cash advance request not found");
  if (request.status !== "approved") {
    throw new PostingEngineError(
      "ADVANCE_NOT_POSTING_ELIGIBLE",
      `Cash advance request is not posting-eligible (status=${request.status})`
    );
  }

  // ACCT-F2026092584 — pass this function's own client so the read runs on it, not a second
  // withLuciaBypass connection (which needs SET LOCAL ROLE ih35_app — unavailable to some callers).
  // ROUND 394 RULING 1 — Dr the driver's OWN 1245 sub-account (bridge + role-bound parent), never the
  // shared cash_advance category account. An unbound driver fails closed.
  const debitAccountId = await resolveDriverAdvanceDebitAccount(client, operatingCompanyId, request.driver_id);

  // ACCT-F5687 — same precedence as buildDriverAdvanceLines' CHAIN-04 fix (ACCT-F358): an explicit
  // caller-supplied credit_account_id still overrides, THEN the request's own from_bank_account_id
  // resolves via the bank->GL bridge (banking.bank_accounts.ledger_account_id) — fail LOUD if that
  // bank has no bridge, never a silent clearing-account fallback — and only when the request names
  // no bank at all does the ACCT-F345 fail-closed company default apply.
  // ACCT-F5653 — always validate a caller-supplied credit_account_id; calling with null is a no-op
  // (returns null). The if-chain below selects credit account source from the validated result, never
  // from raw user input, so the ownership check is not conditional on user-controlled data.
  const verifiedCallerCreditAccount = await verifyCreditAccountBelongsToCompany(client, operatingCompanyId, creditAccountId);
  let creditAccount: string | null;
  if (verifiedCallerCreditAccount !== null) {
    creditAccount = verifiedCallerCreditAccount;
  } else if (request.from_bank_account_id) {
    creditAccount = await resolveBankLedgerAccountId(client, operatingCompanyId, request.from_bank_account_id);
    if (!creditAccount) {
      throw new PostingEngineError(
        "ACCOUNT_MAPPING_MISSING",
        `Bank ledger account mapping is missing (banking.bank_accounts.ledger_account_id) for from_bank_account_id ${request.from_bank_account_id}`
      );
    }
  } else {
    creditAccount = await resolveDisbursementCashAccountForCompany(client, operatingCompanyId);
    if (!creditAccount) {
      throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "Cash account mapping for cash advance is missing");
    }
  }

  const amount = Number(request.requested_amount_cents);
  // JE-MEMO-STORES-RAW-UUID-AT-POSTER — name the request, not its own uuid.
  const label = request.display_id ? `Cash advance ${request.display_id}` : "Cash advance";
  return {
    postingDate: request.posting_date,
    memo: `${label} posting`,
    lines: [
      {
        account_id: debitAccountId,
        debit_or_credit: "debit",
        amount_cents: amount,
        description: `${label} driver advance`,
        source_transaction_line_id: null,
      },
      {
        account_id: creditAccount,
        debit_or_credit: "credit",
        amount_cents: amount,
        description: `${label} cash`,
        source_transaction_line_id: null,
      },
    ],
  };
}

// B3 — Driver advance / employee-loan disbursement posting (Design 2, modeled on
// buildCashAdvanceLines but reading the disbursement record directly):
//   DEBIT  the cash_advance mapped account (QBO-149 Driver Cash Advance receivable,
//          resolved via the B1 map — never hardcoded).
//   CREDIT the operator-chosen source/bank account (creditAccountId from the disburse
//          call) or the company-default cash-like account when omitted.
// Reads driver_finance.driver_advances directly, so it posts for ANY advance (request-
// backed or direct). Posts only when disbursement_status='disbursed'. The journal
// entry_date = the user-settable posting_date (falls back to disbursed_at / created_at).
// amount is numeric(10,2) DOLLARS → converted to cents. assertBalanced + the central
// transaction_source_links spine apply as for every source type.
async function buildDriverAdvanceLines(
  client: DbClient,
  operatingCompanyId: string,
  sourceId: string,
  creditAccountId: string | null
): Promise<PostingDraft> {
  const advanceRes = await client.query<{
    id: string;
    amount: string;
    driver_id: string;
    disbursement_status: string;
    disbursement_method: string | null;
    posting_date: string | null;
    disbursed_at: string | null;
    created_at: string;
    from_bank_account_id: string | null;
    display_id: string | null;
  }>(
    `
      SELECT
        id::text,
        amount::text,
        driver_id::text,
        disbursement_status::text,
        disbursement_method::text,
        posting_date::text,
        disbursed_at::text,
        created_at::text,
        from_bank_account_id::text,
        display_id
      FROM driver_finance.driver_advances
      WHERE operating_company_id = $1::uuid
        AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const advance = advanceRes.rows[0];
  if (!advance) throw new PostingEngineError("SOURCE_NOT_FOUND", "Driver advance not found");
  if (advance.disbursement_status !== "disbursed") {
    throw new PostingEngineError(
      "ADVANCE_NOT_POSTING_ELIGIBLE",
      `Driver advance is not posting-eligible (disbursement_status=${advance.disbursement_status})`
    );
  }

  // ACCT-F2026092584 — pass this function's own client so the read runs on it, not a second
  // withLuciaBypass connection (which needs SET LOCAL ROLE ih35_app — unavailable to some callers).
  // ROUND 394 RULING 1 — Dr the driver's OWN 1245 sub-account (bridge + role-bound parent), never the
  // shared cash_advance category account. An unbound driver fails closed.
  const debitAccountId = await resolveDriverAdvanceDebitAccount(client, operatingCompanyId, advance.driver_id);

  // ENG-04 (2026-10-24): the advance resolver NEVER credits driver_payroll_clearing (2170).
  // Method routing — what goes where:
  //   wire / direct_bank_transfer / in_person_check / comdata / comchek (EFS) →
  //     from_bank_account_id REQUIRED (refuse null); the GL account comes from the bank→GL bridge.
  //     For EFS (comdata/comchek) the bank account FK maps to the EFS payable vendor account in the GL.
  //   historical_backfill / efectivo / unrecognised →
  //     same bank bridge if from_bank_account_id is set; else operating_bank role fallback.
  //     Driver_payroll_clearing is NEVER the fallback regardless of caller-supplied override.
  // CLS-CASH-OUT-CREDITS-CLEARING-ACCOUNT / LV-ADVANCE-CREDITS-UNDEPOSITED-NOT-THE-BANK — this used to
  // be `creditAccountId ?? resolveDisbursementCashAccountForCompany(...)`, so an advance that named its
  // own from_bank_account_id (stamped at create time) was IGNORED at post time; the credit landed on a
  // company-default account instead of the bank the money actually left, and the bank's own cache was
  // never decremented. Precedence now matches buildBillPaymentLines' CHAIN-04 shape: an explicit
  // caller-supplied credit_account_id still overrides (the disburse route's own operator choice at
  // disbursement time), THEN the advance's own from_bank_account_id resolves via the SAME bank->GL
  // bridge (banking.bank_accounts.ledger_account_id) every other bank-facing poster uses — fail LOUD if
  // that bank has no bridge, never silently fall through to a clearing account. Only when the advance
  // names no bank at all does the existing ACCT-F345 fail-closed company fallback apply.
  const isExternalInstrumentMethod =
    advance.disbursement_method === "wire" ||
    advance.disbursement_method === "direct_bank_transfer" ||
    advance.disbursement_method === "in_person_check" ||
    advance.disbursement_method === "comdata" ||
    advance.disbursement_method === "comchek";
  // ACCT-F5653 — always validate a caller-supplied credit_account_id; null input is a no-op (returns
  // null). Resolution chain below selects source from the validated result, not from raw user input.
  const verifiedCallerCreditAccount = await verifyCreditAccountBelongsToCompany(client, operatingCompanyId, creditAccountId);
  let creditAccount: string | null;
  if (verifiedCallerCreditAccount !== null) {
    creditAccount = verifiedCallerCreditAccount;
  } else if (advance.from_bank_account_id) {
    creditAccount = await resolveBankLedgerAccountId(client, operatingCompanyId, advance.from_bank_account_id);
    if (!creditAccount) {
      throw new PostingEngineError(
        "ACCOUNT_MAPPING_MISSING",
        `Bank ledger account mapping is missing (banking.bank_accounts.ledger_account_id) for from_bank_account_id ${advance.from_bank_account_id}`
      );
    }
  } else if (isExternalInstrumentMethod) {
    // ENG-04: wire/ACH/EFS disbursement with no from_bank_account_id — cannot post without knowing
    // which account the cash left from. from_bank_account_id is required for these methods.
    throw new PostingEngineError(
      "ACCOUNT_MAPPING_MISSING",
      `Driver advance disbursement_method=${advance.disbursement_method} requires from_bank_account_id — cannot resolve credit account without a bank account reference`
    );
  } else {
    creditAccount = await resolveDisbursementCashAccountForCompany(client, operatingCompanyId);
    if (!creditAccount) {
      throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "Cash account mapping for driver advance is missing");
    }
  }
  // ENG-04 hard guard: driver_payroll_clearing (2170) is NEVER a valid credit for an advance posting.
  // This role belongs on bill payments only (§1990–2008). If a caller supplied it via creditAccountId
  // or if the bank→GL bridge somehow mapped to it, reject loudly rather than post silently wrong.
  if (creditAccount) {
    const isClearingAccount = await client.query<{ is_clearing: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM accounting.chart_of_accounts_roles r
          WHERE r.account_id = $1::uuid
            AND r.operating_company_id = $2::uuid
            AND r.role = 'driver_payroll_clearing'
            AND r.is_active
       ) AS is_clearing`,
      [creditAccount, operatingCompanyId]
    );
    if (isClearingAccount.rows[0]?.is_clearing) {
      throw new PostingEngineError(
        "ADVANCE_NOT_POSTING_ELIGIBLE",
        `Driver advance credit account ${creditAccount} has role driver_payroll_clearing — advances never post to clearing; check from_bank_account_id or creditAccountId`
      );
    }
  }

  // posting_date is the user-settable book date; fall back to disbursed_at / created_at.
  const postingDate =
    advance.posting_date ??
    (advance.disbursed_at ? advance.disbursed_at.slice(0, 10) : advance.created_at.slice(0, 10));
  // amount is numeric(10,2) dollars → cents for the ledger.
  const amountCents = Math.round(Number(advance.amount) * 100);
  // JE-MEMO-STORES-RAW-UUID-AT-POSTER — name the advance, not its own uuid.
  const label = advance.display_id ? `Driver advance ${advance.display_id}` : "Driver advance";
  return {
    postingDate,
    memo: `${label} posting`,
    lines: [
      {
        account_id: debitAccountId,
        debit_or_credit: "debit",
        amount_cents: amountCents,
        description: `${label} driver advance`,
        source_transaction_line_id: null,
      },
      {
        account_id: creditAccount,
        debit_or_credit: "credit",
        amount_cents: amountCents,
        description: `${label} cash`,
        source_transaction_line_id: null,
      },
    ],
  };
}

// Driver REIMBURSEMENT immediate pay-out — the OPPOSITE of a driver advance. A reimbursement is money the
// COMPANY owes the DRIVER for out-of-pocket tolls/fuel, paid IMMEDIATELY (no settlement needed). Balanced JE:
//   DEBIT  reimbursement_expense  (role-mapped; same role the settlement poster uses for the aggregate leg)
//   CREDIT the operator-chosen source/bank account (creditAccountId) or the company-default cash-like account.
// Reads driver_finance.driver_reimbursements directly; posts only when status='paid' (the service flips it
// first, then posts — mirrors the two-phase driver_advance disburse). NO new GL math — the standard
// two-leg cash↔expense structure through the same spine as every other source type.
async function buildDriverReimbursementLines(
  client: DbClient,
  operatingCompanyId: string,
  sourceId: string,
  creditAccountId: string | null
): Promise<PostingDraft> {
  const reimbRes = await client.query<{
    id: string;
    amount_cents: string;
    status: string;
    reimbursement_type: string;
    posting_date: string | null;
    paid_at: string | null;
    created_at: string;
    from_bank_account_id: string | null;
  }>(
    `
      SELECT id::text, amount_cents::text, status::text, reimbursement_type::text,
             posting_date::text, paid_at::text, created_at::text, from_bank_account_id::text
      FROM driver_finance.driver_reimbursements
      WHERE operating_company_id = $1::uuid AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const reimb = reimbRes.rows[0];
  if (!reimb) throw new PostingEngineError("SOURCE_NOT_FOUND", "Driver reimbursement not found");
  if (reimb.status !== "paid") {
    throw new PostingEngineError(
      "ADVANCE_NOT_POSTING_ELIGIBLE",
      `Driver reimbursement is not posting-eligible (status=${reimb.status}; must be 'paid')`
    );
  }

  // ROW 0 REIMBURSEMENT-PER-TYPE-GL (owner ruling 2026-09-10): resolved via the SHARED per-type
  // resolver (resolveReimbursementExpenseAccount), so an immediate pay-out and a settlement-close
  // pay-out hit the SAME expense account FOR THE SAME TYPE — fuel/toll/scale/parking/other each get
  // their own owner-mapped account; lumper (and any undesignated type/company) falls back to the
  // original generic 'reimbursement_expense' role, matching the pre-existing behavior exactly.
  const debitAccountId = await resolveReimbursementExpenseAccount(client, operatingCompanyId, reimb.reimbursement_type);
  if (!debitAccountId) {
    throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "No 'reimbursement_expense' role designation for driver reimbursement");
  }
  // ACCT-F5687 — same precedence as buildDriverAdvanceLines' CHAIN-04 fix (ACCT-F358): an explicit
  // caller-supplied credit_account_id still overrides, THEN the reimbursement's own
  // from_bank_account_id resolves via the bank->GL bridge — fail LOUD if that bank has no bridge,
  // never a silent clearing-account fallback — and only when the reimbursement names no bank at all
  // does the ACCT-F345 fail-closed company default apply.
  // ACCT-F5653 — always validate a caller-supplied credit_account_id; null input is a no-op (returns
  // null). Resolution chain below selects source from the validated result, not from raw user input.
  const verifiedCallerCreditAccount = await verifyCreditAccountBelongsToCompany(client, operatingCompanyId, creditAccountId);
  let creditAccount: string | null;
  if (verifiedCallerCreditAccount !== null) {
    creditAccount = verifiedCallerCreditAccount;
  } else if (reimb.from_bank_account_id) {
    creditAccount = await resolveBankLedgerAccountId(client, operatingCompanyId, reimb.from_bank_account_id);
    if (!creditAccount) {
      throw new PostingEngineError(
        "ACCOUNT_MAPPING_MISSING",
        `Bank ledger account mapping is missing (banking.bank_accounts.ledger_account_id) for from_bank_account_id ${reimb.from_bank_account_id}`
      );
    }
  } else {
    creditAccount = await resolveDisbursementCashAccountForCompany(client, operatingCompanyId);
    if (!creditAccount) {
      throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "Cash account mapping for driver reimbursement is missing");
    }
  }

  const postingDate =
    reimb.posting_date ?? (reimb.paid_at ? reimb.paid_at.slice(0, 10) : reimb.created_at.slice(0, 10));
  const amountCents = Math.round(Number(reimb.amount_cents));
  // JE-MEMO-STORES-RAW-UUID-AT-POSTER — driver_reimbursements has no display_id/number column
  // (verified live against prod information_schema), so a per-document identifier still has to come
  // from the id — but the TYPE is real, readable information a bare uuid alone never carried, and
  // keeping a short id suffix (not the full uuid) preserves per-row uniqueness for a memo that would
  // otherwise collide across every reimbursement of the same type.
  const label = reimb.reimbursement_type
    ? `Driver reimbursement (${reimb.reimbursement_type}) ${sourceId.slice(0, 8)}`
    : `Driver reimbursement ${sourceId.slice(0, 8)}`;
  return {
    postingDate,
    memo: `${label} posting`,
    lines: [
      {
        account_id: debitAccountId,
        debit_or_credit: "debit",
        amount_cents: amountCents,
        description: `${label} (${reimb.reimbursement_type})`,
        source_transaction_line_id: null,
      },
      {
        account_id: creditAccount,
        debit_or_credit: "credit",
        amount_cents: amountCents,
        description: `${label} cash`,
        source_transaction_line_id: null,
      },
    ],
  };
}

// ROUND 394 RULING 2 — a driver liability that is a DRIVER RECEIVABLE posts on creation:
//   Dr the receivable role for its type (driver_damage_receivable 1255 / driver_fine_receivable 1256)
//   Cr the matching recovery role (damage_recovery / civil_fines_expense / other_recovery)
// for its original amount (numeric DOLLARS -> cents), dated the day it was created. Both accounts resolve
// through the role table (365.1); an unbound role fails closed. The settlement deduction that recovers it
// credits the receivable; a write-off reverses this entry. Types outside the map (advance/loan post via
// driver_advance; negative_settlement awaits its ruling) are refused, never posted to a guessed account.
async function buildDriverLiabilityLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const res = await client.query<{
    id: string;
    driver_id: string;
    type: string;
    original_amount: string;
    created_at: string;
    voided_at: string | null;
    source_description: string | null;
  }>(
    `
      SELECT id::text, driver_id::text, type::text, original_amount::text, created_at::date::text AS created_at,
             voided_at::text, source_description
      FROM driver_finance.driver_liabilities
      WHERE operating_company_id = $1::uuid AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const liability = res.rows[0];
  if (!liability) throw new PostingEngineError("SOURCE_NOT_FOUND", "Driver liability not found");
  if (liability.voided_at) {
    throw new PostingEngineError("ADVANCE_NOT_POSTING_ELIGIBLE", "Driver liability is voided; a voided liability is never posted");
  }
  const roles = driverReceivableFor(liability.type);
  if (!roles) {
    throw new PostingEngineError(
      "ADVANCE_NOT_POSTING_ELIGIBLE",
      `Driver liability type '${liability.type}' is not a posted driver receivable`
    );
  }
  const receivableAccountId = await resolveRoleAccountOptional(client, operatingCompanyId, roles.receivable);
  if (!receivableAccountId) {
    throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", `No active '${roles.receivable}' role binding for this company`);
  }
  const creditAccountId = await resolveRoleAccountOptional(client, operatingCompanyId, roles.credit);
  if (!creditAccountId) {
    throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", `No active '${roles.credit}' role binding for this company`);
  }
  const amountCents = Math.round(Number(liability.original_amount) * 100);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new PostingEngineError("ADVANCE_NOT_POSTING_ELIGIBLE", "Driver liability amount must be positive");
  }
  const label = `Driver ${liability.type.replace(/_/g, " ")} receivable ${sourceId.slice(0, 8)}`;
  const detail = (liability.source_description ?? "").trim().slice(0, 200) || label;
  return {
    postingDate: liability.created_at,
    memo: `${label} posting`,
    lines: [
      { account_id: receivableAccountId, debit_or_credit: "debit", amount_cents: amountCents, description: detail, source_transaction_line_id: null },
      { account_id: creditAccountId, debit_or_credit: "credit", amount_cents: amountCents, description: detail, source_transaction_line_id: null },
    ],
  };
}

// CHAIN-05 (BLOCK-03) — a categorized bank-feed line → a direction-aware balanced JE. This is the
// GENERALIZATION of BLOCK-6 (bank-driver-advance): the same two-leg cash↔category structure, for ANY
// categorized bank transaction (not just the driver-advance branch). NO new GL math — it reads the row
// the operator already tagged and the bank's cash-GL bridge, then emits the standard double entry.
//
//   CAT  = banking.bank_transactions.categorization_gl_account_id  (the account the operator chose)
//   BANK = banking.bank_accounts.ledger_account_id                 (the source bank's COA register)
//
// DIRECTION IS DRIVEN ONLY BY is_credit — NEVER by the sign of amount_cents (money-out is stored as a
// NEGATIVE amount_cents; we post Math.abs). This mirrors bank-driver-advance.service.ts exactly:
//   is_credit=false (money OUT): DR CAT / CR BANK   (paid an expense / bought an asset / paid a liability)
//   is_credit=true  (money IN):  DR BANK / CR CAT   (deposited revenue / borrowed / received held funds)
// Both legs equal by construction → balanced. Fails CLOSED on any unresolved input (the higher-level
// interlocks — flag, transfer, matched-to-bill, driver-advance cede — live in bank-feed-gl-posting.service).
async function buildBankCategorizationLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const txnRes = await client.query<{
    id: string;
    status: string | null;
    is_credit: boolean;
    amount_cents: string | number | null;
    transaction_date: string;
    categorization_gl_account_id: string | null;
    bank_ledger_account_id: string | null;
    description: string | null;
    categorization_vendor_id: string | null;
  }>(
    `
      SELECT
        bt.id::text,
        bt.status::text,
        bt.is_credit,
        bt.amount_cents::bigint AS amount_cents,
        bt.transaction_date::text AS transaction_date,
        bt.categorization_gl_account_id::text AS categorization_gl_account_id,
        ba.ledger_account_id::text AS bank_ledger_account_id,
        bt.description,
        bt.categorization_vendor_id::text AS categorization_vendor_id
      FROM banking.bank_transactions bt
      LEFT JOIN banking.bank_accounts ba
        ON ba.id = bt.bank_account_id
        AND ba.operating_company_id = bt.operating_company_id
      WHERE bt.operating_company_id = $1::uuid
        AND bt.id::text = $2
      LIMIT 1
      FOR UPDATE OF bt
    `,
    [operatingCompanyId, sourceId]
  );
  const txn = txnRes.rows[0];
  if (!txn) throw new PostingEngineError("SOURCE_NOT_FOUND", "Bank transaction not found");
  if (txn.status !== "categorized") {
    throw new PostingEngineError(
      "BANK_CATEGORIZATION_NOT_POSTING_ELIGIBLE",
      `Bank transaction is not posting-eligible (status=${txn.status ?? "null"}; must be 'categorized')`
    );
  }

  const catAccountId = txn.categorization_gl_account_id;
  if (!catAccountId) {
    throw new PostingEngineError("ACCOUNT_MAPPING_MISSING", "Bank transaction has no categorization_gl_account_id to post against");
  }
  const bankAccountId = txn.bank_ledger_account_id;
  if (!bankAccountId) {
    throw new PostingEngineError(
      "ACCOUNT_MAPPING_MISSING",
      "Source bank account has no linked ledger_account_id (cash-GL bridge) — cannot post the bank leg"
    );
  }

  // Sign landmine: money-out is stored NEGATIVE. Post the magnitude; take direction from is_credit only.
  const amountCents = Math.abs(Number(txn.amount_cents ?? 0));
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    throw new PostingEngineError("BANK_CATEGORIZATION_NOT_POSTING_ELIGIBLE", "Bank transaction has a zero/non-finite amount");
  }

  // JE-MEMO-STORES-RAW-UUID-AT-POSTER / 433-CUR B7 — name the transaction by its bank-statement
  // description only. Uniqueness and reverse drill live on the spine (source_transaction_id), never
  // as an 8-hex suffix in the memo (that suffix was surfacing in Match Description as junk).
  const txnDescription = (txn.description ?? "").trim();
  const label = txnDescription
    ? `Bank categorization: ${txnDescription.slice(0, 80)}`
    : "Bank categorization";
  const moneyIn = txn.is_credit === true;
  // BANK-F3 (ROUND 442.1): the categorize vendor travels onto the category leg so the posting appears in
  // vendor history, the vendor register, and 1099 totals — same as a Bill payment. The bank leg carries no
  // entity. Column already exists; no migration needed.
  const catLine: PostingLineDraft = {
    account_id: catAccountId,
    debit_or_credit: moneyIn ? "credit" : "debit",
    amount_cents: amountCents,
    description: `${label} category`,
    source_transaction_line_id: null,
    entity_uuid: txn.categorization_vendor_id ?? null,
    entity_type: txn.categorization_vendor_id ? "vendor" : null,
  };
  const bankLine: PostingLineDraft = {
    account_id: bankAccountId,
    debit_or_credit: moneyIn ? "debit" : "credit",
    amount_cents: amountCents,
    description: `${label} bank`,
    source_transaction_line_id: null,
  };
  // Order legs debit-first for readability (money-in → bank debit first; money-out → category debit first).
  return {
    postingDate: txn.transaction_date,
    memo: `${label} posting`,
    lines: moneyIn ? [bankLine, catLine] : [catLine, bankLine],
  };
}

// BANKING-GL-COMPLETION — resolve one transfer LEG (from_account_id/to_account_id + its kind) to the GL
// account that leg actually posts against. "bank" legs go through the SAME bank->GL bridge
// (banking.bank_accounts.ledger_account_id) every other bank-facing poster uses (resolveBankLedgerAccountId
// — CHAIN-04's bridge, no new lookup). "cc"/"coa" legs are ALREADY a catalogs.accounts id at transfer-create
// time (transfers.service.ts's validateAccountOwnership only ever validates non-"bank" kinds against
// catalogs.accounts — never banking.bank_accounts), so re-validate it is still active and use it directly.
async function resolveTransferLegAccountId(
  client: DbClient,
  operatingCompanyId: string,
  accountId: string,
  accountKind: "bank" | "cc" | "coa"
): Promise<string | null> {
  if (accountKind === "bank") {
    return resolveBankLedgerAccountId(client, operatingCompanyId, accountId);
  }
  const res = await client.query<{ id: string }>(
    `
      SELECT id::text
      FROM catalogs.accounts
      WHERE id = $1::uuid
        AND operating_company_id = $2::uuid
        AND deactivated_at IS NULL
      LIMIT 1
    `,
    [accountId, operatingCompanyId]
  );
  return res.rows[0]?.id ?? null;
}

// BANKING-GL-COMPLETION — banking.transfers -> balanced JE. Every TransferType (bank_to_bank, cc_payment,
// cash_deposit, owner_contribution, owner_distribution) shares the SAME two-leg shape: DEBIT the
// destination account's GL register, CREDIT the source account's GL register — e.g. transfer_type
// 'cc_payment' (paying down a card balance from a bank account, POST /banking/cc-payments ->
// createTransfer) posts Dr CC-liability (to_account) / Cr bank (from_account). NO new GL math: both legs
// resolve through the SAME account-bridge helper every other banking poster already uses
// (resolveTransferLegAccountId above). Reversal (a revoked transfer) is handled by the generic
// reversePostedSourceTransaction — no transfer-specific reversal logic needed.
async function buildTransferLines(client: DbClient, operatingCompanyId: string, sourceId: string): Promise<PostingDraft> {
  const transferRes = await client.query<{
    id: string;
    transfer_type: string;
    from_account_id: string;
    from_account_kind: "bank" | "cc" | "coa";
    to_account_id: string;
    to_account_kind: "bank" | "cc" | "coa";
    amount_cents: number;
    transfer_date: string;
    memo: string | null;
    revoked_at: string | null;
    reference_number: string | null;
  }>(
    `
      SELECT
        id::text,
        transfer_type::text,
        from_account_id::text,
        from_account_kind::text AS from_account_kind,
        to_account_id::text,
        to_account_kind::text AS to_account_kind,
        amount_cents::bigint,
        transfer_date::text,
        memo,
        revoked_at::text,
        reference_number
      FROM banking.transfers
      WHERE operating_company_id = $1::uuid
        AND id::text = $2
      LIMIT 1
      FOR UPDATE
    `,
    [operatingCompanyId, sourceId]
  );
  const transfer = transferRes.rows[0];
  if (!transfer) throw new PostingEngineError("SOURCE_NOT_FOUND", "Transfer not found");
  if (transfer.revoked_at) {
    throw new PostingEngineError("TRANSFER_NOT_POSTING_ELIGIBLE", "Revoked transfer is not posting-eligible");
  }

  const amountCents = Math.abs(Number(transfer.amount_cents ?? 0));
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    throw new PostingEngineError("TRANSFER_NOT_POSTING_ELIGIBLE", "Transfer has a zero/non-finite amount");
  }

  const debitAccountId = await resolveTransferLegAccountId(client, operatingCompanyId, transfer.to_account_id, transfer.to_account_kind);
  if (!debitAccountId) {
    throw new PostingEngineError(
      "ACCOUNT_MAPPING_MISSING",
      `Transfer destination account has no resolvable GL account (${transfer.to_account_kind} account ${transfer.to_account_id})`
    );
  }
  const creditAccountId = await resolveTransferLegAccountId(client, operatingCompanyId, transfer.from_account_id, transfer.from_account_kind);
  if (!creditAccountId) {
    throw new PostingEngineError(
      "ACCOUNT_MAPPING_MISSING",
      `Transfer source account has no resolvable GL account (${transfer.from_account_kind} account ${transfer.from_account_id})`
    );
  }

  // JE-MEMO-STORES-RAW-UUID-AT-POSTER — name the transfer by its own reference_number when the
  // operator gave it one; the type is real information either way, so it always leads.
  const label = transfer.reference_number
    ? `Transfer (${transfer.transfer_type}) ${transfer.reference_number}`
    : `Transfer (${transfer.transfer_type})`;
  return {
    postingDate: transfer.transfer_date,
    memo: transfer.memo ? `${label} — ${transfer.memo}` : `${label} posting`,
    lines: [
      {
        account_id: debitAccountId,
        debit_or_credit: "debit",
        amount_cents: amountCents,
        description: `${label} destination`,
        source_transaction_line_id: null,
      },
      {
        account_id: creditAccountId,
        debit_or_credit: "credit",
        amount_cents: amountCents,
        description: `${label} source`,
        source_transaction_line_id: null,
      },
    ],
  };
}

async function buildPostingDraft(
  client: DbClient,
  sourceType: PostingSourceType,
  operatingCompanyId: string,
  sourceId: string,
  creditAccountId: string | null = null
): Promise<PostingDraft> {
  if (sourceType === "invoice") return buildInvoiceLines(client, operatingCompanyId, sourceId);
  if (sourceType === "bill") return buildBillLines(client, operatingCompanyId, sourceId);
  if (sourceType === "expense") return buildExpenseLines(client, operatingCompanyId, sourceId);
  if (sourceType === "customer_payment") return buildCustomerPaymentLines(client, operatingCompanyId, sourceId);
  if (sourceType === "customer_payment_deposit") return buildCustomerPaymentDepositSweepLines(client, operatingCompanyId, sourceId);
  if (sourceType === "factoring_advance_deposit") return buildFactoringAdvanceDepositSweepLines(client, operatingCompanyId, sourceId);
  if (sourceType === "bank_deposit") return buildBankDepositLines(client, operatingCompanyId, sourceId);
  if (sourceType === "bill_payment") return buildBillPaymentLines(client, operatingCompanyId, sourceId);
  if (sourceType === "vendor_credit") return buildVendorCreditOverpayLines(client, operatingCompanyId, sourceId);
  if (sourceType === "credit_memo") return buildCreditMemoLines(client, operatingCompanyId, sourceId);
  if (sourceType === "customer_refund") return buildCustomerRefundLines(client, operatingCompanyId, sourceId);
  if (sourceType === "vendor_refund") return buildVendorRefundLines(client, operatingCompanyId, sourceId);
  if (sourceType === "cash_advance") return buildCashAdvanceLines(client, operatingCompanyId, sourceId, creditAccountId);
  if (sourceType === "driver_advance") return buildDriverAdvanceLines(client, operatingCompanyId, sourceId, creditAccountId);
  if (sourceType === "bank_categorization") return buildBankCategorizationLines(client, operatingCompanyId, sourceId);
  if (sourceType === "driver_reimbursement") return buildDriverReimbursementLines(client, operatingCompanyId, sourceId, creditAccountId);
  if (sourceType === "transfer") return buildTransferLines(client, operatingCompanyId, sourceId);
  if (sourceType === "driver_liability") return buildDriverLiabilityLines(client, operatingCompanyId, sourceId);
  throw new PostingEngineError("UNKNOWN_SOURCE_TYPE", `Unknown source type: ${sourceType}`);
}

// ACCT-F348 — failure bookkeeping must never DOWNGRADE a settled batch. The DO UPDATE below was
// unconditional, so an error raised anywhere in a later attempt (the duplicate-key crash this finding
// is about, among others) could stamp `failed` onto the batch of an entry whose journal lines are
// posted and real. The books would then disagree with their own audit trail about whether that money
// reached the ledger. A `posted`/`reversed` batch is terminal in both directions.
async function markBatchFailed(
  actor: Actor,
  operatingCompanyId: string,
  sourceType: PostingSourceType,
  sourceId: string,
  idempotencyKey: string
) {
  await withCurrentUser(actor.userId, async (client) => {
    await client.query(`SELECT set_config('app.operating_company_id', $1::text, true)`, [operatingCompanyId]);
    const postingTemplateId = await resolvePostingTemplateId(client, sourceType, operatingCompanyId);
    await client.query(
      `
        INSERT INTO accounting.posting_batches (
          operating_company_id,
          batch_status,
          source_transaction_type,
          source_transaction_id,
          idempotency_key,
          created_by_user_id,
          posting_template_id,
          source_template_code,
          created_at,
          updated_at
        )
        VALUES ($1::uuid, 'failed', $2, $3, $4, $5::uuid, $6::uuid, $7, now(), now())
        ON CONFLICT (operating_company_id, idempotency_key) WHERE idempotency_key IS NOT NULL
        DO UPDATE SET batch_status = 'failed', updated_at = now()
          WHERE accounting.posting_batches.batch_status NOT IN ('posted', 'reversed')
      `,
      [operatingCompanyId, sourceType, sourceId, idempotencyKey, actor.userId, postingTemplateId, sourceType]
    );
  });
}

type PostingExecCtx = {
  input: PostSourceInput;
  actor: Actor;
  sourceType: PostingSourceType;
  sourceId: string;
  postingPurpose: PostingPurpose;
  idempotencyKey: string;
};

function buildPostingExecCtx(input: PostSourceInput, actor: Actor): PostingExecCtx {
  const sourceType = normalizeSourceType(input.source_transaction_type);
  const sourceId = normalizeSourceId(input.source_transaction_id);
  const postingPurpose: PostingPurpose = input.posting_purpose ?? "initial_post";
  const normalizedLineId = normalizeSourceLineId(input.source_transaction_line_id ?? null);
  const idempotencyLinePart = postingPurpose === "initial_post" ? null : normalizedLineId;
  const idempotencyKey = buildPostingMvpIdempotencyKey({
    operating_company_id: input.operating_company_id,
    source_transaction_type: sourceType,
    source_transaction_id: sourceId,
    source_transaction_line_id: idempotencyLinePart,
    posting_purpose: postingPurpose,
    // Only consumed for `repost`; ignored otherwise, so existing keys are unchanged.
    repost_revision: input.repost_revision ?? null,
  });
  return { input, actor, sourceType, sourceId, postingPurpose, idempotencyKey };
}

// The core posting logic, operating on a CALLER-SUPPLIED client so it can run inside the caller's own
// transaction. Extracted verbatim from the former postSourceTransaction body (no behavior change) so
// P1-BILLPAY-GL can post a bill_payment JE ATOMICALLY with payBill's bank-cache decrement (both commit
// or both roll back — never diverge). Idempotent, balanced, and closed-period-gated exactly as before.
async function executePostingOnClient(client: DbClient, ctx: PostingExecCtx): Promise<PostingResult> {
  const { input, actor, sourceType, sourceId, postingPurpose, idempotencyKey } = ctx;
  await client.query(`SELECT set_config('app.operating_company_id', $1::text, true)`, [input.operating_company_id]);

  const existing = await getExistingPostingResultByIdempotencyKey(
    client,
    input.operating_company_id,
    idempotencyKey,
    postingPurpose,
    sourceType,
    sourceId
  );
  if (existing) return existing;

  const draft = await buildPostingDraft(
    client,
    sourceType,
    input.operating_company_id,
    sourceId,
    input.credit_account_id ?? null
  );
  await ensureOpenPeriod(client, input.operating_company_id, draft.postingDate);
  assertBalanced(draft.lines);

  const postingTemplateId = await resolvePostingTemplateId(client, sourceType, input.operating_company_id);
  // ACCT-F348 — RECLAIM THE BATCH, NEVER INSERT A SECOND ONE UNDER THE SAME KEY.
  //
  // A bare INSERT here made every FAILURE PERMANENT. The idempotency key is deterministic, and
  // markBatchFailed COMMITS a `failed` batch row under that exact key in its own transaction after a
  // post throws. The pre-check above only short-circuits on `posted`/`reversed`, so the next attempt
  // fell through to this INSERT and died on uq_posting_batches_company_idempotency_key — the document
  // could never post again, no matter what was fixed. The failure record poisoned its own retry.
  //
  // Measured on prod 2026-08-11: 11,980 documents carry a `failed` batch with zero GL lines and are
  // therefore un-postable forever. The one that blocked USMCA is bill L-20260810-0003
  // (35b8ce38, $297.60 of real driver pay): postSettlementBillPayment creates the Bill, BILL_GL_POSTING_ENABLED
  // auto-posts it before its bill_lines exist (BILL_LINE_ACCOUNT_UNRESOLVED -> failed batch), then the
  // settlement adds the line and posts explicitly — straight into the duplicate key. That is why
  // driver_settlement_gl_runs / gl_bills were 0 on every entity. bills.service.ts called this state
  // "retriable"; it was not.
  //
  // WHY RECLAIM IS SAFE: a non-terminal batch NEVER owns GL lines. executePostingOnClient runs inside a
  // single transaction (withCurrentUser BEGINs), so a failed attempt rolls its batch AND its lines back
  // together; the only committed non-terminal rows are the line-less ones markBatchFailed writes. The
  // assertion below enforces that rather than trusting it — reclaiming a batch that somehow held lines
  // would attach a second JE's worth of postings to it.
  //
  // WHY THE WHERE CLAUSE: a `posted`/`reversed` batch is settled money and must never be reopened here.
  // If the conflicting row is terminal, DO UPDATE matches nothing, RETURNING is empty, and we resolve it
  // as an existing posting instead (concurrent-writer case: Postgres blocks this upsert on the other
  // transaction's row lock, so we observe its committed result rather than racing it).
  const batch = await client.query<{ id: string }>(
    `
      INSERT INTO accounting.posting_batches (
        operating_company_id,
        batch_status,
        source_transaction_type,
        source_transaction_id,
        idempotency_key,
        created_by_user_id,
        posting_template_id,
        source_template_code,
        created_at,
        updated_at
      )
      VALUES ($1::uuid, 'queued', $2, $3, $4, $5::uuid, $6::uuid, $7, now(), now())
      ON CONFLICT (operating_company_id, idempotency_key) WHERE idempotency_key IS NOT NULL
      DO UPDATE SET batch_status = 'queued',
                    created_by_user_id = EXCLUDED.created_by_user_id,
                    posting_template_id = EXCLUDED.posting_template_id,
                    source_template_code = EXCLUDED.source_template_code,
                    updated_at = now()
        WHERE accounting.posting_batches.batch_status NOT IN ('posted', 'reversed')
      RETURNING id::text
    `,
    [input.operating_company_id, sourceType, sourceId, idempotencyKey, actor.userId, postingTemplateId, sourceType]
  );
  const postingBatchId = batch.rows[0]?.id;
  if (!postingBatchId) {
    // The key is taken by a settled batch. Re-read it: normally that is a concurrent writer that just
    // committed, and its result is the correct answer to return.
    const settled = await getExistingPostingResultByIdempotencyKey(
      client,
      input.operating_company_id,
      idempotencyKey,
      postingPurpose,
      sourceType,
      sourceId
    );
    if (settled) return settled;
    // Terminal batch with no readable lines — corrupt, and reposting would write a JE that the batch
    // does not account for. Fail loud instead of duplicating (prod count of this state: 0).
    throw new PostingEngineError(
      "POSTING_BATCH_SETTLED_WITHOUT_LINES",
      `Posting batch ${idempotencyKey} is already posted/reversed but exposes no journal lines — refusing to post a second entry under a settled key`
    );
  }

  const reclaimedLines = await client.query<{ n: string }>(
    `
      SELECT count(*)::text AS n
      FROM accounting.journal_entry_postings
      WHERE operating_company_id = $1::uuid
        AND posting_batch_id = $2::uuid
    `,
    [input.operating_company_id, postingBatchId]
  );
  if (Number(reclaimedLines.rows[0]?.n ?? "0") > 0) {
    throw new PostingEngineError(
      "POSTING_BATCH_RECLAIM_HAS_LINES",
      `Posting batch ${postingBatchId} was non-terminal but already carries journal lines — refusing to post onto it`
    );
  }

  await client.query(
    `
      UPDATE accounting.posting_batches
      SET batch_status = 'in_progress',
          updated_at = now()
      WHERE id = $1::uuid AND operating_company_id = $2::uuid
    `,
    [postingBatchId, input.operating_company_id]
  );

  // ACCT-F212 — the JE inherits the SOURCE DOCUMENT's sample flag, so subledger and ledger agree.
  const sourceIsSample = await readSourceIsSampleData(client, input.operating_company_id, sourceType, sourceId);

  const journalEntryId = await createJournalEntryHeader(
    client,
    input.operating_company_id,
    draft.postingDate,
    draft.memo,
    actor.userId,
    sourceIsSample,
    sourceType
  );

  const postingIds = await insertPostingLines({
    client,
    operatingCompanyId: input.operating_company_id,
    journalEntryId,
    postingBatchId,
    idempotencyKey,
    sourceType,
    sourceId,
    lines: draft.lines,
    settlement_id: input.settlement_id ?? null,
  });

  await client.query(
    `
      UPDATE accounting.posting_batches
      SET batch_status = 'posted',
          updated_at = now()
      WHERE id = $1::uuid AND operating_company_id = $2::uuid
    `,
    [postingBatchId, input.operating_company_id]
  );

  return {
    result: "posted",
    posting_batch_id: postingBatchId,
    journal_entry_id: journalEntryId,
    journal_entry_posting_ids: postingIds,
    idempotency_key: idempotencyKey,
    posting_purpose: postingPurpose,
    source_transaction_type: sourceType,
    source_transaction_id: sourceId,
    account_resolution_trace: draft.accountResolutionTrace,
  };
}

/**
 * Post a source transaction WITHIN the caller's existing transaction/client (atomic with the caller's
 * other writes). Used by payBill so the bill_payment JE + bank-cache decrement commit or roll back
 * together. Same idempotency + balance + closed-period guarantees as postSourceTransaction; because the
 * caller owns the transaction, a failure rolls back the caller's whole txn (no separate failed-batch
 * record is written — nothing was committed).
 */
export async function postSourceTransactionInClientTx(
  client: DbClient,
  input: PostSourceInput,
  actor: Actor
): Promise<PostingResult> {
  return executePostingOnClient(client, buildPostingExecCtx(input, actor));
}

export async function postSourceTransaction(input: PostSourceInput, actor: Actor): Promise<PostingResult> {
  const ctx = buildPostingExecCtx(input, actor);
  const { sourceType, sourceId, idempotencyKey } = ctx;
  try {
    return await withCurrentUser(actor.userId, (client) => executePostingOnClient(client, ctx));
  } catch (error) {
    // Failure-recording must NEVER mask the original posting error. If markBatchFailed
    // itself throws (e.g. its own SQL/RLS issue), preserve and rethrow the original.
    try {
      if (!(error instanceof PostingEngineError)) {
        await markBatchFailed(actor, input.operating_company_id, sourceType, sourceId, idempotencyKey);
      } else if (
        error.code !== "INVOICE_NOT_POSTING_ELIGIBLE" &&
        error.code !== "BILL_NOT_POSTING_ELIGIBLE" &&
        error.code !== "PAYMENT_NOT_POSTING_ELIGIBLE" &&
        error.code !== "ADVANCE_NOT_POSTING_ELIGIBLE" &&
        error.code !== "BANK_CATEGORIZATION_NOT_POSTING_ELIGIBLE" &&
        error.code !== "TRANSFER_NOT_POSTING_ELIGIBLE" &&
        error.code !== "QBO_BILL_POST_GL_REFUSED" &&
        error.code !== "QBO_BILL_PAYMENT_POST_GL_REFUSED" &&
        error.code !== "EXPENSE_POST_GL_REFUSED" &&
        error.code !== "QBO_CUSTOMER_PAYMENT_POST_GL_REFUSED"
      ) {
        await markBatchFailed(actor, input.operating_company_id, sourceType, sourceId, idempotencyKey);
      }
    } catch (recordError) {
      console.error("[posting-engine] markBatchFailed failed; preserving original error", recordError);
    }
    throw error;
  }
}

/**
 * ACCT-F9877 — CROSS-MECHANISM REVERSAL RECOGNITION.
 *
 * `executeSourceReversalOnClient`'s own idempotency check above (`getPostingBySource(...,
 * "reversal")`) can only see a reversal that was created THROUGH THIS SAME FUNCTION, because it
 * looks for an `accounting.posting_batches` row keyed on this function's own posting-mvp
 * idempotency-key format. A journal entry can also be reversed through a COMPLETELY SEPARATE
 * mechanism — `postVoidReversal`/`reverseJournalEntryNoFlip` (void.service.ts /
 * journal-entries.service.ts), the path a direct JE void and this session's ACCT-F345 WORM
 * correction script both use — which tracks its reversal via `journal_entries.reversed_by_je_id`
 * (or `transaction_source_links` pre-migration) and never touches `posting_batches` at all.
 *
 * Before this fix, that gap meant a source already reversed via the OTHER mechanism looked
 * unreversed to this function, which would then attempt to build a SECOND reversing JE for the
 * same original — live-reproduced on a disposable Neon branch (br-soft-hill-akioslj8,
 * 2026-08-28): `uq_je_reverses_je_id` correctly rejected the duplicate INSERT, but the caller
 * (`voidBillPayment`) surfaced that as a raw, opaque database error instead of a recognized,
 * already-reversed result — exactly the ACCT-F9877 finding.
 *
 * This check runs AFTER the same-mechanism check above finds nothing, and BEFORE any new reversal
 * is built. It reads the ALREADY-COMMITTED cross-mechanism link directly off the original journal
 * entry — no new column, no schema change — and if a reversal already exists there, returns it as
 * a recognized `"reversed"` result instead of proceeding. `posting_batch_id` on the returned result
 * borrows the ORIGINAL's own batch id: no `posting_batches` row exists for a
 * postVoidReversal-created reversal, and grep-confirmed no caller of this function reads
 * `posting_batch_id` off a reversal result (only `journal_entry_id` and
 * `journal_entry_posting_ids` are ever consumed) — this is documentation, never data other code
 * depends on.
 */
async function findCrossMechanismReversal(
  client: DbClient,
  operatingCompanyId: string,
  original: PostingResult
): Promise<PostingResult | null> {
  const headerRes = await client.query<{ reversed_by_je_id: string | null }>(
    `
      SELECT reversed_by_je_id::text
      FROM accounting.journal_entries
      WHERE id = $1::uuid AND operating_company_id = $2::uuid
      LIMIT 1
    `,
    [original.journal_entry_id, operatingCompanyId]
  );
  const reversalJeId = headerRes.rows[0]?.reversed_by_je_id;
  if (!reversalJeId) return null;

  const postingsRes = await client.query<{ id: string }>(
    `
      SELECT id::text
      FROM accounting.journal_entry_postings
      WHERE journal_entry_uuid = $1::uuid AND operating_company_id = $2::uuid
      ORDER BY line_sequence ASC NULLS LAST, created_at ASC
    `,
    [reversalJeId, operatingCompanyId]
  );

  return {
    result: "reversed",
    posting_batch_id: original.posting_batch_id,
    journal_entry_id: reversalJeId,
    journal_entry_posting_ids: postingsRes.rows.map((r) => r.id),
    idempotency_key: original.idempotency_key,
    posting_purpose: "reversal",
    source_transaction_type: original.source_transaction_type,
    source_transaction_id: original.source_transaction_id,
  };
}

async function executeSourceReversalOnClient(
  client: DbClient,
  input: ReverseBatchInput,
  actor: Actor,
  currentBusinessDate: string
): Promise<PostingResult> {
  const sourceType = normalizeSourceType(input.source_transaction_type);
  const sourceId = normalizeSourceId(input.source_transaction_id);

  const original = await getPostingBySource(client, input.operating_company_id, sourceType, sourceId, "initial_post");
  if (!original) throw new PostingEngineError("SOURCE_NOT_FOUND", "No posted batch found to reverse");

  const existingReversal = await getPostingBySource(client, input.operating_company_id, sourceType, sourceId, "reversal");
  if (existingReversal) return existingReversal;

  // ACCT-F9877 — see findCrossMechanismReversal's own header comment. Must run before any new
  // reversal is built, never after: building first and checking second is the exact race that lets
  // a duplicate reversal attempt reach the database in the first place.
  const crossMechanismReversal = await findCrossMechanismReversal(client, input.operating_company_id, original);
  if (crossMechanismReversal) return crossMechanismReversal;

  const originalLines = await client.query<{
    id: string;
    account_id: string;
    class_id: string | null;
    entity_uuid: string | null;
    entity_type: string | null;
    debit_or_credit: "debit" | "credit";
    amount_cents: number;
    description: string | null;
  }>(
    `
      SELECT id::text, account_id::text, class_id::text, entity_uuid::text, entity_type,
             debit_or_credit, amount_cents::bigint, description
      FROM accounting.journal_entry_postings
      WHERE operating_company_id = $1::uuid
        AND reversed_by_line_id IS NULL
        AND reversal_of_line_id IS NULL
        AND (posting_batch_id = $2::uuid OR (source_transaction_type = $3 AND source_transaction_id = $4))
      ORDER BY created_at ASC, line_sequence ASC
    `,
    // AUTH-400 — every LIVE line naming this document, and only those. The batch alone is wrong both ways once anything
    // else touched the document: a line a reclassify already reversed was reversed a SECOND time (rehearsal: expense
    // line 8314452b), and the reclass in-leg now carrying that money was never reversed — a void that left the
    // document's own GL live. Live lines naming one document always balance (every writer posts balanced entries and
    // every reversal names its original); the balance check below refuses if they ever do not.
    [input.operating_company_id, original.posting_batch_id, sourceType, sourceId]
  );
  if (!originalLines.rows.length) throw new PostingEngineError("SOURCE_NOT_FOUND", "No live posted lines found to reverse");
  {
    const net = originalLines.rows.reduce((n, r) => n + (r.debit_or_credit === "debit" ? Number(r.amount_cents) : -Number(r.amount_cents)), 0);
    if (net !== 0) {
      throw new PostingEngineError("REVERSAL_NOT_BALANCED", `The live lines naming ${sourceType} ${sourceId} do not balance (${net}c) — refusing a partial reversal`);
    }
  }

  const headerDate = await client.query<{ entry_date: string }>(
    `
      SELECT je.entry_date::text
      FROM accounting.journal_entries je
      WHERE je.id = $1::uuid
        AND je.operating_company_id = $2::uuid
      LIMIT 1
    `,
    [original.journal_entry_id, input.operating_company_id]
  );
  const originalDate = headerDate.rows[0]?.entry_date;
  if (!originalDate) throw new PostingEngineError("SOURCE_NOT_FOUND", "Original journal entry missing");

  // Canonical closed-period reversal policy (shared with postVoidReversal):
  // open original period -> original date; closed original period -> current company-business date.
  // This prevents a settlement's bill/payment legs from failing PERIOD_LOCKED while its deduction leg
  // posts in the current period. The final ensureOpenPeriod is the fail-closed backstop if even the
  // current company date is closed.
  const cutoff = await client.query<{ cutoff: string | null }>(
    `SELECT accounting.closed_period_cutoff($1::uuid)::text AS cutoff`,
    [input.operating_company_id]
  );
  const reversalDate = resolveReversalDate(originalDate, cutoff.rows[0]?.cutoff ?? null, currentBusinessDate);
  await ensureOpenPeriod(client, input.operating_company_id, reversalDate);

  const idempotencyKey = buildPostingMvpIdempotencyKey({
    operating_company_id: input.operating_company_id,
    source_transaction_type: sourceType,
    source_transaction_id: sourceId,
    source_transaction_line_id: null,
    posting_purpose: "reversal",
  });

  const reversalPostingTemplateId = await resolvePostingTemplateId(client, sourceType, input.operating_company_id);
  const reversalBatch = await client.query<{ id: string }>(
    `
      INSERT INTO accounting.posting_batches (
        operating_company_id,
        batch_status,
        source_transaction_type,
        source_transaction_id,
        idempotency_key,
        created_by_user_id,
        posting_template_id,
        source_template_code,
        created_at,
        updated_at
      )
      VALUES ($1::uuid, 'in_progress', $2, $3, $4, $5::uuid, $6::uuid, $7, now(), now())
      RETURNING id::text
    `,
    [input.operating_company_id, sourceType, sourceId, idempotencyKey, actor.userId, reversalPostingTemplateId, sourceType]
  );
  const reversalBatchId = reversalBatch.rows[0]?.id;
  if (!reversalBatchId) throw new Error("reversal_batch_create_failed");

  // ACCT-F212 — a reversal inherits the SAME flag as the source document it unwinds, exactly as the
  // initial post does. If it did not, reversing a sample posting would leave a real entry with no
  // matching original in a real-money report — the ACCT-F211 contradiction, reproduced here.
  const reversalSourceIsSample = await readSourceIsSampleData(
    client,
    input.operating_company_id,
    sourceType,
    sourceId
  );

  // R-197: a person must be able to read the reversal line — the source document's own number and the
  // original memo, bounded to the register's 200 chars (was "Reversal of <uuid>").
  const reversalLabel = (await sourceDocumentLabel(client, input.operating_company_id, sourceType, sourceId)) ?? sourceType;
  const originalMemo = (await client.query<{ memo: string | null }>(`SELECT memo FROM accounting.journal_entries WHERE id = $1::uuid`, [original.journal_entry_id])).rows[0]?.memo ?? null;
  const reversalMemo = boundJeMemo(`Reversal of ${reversalLabel}${originalMemo ? ` — ${originalMemo}` : ""}`);
  const reversalJeId = await createJournalEntryHeader(
    client,
    input.operating_company_id,
    reversalDate,
    reversalMemo,
    actor.userId,
    reversalSourceIsSample,
    sourceType
  );

  const reversalWrites: PostingLineWrite[] = [];
  let lineSequence = 1;
  for (const row of originalLines.rows) {
    const opposite = row.debit_or_credit === "debit" ? "credit" : "debit";
    // ENG-28 — single posting door: insertPostingLineWithSpine writes the posting row, stamps
    // reversed_by_line_id on the original, and inserts the spine row in one place.
    // PostingLineAlreadyReversedError / PostingLineIsAlreadyAReversalError enforce AUTH-400 inside the writer.
    reversalWrites.push({
      operating_company_id: input.operating_company_id,
      journal_entry_uuid: reversalJeId,
      line_sequence: lineSequence,
      account_id: row.account_id,
      class_id: row.class_id ?? null,
      entity_uuid: row.entity_uuid ?? null,
      entity_type: row.entity_type ?? null,
      debit_or_credit: opposite,
      amount_cents: row.amount_cents,
      description: row.description ? `REVERSAL: ${row.description}` : "REVERSAL",
      source_transaction_type: sourceType,
      source_transaction_id: sourceId,
      source_transaction_line_id: null,
      posting_batch_id: reversalBatchId ?? null,
      idempotency_key: idempotencyKey ?? null,
      reversal_of_line_id: row.id,
      relationship_role: "reversal",
    });
    lineSequence += 1;
  }
  const reversalPostingIds = await postValidatedPostingLinesInClientTx(client as unknown as PostingWriterClient, reversalWrites);
  // LV-INVOICE-VOID-REVERSAL-HAS-NO-JE-LINKAGE — link the reversal to its original AT THE JOURNAL-ENTRY
  // level, both directions. The LINE level was already linked (reversal_of_line_id / reversed_by_line_id
  // above); the JE level was not, so the pair was discoverable only by string-parsing the memo
  // `Reversal of <uuid>`.
  //
  // WHY A MEMO IS NOT A LINK: counting journal_entries with voided_at IS NOT NULL is 0 — no journal
  // entry is ever voided in place, because reversal-by-new-JE is the only mechanism WORM permits.
  // That makes reverses_je_id / reversed_by_je_id THE ONLY machine-readable audit link between a JE
  // and its reversal, and a NULL makes the reversal invisible to every structural query. Measured on
  // prod 2026-08-08: 26 JEs carry a "Reversal of …" memo, only 24 carry the FK, and one of the two
  // memo-only rows (8fd32bec, USMCA bill-payment void) was created THAT DAY — a live path, not
  // historical residue.
  //
  // This is not academic: my own ACCT-F251 sweep had to fall back to memo-matching to find unreversed
  // voided bills, precisely because this FK could not be trusted. A guard that greps memos is a guard
  // that breaks the day someone rewords a memo.
  await client.query(
    `
      UPDATE accounting.journal_entries
      SET reverses_je_id = $2::uuid,
          updated_at = now()
      WHERE id = $1::uuid
        AND operating_company_id = $3::uuid
        AND reverses_je_id IS NULL
    `,
    [reversalJeId, original.journal_entry_id, input.operating_company_id]
  );
  // ROUND 368.2(b) — a bank line that names this journal entry goes back to For review (match kept, release recorded) before it dies.
  await releaseBankLinesNamingDocument(client as never, { operatingCompanyId: input.operating_company_id, pointerColumn: "matched_journal_entry_id", documentId: original.journal_entry_id }, {
    userId: null,
    reason: `journal entry ${original.journal_entry_id} reversed by ${reversalJeId}`,
  });
  await client.query(
    `
      UPDATE accounting.journal_entries
      SET reversed_by_je_id = $2::uuid,
          updated_at = now()
      WHERE id = $1::uuid
        AND operating_company_id = $3::uuid
        AND reversed_by_je_id IS NULL
    `,
    [original.journal_entry_id, reversalJeId, input.operating_company_id]
  );

  await client.query(
    `UPDATE accounting.posting_batches SET batch_status = 'reversed', updated_at = now() WHERE id = $1::uuid AND operating_company_id = $2::uuid`,
    [original.posting_batch_id, input.operating_company_id]
  );
  await client.query(
    `UPDATE accounting.posting_batches SET batch_status = 'posted', updated_at = now() WHERE id = $1::uuid AND operating_company_id = $2::uuid`,
    [reversalBatchId, input.operating_company_id]
  );
  return {
    result: "reversed",
    posting_batch_id: reversalBatchId,
    journal_entry_id: reversalJeId,
    journal_entry_posting_ids: reversalPostingIds,
    idempotency_key: idempotencyKey,
    posting_purpose: "reversal",
    source_transaction_type: sourceType,
    source_transaction_id: sourceId,
  };
}

/**
 * Reverse a posted source inside the caller's existing transaction. This is the reversal counterpart
 * to postSourceTransactionInClientTx and carries the same deterministic posting-batch idempotency,
 * source links, line-level reversal links, and closed-period policy. A caller can therefore reverse a
 * multi-leg workflow atomically: any failed leg rolls every preceding leg back.
 */
export async function reversePostedSourceTransactionInClientTx(
  client: DbClient,
  input: ReverseBatchInput,
  actor: Actor,
  currentBusinessDate: string
): Promise<PostingResult> {
  return executeSourceReversalOnClient(client, input, actor, currentBusinessDate);
}

export async function reversePostedSourceTransaction(input: ReverseBatchInput, actor: Actor): Promise<PostingResult> {
  const currentBusinessDate = todayIso();
  return withCurrentUser(actor.userId, async (client) => {
    await client.query(`SELECT set_config('app.operating_company_id', $1::text, true)`, [input.operating_company_id]);
    return executeSourceReversalOnClient(client, input, actor, currentBusinessDate);
  });
}

export async function runPostingEngineMvpBackfill(input: BackfillInput, actor: Actor) {
  const totals = {
    posted: 0,
    already_posted: 0,
    failed: 0,
    // CHAIN-06 GAP #1 — count invoices deliberately skipped because the per-entity kill switch is OFF,
    // so the sweep is auditable (skipped != failed).
    skipped_invoice_ar_disabled: 0,
    by_source: {
      invoice: 0,
      bill: 0,
      customer_payment: 0,
      bill_payment: 0,
    } as Record<PostingSourceType, number>,
    errors: [] as Array<{ source_transaction_type: PostingSourceType; source_transaction_id: string; error: string }>,
  };

  const ids = await withCurrentUser(actor.userId, async (client) => {
    await client.query(`SELECT set_config('app.operating_company_id', $1::text, true)`, [input.operating_company_id]);
    const invoices = await client.query<{ id: string }>(
      `
        SELECT id::text
        FROM accounting.invoices
        WHERE operating_company_id = $1::uuid
          AND status IN ('sent', 'partial', 'paid', 'factored')
      `,
      [input.operating_company_id]
    );
    const bills = await client.query<{ id: string }>(
      `
        SELECT id::text
        FROM accounting.bills
        WHERE operating_company_id = $1::uuid
          AND COALESCE(revoked_at::text, '') = ''
          AND status NOT IN ('void', 'voided')
      `,
      [input.operating_company_id]
    );
    const customerPayments = await client.query<{ id: string }>(
      `
        SELECT id::text
        FROM accounting.payments
        WHERE operating_company_id = $1::uuid
          AND voided_at IS NULL
      `,
      [input.operating_company_id]
    );
    const billPayments = await client.query<{ id: string }>(
      `
        SELECT id::text
        FROM accounting.bill_payments
        WHERE operating_company_id = $1::uuid
          AND revoked_at IS NULL
          AND status <> 'void'
          -- SETTLEMENT-BILL-PAYMENT: skip non-cash settlement-deduction payments (GL owned by the
          -- settlement deduction JE; posting them here would double-reduce A/P + credit phantom cash).
          AND COALESCE(settlement_deduction_noncash, false) = false
      `,
      [input.operating_company_id]
    );
    return {
      invoice: invoices.rows.map((r) => r.id),
      bill: bills.rows.map((r) => r.id),
      customer_payment: customerPayments.rows.map((r) => r.id),
      bill_payment: billPayments.rows.map((r) => r.id),
    };
  });

  // cash_advance is intentionally excluded from batch backfill — it posts via B5's explicit
  // approve path (which supplies the credit account), not this unposted-source sweep.
  const sourceOrder = ["invoice", "bill", "customer_payment", "bill_payment"] as const;
  for (const sourceType of sourceOrder) {
    // CHAIN-06 GAP #1 — invoice A/R stays behind the per-entity kill switch. When it is not explicitly
    // enabled for this entity, do NOT post any invoices (no-op) — same behavior as the MVP post route's OFF path.
    if (sourceType === "invoice" && input.invoiceArPostingEnabled !== true) {
      totals.skipped_invoice_ar_disabled += ids.invoice.length;
      continue;
    }
    for (const sourceId of ids[sourceType]) {
      try {
        const result = await postSourceTransaction(
          {
            operating_company_id: input.operating_company_id,
            source_transaction_type: sourceType,
            source_transaction_id: sourceId,
            posting_purpose: "initial_post",
          },
          actor
        );
        if (result.result === "posted") totals.posted += 1;
        if (result.result === "already_posted") totals.already_posted += 1;
        totals.by_source[sourceType] += 1;
      } catch (error) {
        totals.failed += 1;
        totals.errors.push({
          source_transaction_type: sourceType,
          source_transaction_id: sourceId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  return totals;
}

/** A complete entry is the minimum writable unit. Caller owns BEGIN/COMMIT. */
export function postValidatedPostingLinesInClientTx(client: PostingWriterClient, lines: PostingLineWrite[]): Promise<string[]>;
export function postValidatedPostingLinesInClientTx(client: PostingWriterClient, lines: PostingLineWrite[], options: { skipOnIdempotencyConflict?: boolean }): Promise<Array<string | null>>;
export async function postValidatedPostingLinesInClientTx(
  client: PostingWriterClient,
  lines: PostingLineWrite[],
  options: { skipOnIdempotencyConflict?: boolean } = {}
): Promise<Array<string | null>> {
  const first = lines[0];
  if (!first) throw new Error("posting_batch_empty");
  const sequences = new Set<number>();
  let debit = 0n;
  let credit = 0n;
  for (const line of lines) {
    if (line.operating_company_id !== first.operating_company_id || line.journal_entry_uuid !== first.journal_entry_uuid)
      throw new Error("posting_batch_mixed_header_or_company");
    if (!Number.isSafeInteger(line.amount_cents) || line.amount_cents < 0 ||
        !Number.isSafeInteger(line.line_sequence) || line.line_sequence < 1 || sequences.has(line.line_sequence))
      throw new Error("posting_batch_invalid_amount_or_sequence");
    sequences.add(line.line_sequence);
    if (line.debit_or_credit === "debit") debit += BigInt(line.amount_cents);
    else if (line.debit_or_credit === "credit") credit += BigInt(line.amount_cents);
    else throw new Error("posting_batch_invalid_side");
    if (!line.source_transaction_type || !line.source_transaction_id) throw new Error("posting_line_requires_source");
  }
  if (debit <= 0n || debit !== credit) throw new PostingEngineError("UNBALANCED_ENTRY", "Posting batch must have equal positive debits and credits");
  // The header lock serializes writers of this entry; no append can turn an already posted entry into a different one.
  const header = await client.query<{ entry_date: string }>(
    `SELECT entry_date::text FROM accounting.journal_entries
      WHERE id = $1::uuid AND operating_company_id = $2::uuid FOR UPDATE`,
    [first.journal_entry_uuid, first.operating_company_id]);
  if (!header.rows[0]) throw new Error("posting_batch_header_missing_or_cross_company");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(header.rows[0].entry_date)) throw new Error("posting_batch_header_date_invalid");
  const existing = await client.query<Record<string, unknown>>(
    `SELECT * FROM accounting.journal_entry_postings
      WHERE operating_company_id = $1::uuid AND
        (journal_entry_uuid = $2::uuid OR idempotency_key = ANY($3::text[]))`,
    [first.operating_company_id, first.journal_entry_uuid, lines.map(l => l.idempotency_key).filter(Boolean)]);
  if (existing.rows.length) {
    // A retry is all-or-nothing and belongs to the SAME header. Never silently skip one leg or attach an old ID to a new JE.
    const same = options.skipOnIdempotencyConflict && existing.rows.length === lines.length && lines.every(line => {
      const old = existing.rows.find(row => row.idempotency_key === line.idempotency_key && Number(row.line_sequence) === line.line_sequence);
      if (!line.idempotency_key || !old) return false;
      const keys = ["journal_entry_uuid", "account_id", "debit_or_credit", "source_transaction_type", "source_transaction_id",
        "source_transaction_line_id", "posting_batch_id", "class_id", "reversal_of_line_id", "location_id", "settlement_id", "description"] as const;
      return Number(old.amount_cents) === line.amount_cents && keys.every(key => (old[key] ?? null) === (line[key] ?? null)) &&
        (["load_id", "entity_uuid", "entity_type"] as const).every(key => line[key] == null || old[key] === line[key]);
    });
    if (!same) throw new Error("posting_batch_replay_conflict");
    for (const line of lines) {
      const old = existing.rows.find(row => row.idempotency_key === line.idempotency_key && Number(row.line_sequence) === line.line_sequence)!;
      const spine = await client.query<{ id: string }>(
        `SELECT journal_entry_posting_id::text AS id FROM accounting.transaction_source_links
          WHERE operating_company_id = $1::uuid AND journal_entry_posting_id = $2::uuid
            AND linked_object_type = $3 AND linked_object_id = $4 AND relationship_role = $5`,
        [line.operating_company_id, old.id, line.spine_link?.linked_object_type ?? line.source_transaction_type,
          line.spine_link?.linked_object_id ?? line.source_transaction_id, line.relationship_role ?? "source_transaction"]);
      if (!spine.rows[0]) throw new Error("posting_batch_replay_spine_conflict");
    }
    return lines.map(() => null);
  }
  await ensureOpenPeriod(client as DbClient, first.operating_company_id, header.rows[0].entry_date);
  const accountIds = [...new Set(lines.map(line => line.account_id))];
  const accounts = await client.query<{ id: string; deactivated_at: unknown; is_postable: boolean }>(
    `SELECT id::text, deactivated_at, is_postable FROM catalogs.accounts WHERE id = ANY($1::uuid[]) AND operating_company_id = $2::uuid
       FOR SHARE`, [accountIds, first.operating_company_id]);
  if (accounts.rows.length !== accountIds.length) throw new Error("posting_batch_account_missing_inactive_nonpostable_or_cross_company");
  for (const line of lines) {
    const account = accounts.rows.find(row => row.id === line.account_id)!;
    let provenReversal = false;
    if (line.reversal_of_line_id) {
      const original = await client.query<{ account_id: string; debit_or_credit: string; amount_cents: string | number; reversal_of_line_id: string | null; reversed_by_line_id: string | null }>(
        `SELECT account_id::text, debit_or_credit, amount_cents, reversal_of_line_id::text, reversed_by_line_id::text FROM accounting.journal_entry_postings
          WHERE id = $1::uuid AND operating_company_id = $2::uuid
          FOR UPDATE`,
        [line.reversal_of_line_id, line.operating_company_id]);
      const row = original.rows[0];
      if (row?.reversal_of_line_id) throw new PostingLineIsAlreadyAReversalError(line.reversal_of_line_id);
      if (row?.reversed_by_line_id) throw new PostingLineAlreadyReversedError(line.reversal_of_line_id);
      provenReversal = !!row && row.account_id === line.account_id && Number(row.amount_cents) === line.amount_cents &&
        row.debit_or_credit === (line.debit_or_credit === "debit" ? "credit" : "debit");
      if (!provenReversal) throw new Error("posting_batch_reversal_provenance_invalid");
    }
    // Deactivation must not make existing money impossible to reverse. Only that exact original leg is exempt;
    // another ordinary line on the same account still fails the normal account policy.
    if ((account.deactivated_at != null || account.is_postable !== true) && !provenReversal)
      throw new Error("posting_batch_account_missing_inactive_nonpostable_or_cross_company");
  }
  // Preserve caller transaction usability if a later source/spine/reversal check refuses a line.
  await client.query("SAVEPOINT validated_posting_batch");
  try {
    const ids: string[] = [];
    for (const line of lines) ids.push((await writeLine(client, line, { skipOnIdempotencyConflict: false }))!);
    await client.query("RELEASE SAVEPOINT validated_posting_batch");
    return ids;
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT validated_posting_batch");
    await client.query("RELEASE SAVEPOINT validated_posting_batch");
    throw error;
  }
}

async function writeLine(
  client: PostingWriterClient,
  line: PostingLineWrite,
  opts: { skipOnIdempotencyConflict: boolean }
): Promise<string | null> {
  if (!line.source_transaction_type || !line.source_transaction_id) {
    // Fail closed and loudly. A posting with no source cannot be traced, reversed by document, or
    // purged — the exact condition this file exists to make impossible.
    throw new Error(
      `posting_line_requires_source: journal_entry ${line.journal_entry_uuid} line ${line.line_sequence} ` +
        `was written with source_transaction_type=${String(line.source_transaction_type)} ` +
        `source_transaction_id=${String(line.source_transaction_id)}`
    );
  }

  // ROUND 390.1 — A REVERSAL LINE IS TERMINAL. Reversing a line that is itself a reversal re-posts the original's sign
  // and manufactures money that is not owed (measured 2026-10-04: 60 of 60 phantom A/P lines, $2,976.63, were
  // "Void reversal: REVERSAL: …" — the second void reversing the first void's line). Every reversal in the system is
  // written through this function, so it is refused here, by name, before anything is written.
  if (line.reversal_of_line_id) {
    const target = await client.query<{ is_reversal: boolean }>(
      `SELECT reversal_of_line_id IS NOT NULL AS is_reversal FROM accounting.journal_entry_postings WHERE id = $1::uuid`,
      [line.reversal_of_line_id]
    );
    if (target.rows[0]?.is_reversal) {
      throw new PostingLineIsAlreadyAReversalError(line.reversal_of_line_id);
    }
  }

  // D6 — every posting names its entity: the caller's, else its source document's (see resolvePostingSourceEntity).
  if (!line.entity_uuid) {
    const derived = await resolvePostingSourceEntity(client, line);
    if (derived) line = { ...line, entity_uuid: derived.entity_uuid, entity_type: derived.entity_type };
  }
  // LEAD 443.113 I-02 — the invariant is universal: a source type nobody classified is refused (no silent party-less
  // poster). A PARTY_FROM_DOCUMENT document's party was stamped just above whenever the document names one.
  if (postingPartyClass(line.source_transaction_type) === "unclassified") {
    throw new UnclassifiedPostingSourceTypeError(String(line.source_transaction_type));
  }
  // RULING 443.65 #2d — a line on a "Due to / from <party>" account names its party, or it is refused.
  if (!line.entity_uuid) {
    const party = await client.query<{ hit: number }>(
      `SELECT 1 AS hit FROM catalogs.accounts
        WHERE id = $1::uuid AND operating_company_id = $2::uuid AND account_name LIKE 'Due to / from %' LIMIT 1`,
      [line.account_id, line.operating_company_id]
    );
    if (party.rows[0]) throw new RelatedPartyPostingWithoutPartyError(String(line.account_id), String(line.journal_entry_uuid));
  }
  // 443.42 #6 / 443.110 G8 — a Relay fill posting and a factoring lifecycle event carry their document's load
  // (posting_source_load_id cannot reach them).
  if (!line.load_id) {
    const load = await resolvePostingSourceLoad(client, line);
    if (load) line = { ...line, load_id: load };
  }
  // 443.110 G8 — a posting's load is its OWN company's load. A caller naming another company's load is refused by name.
  if (line.load_id) {
    // (A load that does not exist at all is refused by journal_entry_postings_load_id_fkey.)
    const foreign = await client.query<{ foreign_load: number }>(
      `SELECT 1 AS foreign_load FROM mdata.loads WHERE id = $1::uuid AND operating_company_id <> $2::uuid`,
      [line.load_id, line.operating_company_id]
    );
    if (foreign.rows[0]?.foreign_load === 1) {
      throw new PostingLoadOfAnotherCompanyError(String(line.load_id), String(line.operating_company_id));
    }
  }

  const ins = await client.query<{ id: string }>(
    `
      INSERT INTO accounting.journal_entry_postings (
        operating_company_id,
        journal_entry_uuid,
        line_sequence,
        account_id,
        debit_or_credit,
        amount_cents,
        description,
        source_transaction_type,
        source_transaction_id,
        source_transaction_line_id,
        posting_batch_id,
        idempotency_key,
        class_id,
        entity_uuid,
        reversal_of_line_id,
        location_id,
        entity_type,
        load_id,
        settlement_id,
        created_at,
        updated_at
      )
      -- ROUND 363-CC1-A: the load stamp, resolved from this posting's own source document in the
      -- same statement, so it can never disagree with the source it was derived from. A reversal line
      -- carries the load of the line it reverses (its document may already be gone).
      VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5, $6, $7, $8, $9, $10, $11::uuid, $12, $13::uuid, $14::uuid, $15::uuid,
              $16::uuid, $17,
              -- 443.110 G8: a load derived from the source document stamps only when it is this company's load.
              COALESCE($18::uuid, (SELECT sl.id FROM mdata.loads sl
                                    WHERE sl.id = accounting.posting_source_load_id($8::text, $9::text, $10::text, $15::uuid)
                                      AND sl.operating_company_id = $1::uuid)),
              $19::uuid, now(), now())
      ${opts.skipOnIdempotencyConflict
        ? "ON CONFLICT (operating_company_id, idempotency_key, line_sequence) WHERE idempotency_key IS NOT NULL DO NOTHING"
        : ""}
      RETURNING id::text
    `,
    [
      line.operating_company_id,
      line.journal_entry_uuid,
      line.line_sequence,
      line.account_id,
      line.debit_or_credit,
      line.amount_cents,
      line.description,
      line.source_transaction_type,
      line.source_transaction_id,
      line.source_transaction_line_id ?? null,
      line.posting_batch_id ?? null,
      line.idempotency_key ?? null,
      line.class_id ?? null,
      line.entity_uuid ?? null,
      line.reversal_of_line_id ?? null,
      line.location_id ?? null,
      line.entity_type ?? null,
      line.load_id ?? null,
      line.settlement_id ?? null,
    ]
  );

  const postingId = ins.rows[0]?.id;
  if (!postingId) {
    // Only the idempotent variant may come back empty: the same key + line already exists — nothing was written,
    // so there is nothing to link.
    if (opts.skipOnIdempotencyConflict) return null;
    throw new Error("posting_line_insert_failed");
  }

  // AUTH-400 — BOTH DIRECTIONS, ALWAYS, HERE. A reversal line names its original (reversal_of_line_id); the original
  // must name it back (reversed_by_line_id) in the same transaction, or every liveness check reads the original as
  // live and the next void reverses it again. Callers no longer have to remember the second half (reclassify did not).
  // Only an unreversed original is stamped; one already reversed by ANOTHER line refuses the whole write.
  if (line.reversal_of_line_id) {
    const back = await client.query<{ id: string }>(
      `UPDATE accounting.journal_entry_postings
          SET reversed_by_line_id = $2::uuid, updated_at = now()
        WHERE id = $1::uuid AND (reversed_by_line_id IS NULL OR reversed_by_line_id = $2::uuid)
          AND operating_company_id = $3::uuid
        RETURNING id::text`,
      [line.reversal_of_line_id, postingId, line.operating_company_id]
    );
    if (!back.rows[0]) throw new PostingLineAlreadyReversedError(line.reversal_of_line_id);
  }

  await client.query(
    `
      INSERT INTO accounting.transaction_source_links (
        operating_company_id,
        journal_entry_posting_id,
        linked_object_type,
        linked_object_id,
        relationship_role
      )
      VALUES ($1::uuid, $2::uuid, $3, $4, $5)
    `,
    [
      line.operating_company_id,
      postingId,
      line.spine_link?.linked_object_type ?? line.source_transaction_type,
      line.spine_link?.linked_object_id ?? line.source_transaction_id,
      line.relationship_role ?? "source_transaction",
    ]
  );

  return postingId;
}
