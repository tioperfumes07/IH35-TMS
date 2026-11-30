import { describe, expect, it, vi } from "vitest";

vi.mock("../bills.service.js", () => ({
  voidBillInClientTx: vi.fn(async () => ({ ok: true, reversal_journal_entry_id: "je-bill-1" })),
  voidBillPaymentInClientTx: vi.fn(async () => ({ ok: true, bill_id: "b1", reversal_journal_entry_id: "je-bp-1" })),
}));
vi.mock("../void.service.js", () => ({
  postVoidReversal: vi.fn(async () => ({
    reversal_journal_entry_id: "je-generic-1",
    reversal_date: "2026-09-22",
    closed_period_reversal: false,
    reversed_line_count: 2,
  })),
}));
vi.mock("../posting-engine.service.js", () => ({
  reversePostedSourceTransactionInClientTx: vi.fn(async () => ({ journal_entry_id: "je-exp-1" })),
}));
// ACCT-F4431310 — the expense case reverses through the ONE document reverser (every live posting, own 'expense' lines +
// a fuel receipt's fuel_event entry); it is unit-tested in expense-void-reversal.test.ts and mocked here.
vi.mock("../expense-void-reversal.js", () => ({
  reverseExpenseDocumentInClientTx: vi.fn(async () => ({ reversal_journal_entry_id: "je-exp-1", reversed: [{ source_type: "expense", source_id: "exp-1", journal_entry_id: "je-exp-1" }] })),
}));
vi.mock("../factoring-posting/poster.service.js", () => ({
  reverseFactoringAdvanceEvent: vi.fn(async () => ({
    reversed: true,
    reversal_journal_entry_id: "je-fac-1",
    original_journal_entry_id: "je-fac-orig",
    reversed_posting_keys: ["funding"],
  })),
}));
vi.mock("../journal-entries.service.js", () => ({
  voidJournalEntry: vi.fn(async () => ({ reversal_journal_entry_id: "je-void-1" })),
}));
vi.mock("../../driver-finance/void-document-callees.service.js", () => ({
  reverseSettlementForVoid: vi.fn(async () => ({
    voidedAt: "2026-09-23T00:00:00.000Z",
    reversalJournalEntryId: "je-settlement-1",
    glReversalResult: "reversed",
    bankTransactionUnmatched: false,
  })),
  reverseDeductionForVoid: vi.fn(async () => ({
    voidedAt: "2026-09-23T00:00:00.000Z",
    reversalJournalEntryId: null,
    outcome: "voided_applied_retained",
  })),
}));

// AUTH-400 — the door stamps the header (whole void); the stamp writers are mocked here and asserted below.
vi.mock("../void-document-stamp.service.js", () => ({
  stampDocumentVoided: vi.fn(async (_c: unknown, p: { documentId: string }) => ({ already_voided: false, voided_at: "2026-10-05T00:00:00.000Z", document_id: p.documentId })),
}));
vi.mock("../payment-void-stamp.service.js", () => ({
  stampCustomerPaymentVoided: vi.fn(async () => ({ already_voided: false })),
}));

import { voidDocument } from "../void-document.service.js";
import { stampDocumentVoided } from "../void-document-stamp.service.js";
import { stampCustomerPaymentVoided } from "../payment-void-stamp.service.js";
import { voidBillInClientTx, voidBillPaymentInClientTx } from "../bills.service.js";
import { postVoidReversal } from "../void.service.js";
import { reversePostedSourceTransactionInClientTx } from "../posting-engine.service.js";
import { reverseFactoringAdvanceEvent } from "../factoring-posting/poster.service.js";
import { reverseExpenseDocumentInClientTx } from "../expense-void-reversal.js";
import { reverseSettlementForVoid, reverseDeductionForVoid } from "../../driver-finance/void-document-callees.service.js";

// 6b66d609fb (ACCT-F443165, #26797) "three expense-void reversal memos interpolate the expense's internal id": the expense
// door now reads expense_number for the reversal memo (expenseVoidReversalMemo), so the client answers that one read with
// the human number; every other query keeps returning nothing, exactly as before.
// 200c10859d (#30052, customer refund engine): the credit-memo door first reads the memo's live refunds
// (liveRefundCentsForCreditMemo) and refuses the void while one is live. The client answers that read with 0 unless the
// id is "cm-refunded", which carries a live $25.00 refund.
const fakeClient = {
  query: vi.fn(async (sql: string, params?: unknown[]) => {
    if (/SELECT expense_number FROM accounting\.expenses/.test(sql)) return { rows: [{ expense_number: "13545-5" }] };
    if (/FROM accounting\.customer_refunds/.test(sql)) return { rows: [{ cents: params?.[1] === "cm-refunded" ? "2500" : "0" }] };
    return undefined;
  }),
} as unknown as Parameters<typeof voidDocument>[0];
const baseInput = {
  operatingCompanyId: "opco-1",
  reason: "test void",
  actor: { userId: "user-1", role: "Owner" },
  currentBusinessDate: "2026-09-22",
};

describe("voidDocument — ROUND 31.2/32.2 dispatcher (not a new reversal engine)", () => {
  it("bill -> calls the EXISTING voidBillInClientTx, never a new GL write", async () => {
    const result = await voidDocument(fakeClient, { ...baseInput, type: "bill", id: "bill-1" });
    expect(voidBillInClientTx).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({ billId: "bill-1", operatingCompanyId: "opco-1" })
    );
    expect(result.reversalJournalEntryId).toBe("je-bill-1");
  });

  it("bill_payment -> calls the EXISTING voidBillPaymentInClientTx", async () => {
    const result = await voidDocument(fakeClient, { ...baseInput, type: "bill_payment", id: "bp-1" });
    expect(voidBillPaymentInClientTx).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({ paymentId: "bp-1" })
    );
    expect(result.reversalJournalEntryId).toBe("je-bp-1");
  });

  it("invoice -> calls the EXISTING generic postVoidReversal with entityType='invoice'", async () => {
    const result = await voidDocument(fakeClient, { ...baseInput, type: "invoice", id: "inv-1" });
    expect(postVoidReversal).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({ entityType: "invoice", entityId: "inv-1" }),
      expect.objectContaining({ userId: "user-1" })
    );
    expect(result.reversalJournalEntryId).toBe("je-generic-1");
  });

  it("prepaid_purchase -> routes through postVoidReversal with entityType='prepaid_purchase'", async () => {
    await voidDocument(fakeClient, { ...baseInput, type: "prepaid_purchase", id: "pp-1" });
    expect(postVoidReversal).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({ entityType: "prepaid_purchase" }),
      expect.anything()
    );
  });

  it("customer_payment -> routes through postVoidReversal with entityType='customer_payment'", async () => {
    await voidDocument(fakeClient, { ...baseInput, type: "customer_payment", id: "cp-1" });
    expect(postVoidReversal).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({ entityType: "customer_payment" }),
      expect.anything()
    );
  });

  it("expense -> reverses through the ONE document reverser (own 'expense' lines via the posting engine; fuel receipt entries too)", async () => {
    const result = await voidDocument(fakeClient, { ...baseInput, type: "expense", id: "exp-1" });
    expect(reverseExpenseDocumentInClientTx).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({ operatingCompanyId: baseInput.operatingCompanyId, expenseId: "exp-1", actorUserId: "user-1", currentBusinessDate: "2026-09-22", expenseReverser: "source" })
    );
    // ROUND 390.3 / 6b66d609fb — the memo a person reads names the expense by its number, never its internal id.
    expect(reverseExpenseDocumentInClientTx).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({ memo: "Void reversal of expense 13545-5: test void" })
    );
    expect(result.reversalJournalEntryId).toBe("je-exp-1");
  });

  it("expense -> nothing live (unposted) is a legitimate zero-reversal void, decided by reading — not a swallowed error", async () => {
    vi.mocked(reverseExpenseDocumentInClientTx).mockResolvedValueOnce({ reversal_journal_entry_id: null, reversed: [] });
    const result = await voidDocument(fakeClient, { ...baseInput, type: "expense", id: "exp-unposted" });
    expect(result.reversalJournalEntryId).toBeNull();
  });

  it("expense -> ANY reversal error (e.g. PERIOD_LOCKED, even SOURCE_NOT_FOUND) throws loud — never swallowed", async () => {
    vi.mocked(reverseExpenseDocumentInClientTx).mockRejectedValueOnce(Object.assign(new Error("period locked"), { code: "PERIOD_LOCKED" }));
    await expect(voidDocument(fakeClient, { ...baseInput, type: "expense", id: "exp-locked" })).rejects.toThrow("period locked");
    vi.mocked(reverseExpenseDocumentInClientTx).mockRejectedValueOnce(Object.assign(new Error("nothing posted"), { code: "SOURCE_NOT_FOUND" }));
    await expect(voidDocument(fakeClient, { ...baseInput, type: "expense", id: "exp-sn" })).rejects.toThrow("nothing posted");
  });

  it("factoring_advance -> calls the EXISTING reverseFactoringAdvanceEvent, its own connection", async () => {
    const result = await voidDocument(fakeClient, { ...baseInput, type: "factoring_advance", id: "fa-1" });
    expect(reverseFactoringAdvanceEvent).toHaveBeenCalledWith(
      expect.objectContaining({ factoring_advance_id: "fa-1", operating_company_id: "opco-1" })
    );
    expect(result.reversalJournalEntryId).toBe("je-fac-1");
  });

  it("journal_entry -> calls the EXISTING voidJournalEntry, its own connection", async () => {
    const result = await voidDocument(fakeClient, { ...baseInput, type: "journal_entry", id: "je-1" });
    expect(result.reversalJournalEntryId).toBe("je-void-1");
  });

  it("credit_memo -> ROUND 373.4: a credit memo POSTS, so the void reverses its posting through the engine (never a null)", async () => {
    const result = await voidDocument(fakeClient, { ...baseInput, type: "credit_memo", id: "cm-1" });
    expect(reversePostedSourceTransactionInClientTx).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({ source_transaction_type: "credit_memo", source_transaction_id: "cm-1" }),
      expect.objectContaining({ userId: "user-1" }),
      "2026-09-22"
    );
    expect(result.reversalJournalEntryId).toBe("je-exp-1");
    expect(result.voidedAt).toBeTruthy();
    expect(fakeClient.query).toHaveBeenCalledWith(
      expect.stringContaining("audit.append_event"),
      expect.arrayContaining(["accounting.credit_memo.voided"])
    );
  });

  it("credit_memo -> one whose GL is owned elsewhere never posted (SOURCE_NOT_FOUND): nothing to reverse, still registered", async () => {
    (reversePostedSourceTransactionInClientTx as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      Object.assign(new Error("nothing posted"), { code: "SOURCE_NOT_FOUND" })
    );
    const result = await voidDocument(fakeClient, { ...baseInput, type: "credit_memo", id: "cm-overpay" });
    expect(result.reversalJournalEntryId).toBeNull();
  });

  it("credit_memo -> a memo with a live customer refund is refused (409) and nothing is reversed", async () => {
    vi.mocked(reversePostedSourceTransactionInClientTx).mockClear();
    await expect(voidDocument(fakeClient, { ...baseInput, type: "credit_memo", id: "cm-refunded" })).rejects.toMatchObject({
      code: "CREDIT_MEMO_HAS_REFUNDS", statusCode: 409,
    });
    expect(reversePostedSourceTransactionInClientTx).not.toHaveBeenCalled();
  });

  it("credit_memo -> any OTHER posting-engine error still throws loud", async () => {
    (reversePostedSourceTransactionInClientTx as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      Object.assign(new Error("period locked"), { code: "PERIOD_LOCKED" })
    );
    await expect(voidDocument(fakeClient, { ...baseInput, type: "credit_memo", id: "cm-locked" })).rejects.toThrow("period locked");
  });

  it("liability -> TASK 18: verified zero posting lines, registers the void, returns reversalJournalEntryId: null (never a guessed reversal, never a silent no-op)", async () => {
    const result = await voidDocument(fakeClient, { ...baseInput, type: "liability", id: "liab-1" });
    expect(result.reversalJournalEntryId).toBeNull();
    expect(result.voidedAt).toBeTruthy();
    expect(fakeClient.query).toHaveBeenCalledWith(
      expect.stringContaining("audit.append_event"),
      expect.arrayContaining(["accounting.liability.voided_no_gl_impact"])
    );
  });

  it("settlement -> calls the EXISTING reverseSettlementForVoid (driver-finance's own callee, VOID-DOCUMENT-CALLEES)", async () => {
    const result = await voidDocument(fakeClient, { ...baseInput, type: "settlement", id: "settle-1" });
    expect(reverseSettlementForVoid).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({ operatingCompanyId: "opco-1", settlementId: "settle-1", reason: "test void" })
    );
    expect(result.reversalJournalEntryId).toBe("je-settlement-1");
  });

  it("deduction -> calls the EXISTING reverseDeductionForVoid, an APPLIED (fully-collected) deduction never reverses", async () => {
    const result = await voidDocument(fakeClient, { ...baseInput, type: "deduction", id: "ded-1" });
    expect(reverseDeductionForVoid).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({ operatingCompanyId: "opco-1", deductionId: "ded-1" })
    );
    // outcome: voided_applied_retained -- the owner-ruled "why would I forgive the debt" branch,
    // never a reversal.
    expect(result.reversalJournalEntryId).toBeNull();
  });

  // AUTH-400 — every document this door reverses is ALSO stamped voided, in the caller's transaction: the bank-line undo
  // and the settlement creator called voidDocument alone and left silent voids (ledger dead, header live).
  it("is WHOLE: expense, invoice, factoring_advance and customer_payment are stamped after their reversal", async () => {
    const cases: Array<[string, string]> = [["expense", "exp-w"], ["invoice", "inv-w"], ["factoring_advance", "fa-w"]];
    for (const [type, id] of cases) {
      vi.mocked(stampDocumentVoided).mockClear();
      await voidDocument(fakeClient, { ...baseInput, type: type as never, id });
      expect(stampDocumentVoided).toHaveBeenCalledWith(
        fakeClient,
        expect.objectContaining({ family: type, documentId: id, voidReason: baseInput.reason, voidedByUserId: "user-1" })
      );
    }
    vi.mocked(stampCustomerPaymentVoided).mockClear();
    await voidDocument(fakeClient, { ...baseInput, type: "customer_payment", id: "cp-w" });
    expect(stampCustomerPaymentVoided).toHaveBeenCalledWith(
      fakeClient,
      expect.objectContaining({ paymentId: "cp-w", userId: "user-1", reason: baseInput.reason })
    );
  });
});
