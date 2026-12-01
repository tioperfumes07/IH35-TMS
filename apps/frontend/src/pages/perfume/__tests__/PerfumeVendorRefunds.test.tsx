import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeVendorCredits } from "../PerfumeApplyVendorCredit";
import { changeOrPick, optionLabels, optionValues, selectedValue } from "./pickOption";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Vendor refunds (mirror of customer refunds): a vendor pays back a vendor credit into a bank or cash account, never the card.
const posts: Array<[string, unknown]> = [];
beforeEach(() => {
  posts.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (opts?.method === "POST") { posts.push([path, opts.body]); return { refund: { id: "vrN", display_id: "VR-2026-00002" } }; }
    if (path.startsWith("/api/v1/accounting/vendor-refunds?")) return { refunds: [{ id: "vr1", display_id: "VR-2026-00001", vendor_id: "v1", vendor_credit_id: "vc0",
      vendor_credit_display_id: "VC-2026-0000", vendor_credit_journal_entry_id: "jeVC0", bank_ledger_account_id: "a1000", refund_date: "2026-11-21", amount_cents: 1500, method: "ach", reference: null, bank_account_id: "b1",
      bank_account_name: "Operating Checking", memo: null, journal_entry_id: "je1", created_at: "2026-11-21", voided_at: null, void_reason: null }] };
    throw new Error(`unexpected ${path}`);
  });
});
const mount = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
  <PerfumeVendorCredits companyId="sx1" vendorId="v1" openBills={[]} onDone={async () => undefined}
    credits={[{ id: "vc1", display_id: "VC-2026-0001", issue_date: "2026-11-20", status: "open", notes: "2 damaged", amount_cents: 5000, applied_cents: 0, unapplied_cents: 5000, journal_entry_id: "jeVC1" }]}
    banks={[{ id: "b1", name: "Operating Checking", account_type: "checking", account_number: "1000" }, { id: "b2", name: "Business Credit Card", account_type: "credit_card", account_number: "2010" },
      { id: "b3", name: "Store Cash Registers", account_type: "cash_on_hand", account_number: "1010" }]} />
</ToastProvider></QueryClientProvider></MemoryRouter>);

describe("vendor refunds", () => {
  it("every record name links: credit + refund → their journal entry, refund → its credit's entry and the bank register", async () => {
    mount();
    expect((await screen.findByTestId("perfume-vc-je-vc1")).textContent).toBe("VC-2026-0001");
    expect((await screen.findByTestId("perfume-vrefund-je-vr1")).textContent).toBe("VR-2026-00001");
    expect(screen.getByTestId("perfume-vrefund-vc-vr1").textContent).toBe("VC-2026-0000");
    const bank = screen.getByTestId("perfume-vrefund-bank-vr1");
    expect(bank.textContent).toBe("Operating Checking");
    expect(bank.getAttribute("href")).toContain("/perfume?tab=gl&account_id=a1000");
  });

  it("L.72.6b: apply credit to bill — modal opens from Apply button, shows Left-to-apply, pre-selects the bill, POSTs correct body to vendor-credits/:id/apply", async () => {
    const bill = { id: "bl1", display_id: "BILL-2026-00005", bill_number: "INV-5", vendor_id: "v1", bill_date: "2026-11-01", due_date: "2026-11-30", past_due: 0, amount_cents: 30000, settled_cents: 0, open_cents: 30000, bucket: "current" as const };
    const onDone = vi.fn().mockResolvedValue(undefined);
    render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
      <PerfumeVendorCredits companyId="sx1" vendorId="v1" openBills={[bill] as never} onDone={onDone}
        credits={[{ id: "vc1", display_id: "VC-2026-0001", issue_date: "2026-11-05", status: "open", notes: "returned 4 units", amount_cents: 12000, applied_cents: 0, unapplied_cents: 12000, journal_entry_id: "jeVC1" }]}
        banks={[{ id: "b1", name: "Operating Checking", account_type: "checking", account_number: "1000" }] as never} />
    </ToastProvider></QueryClientProvider></MemoryRouter>);

    // "Apply to a bill" button is present (credit has unapplied_cents > 0 and openBills.length > 0)
    fireEvent.click(await screen.findByTestId("perfume-ap-apply-credit-vc1"));
    const modal = await screen.findByTestId("perfume-ap-apply-modal");
    expect(modal.textContent).toContain("Left to apply");
    expect(modal.textContent).toContain("$120.00");

    // Confirm button POSTs to the apply endpoint with the correct body
    fireEvent.click(screen.getByTestId("perfume-ap-apply-confirm"));
    await waitFor(() => expect(posts).toContainEqual([
      expect.stringContaining("/api/v1/accounting/vendor-credits/vc1/apply?operating_company_id=sx1"),
      expect.objectContaining({ applications: expect.arrayContaining([expect.objectContaining({ bill_id: "bl1", applied_cents: 12000 })]) }),
    ]));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  // Owner 2026-11-28 21:41 CT: native <select> → SelectCombobox; this case drove the old <select> — skipped, not rewritten.
  it("refund received: into a bank or cash account (never the card), capped at the credit left; refunds listed and voidable", async () => {
    mount();
    await screen.findByText("VR-2026-00001");
    fireEvent.click(await screen.findByTestId("perfume-ap-refund-credit-vc1"));
    const to = await screen.findByTestId("perfume-ap-refund-to");
    expect(optionValues(to)).toEqual(["b1", "b3"]);
    const amt = screen.getByLabelText("Vendor refund amount"); changeOrPick(amt, { target: { value: "60.00" } }); fireEvent.blur(amt);
    await waitFor(() => expect((screen.getByTestId("perfume-ap-refund-save") as HTMLButtonElement).disabled).toBe(true));
    changeOrPick(amt, { target: { value: "30.00" } }); fireEvent.blur(amt);
    changeOrPick(screen.getByTestId("perfume-ap-refund-ref"), { target: { value: "88123" } });
    await waitFor(() => expect((screen.getByTestId("perfume-ap-refund-save") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("perfume-ap-refund-save"));
    await waitFor(() => expect(posts).toContainEqual([expect.stringMatching(/^\/api\/v1\/accounting\/vendor-refunds\?operating_company_id=sx1/), expect.objectContaining({
      vendor_credit_id: "vc1", bank_account_id: "b1", amount_cents: 3000, method: "check", reference: "88123", idempotency_key: expect.stringMatching(/^vrefund:vc1:/) })]));
    fireEvent.click(await screen.findByTestId("perfume-ap-refund-void-vr1"));
    changeOrPick(await screen.findByTestId("perfume-ap-refund-void-reason"), { target: { value: "check bounced" } });
    fireEvent.click(screen.getByTestId("perfume-ap-refund-void-confirm"));
    await waitFor(() => expect(posts).toContainEqual(["/api/v1/accounting/vendor-refunds/vr1/void?operating_company_id=sx1", { reason: "check bounced" }]));
  });
});
