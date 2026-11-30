import { apiRequest } from "./client";
import { appendStatusList } from "../lib/statusListParams";

// ACCT-F5606 — AR mirror of api/vendor-credits.ts's proven AP shape.

export type CreditMemoStatus = "draft" | "issued" | "applied" | "voided";
export type CreditMemoReason =
  | "damage"
  | "shortage"
  | "rate_dispute"
  | "duplicate_billing"
  | "detention_dispute"
  | "late_delivery"
  | "missing_paperwork"
  | "lumper_receipt_missing"
  | "detention_denied"
  | "factoring_dilution"
  | "unknown_pending_backup"
  | "billing_error_ours"
  | "penalty_assessed"
  | "agreed_concession"
  | "quick_pay_discount"
  | "unauthorized_deduction"
  | "unearned_discount"
  | "rate_underpaid"
  | "other";

export const CREDIT_MEMO_REASONS: Array<{ value: CreditMemoReason; label: string }> = [
  { value: "damage", label: "Damage" },
  { value: "shortage", label: "Shortage" },
  { value: "rate_dispute", label: "Rate dispute" },
  { value: "duplicate_billing", label: "Duplicate billing" },
  { value: "detention_dispute", label: "Detention dispute" },
  { value: "late_delivery", label: "Late delivery (broker backup required)" },
  { value: "missing_paperwork", label: "Missing paperwork / POD / BOL" },
  { value: "lumper_receipt_missing", label: "Missing lumper receipt" },
  { value: "detention_denied", label: "Detention / layover denied" },
  { value: "factoring_dilution", label: "Factoring dilution / reserve take" },
  { value: "unknown_pending_backup", label: "Unknown / backup not received" },
  { value: "billing_error_ours", label: "Our billing error (4955)" },
  { value: "penalty_assessed", label: "Penalty / fine assessed (4980)" },
  { value: "agreed_concession", label: "Agreed concession (4970)" },
  { value: "quick_pay_discount", label: "Quick-pay discount (4970)" },
  { value: "unauthorized_deduction", label: "Unauthorized deduction (1240 chase)" },
  { value: "unearned_discount", label: "Unearned discount (1240 chase)" },
  { value: "rate_underpaid", label: "Rate underpaid (1240 chase)" },
  { value: "other", label: "Other" },
];

export type CreditMemo = {
  id: string;
  customer_id: string;
  /** Joined from mdata.customers (same-opco); list/detail EntityLink label. */
  customer_name?: string | null;
  display_id: string;
  status: CreditMemoStatus;
  reason: CreditMemoReason;
  issue_date: string;
  amount_cents: number;
  amount_applied_cents: number;
  amount_unapplied_cents: number;
  notes: string | null;
  created_at: string;
  created_by_user_id: string | null;
  /** ACCT-F11101 — the SENT invoice this credit memo corrects ("Create credit memo" on the invoice). */
  related_invoice_id?: string | null;
  related_invoice_display_id?: string | null;
  /** The credit memo's own posting (Dr the account it names / Cr A/R). */
  journal_entry_id?: string | null;
};

export type CreditMemoApplication = {
  id: string;
  invoice_id: string;
  invoice_display_id: string | null;
  applied_cents: number;
  applied_at: string;
  voided_at: string | null;
};

export function listCreditMemos(
  operatingCompanyId: string,
  // R-102-B item 5 — "active" is a backend-recognized pseudo-status meaning "exclude voided"
  // (draft/issued/applied are all live states); see credit-memos.routes.ts's listQuerySchema.
  params: { customer_id?: string; related_invoice_id?: string; status?: CreditMemoStatus | "active" | ReadonlyArray<CreditMemoStatus | "active"> }
): Promise<{ credit_memos: CreditMemo[]; voided_count?: number }> {
  const qs = new URLSearchParams({ operating_company_id: operatingCompanyId });
  if (params.customer_id) qs.set("customer_id", params.customer_id);
  if (params.related_invoice_id) qs.set("related_invoice_id", params.related_invoice_id);
  appendStatusList(qs, "status", params.status);
  return apiRequest<{ credit_memos: CreditMemo[]; voided_count?: number }>(`/api/v1/accounting/credit-memos?${qs.toString()}`);
}

export function createCreditMemo(
  operatingCompanyId: string,
  payload: {
    customer_id: string; issue_date?: string; amount_cents: number; reason: CreditMemoReason; account_id: string; notes?: string; display_id?: string;
    /** ACCT-F11101 — the sent invoice it corrects; apply_to_invoice lowers that invoice's open balance (else customer credit). */
    related_invoice_id?: string; apply_to_invoice?: boolean;
  }
): Promise<CreditMemo> {
  return apiRequest<CreditMemo>(
    `/api/v1/accounting/credit-memos?operating_company_id=${encodeURIComponent(operatingCompanyId)}`,
    { method: "POST", body: payload }
  );
}

export function getCreditMemo(
  operatingCompanyId: string,
  creditMemoId: string
): Promise<{ credit_memo: CreditMemo; applications: CreditMemoApplication[] }> {
  return apiRequest<{ credit_memo: CreditMemo; applications: CreditMemoApplication[] }>(
    `/api/v1/accounting/credit-memos/${encodeURIComponent(creditMemoId)}?operating_company_id=${encodeURIComponent(operatingCompanyId)}`
  );
}

export function applyCreditMemo(
  operatingCompanyId: string,
  creditMemoId: string,
  applications: Array<{ invoice_id: string; applied_cents: number }>
): Promise<{ applicationIds: string[] }> {
  return apiRequest<{ applicationIds: string[] }>(
    `/api/v1/accounting/credit-memos/${encodeURIComponent(creditMemoId)}/apply?operating_company_id=${encodeURIComponent(operatingCompanyId)}`,
    { method: "POST", body: { applications } }
  );
}

export function voidCreditMemo(
  operatingCompanyId: string,
  creditMemoId: string,
  reason: string
): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(
    `/api/v1/accounting/credit-memos/${encodeURIComponent(creditMemoId)}/void?operating_company_id=${encodeURIComponent(operatingCompanyId)}`,
    { method: "POST", body: { reason } }
  );
}
