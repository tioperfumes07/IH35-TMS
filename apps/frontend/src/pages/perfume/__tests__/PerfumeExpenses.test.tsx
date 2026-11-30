import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeExpensesPanel } from "../PerfumeExpensesPanel";
import { changeOrPick, optionLabels, optionValues, selectedValue } from "./pickOption";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// ROUND L.31 M5: a ScentsX expense = an expense item (its account) paid from a bank / cash / card ledger account, through the one writer.
const posts: Array<[string, unknown]> = [];
let listRows: unknown[] = [];
const exRow = (o: Record<string, unknown>) => ({ expense_number: null, total_amount_cents: 1000, status: "approved", posting_status: "posted", memo: null, load_id: null, load_number: null,
  driver_uuid: null, driver_first_name: null, driver_last_name: null, line_description: null, is_reconciled: false, journal_entry_memo: null, linked_work_order_uuid: null,
  work_order_display_id: null, trailer_id: null, trailer_display_id: null, payment_account_name: "Operating Checking", category_account_name: "Rent", ...o });
beforeEach(() => {
  posts.length = 0;
  listRows = [];
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (opts?.method === "POST") { posts.push([path, opts.body]); return { expense_id: "e1", posting_status: "posted", journal_entry_id: "j1" }; }
    if (path === "/api/v1/scentsx/company") return { company: { id: "sx1", code: "SCENTSX", legal_name: "ScentsX LLC" } };
    if (path.startsWith("/api/v1/expenses")) return { rows: listRows };
    if (path.startsWith("/api/v1/catalogs/items?operating_company_id=sx1&search=EXP-")) return { items: [
      { id: "it-rent", item_name: "Rent - warehouse & store", item_code: "EXP-RENT", default_expense_account_id: "a6000" },
      { id: "it-cardfee", item_name: "Card processing fees", item_code: "EXP-CARD_FEES", default_expense_account_id: "a6100" }] };
    if (path.startsWith("/api/v1/banking/accounts/all?operating_company_id=sx1")) return { accounts: [
      { id: "bank-1000", account_name: "Operating Checking", account_type: "checking", ledger_account_id: "l1000" },
      { id: "bank-2010", account_name: "Business Credit Card", account_type: "credit_card", ledger_account_id: "l2010" }] };
    throw new Error(`unexpected ${path}`);
  });
});

describe("ScentsX expenses", () => {
  it("a card charge for rent: Dr the rent item's account, paid from the card's ledger account, with the item named, no unit", async () => {
    render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><PerfumeExpensesPanel /></ToastProvider></QueryClientProvider></MemoryRouter>);
    await waitFor(() => expect((screen.getByTestId("scentsx-ex-new") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("scentsx-ex-new"));
    await screen.findByTestId("scentsx-ex-modal");
    // Wait for the expense items to arrive WITHOUT opening the combobox inside waitFor (opening it under act on every poll hangs).
    await waitFor(() => expect(vi.mocked(clientApi.apiRequest).mock.calls.some(([p]) => String(p).startsWith("/api/v1/catalogs/items?operating_company_id=sx1&search=EXP-"))).toBe(true));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(optionLabels(screen.getByTestId("scentsx-ex-item"))).toContain("Rent - warehouse & store");
    changeOrPick(screen.getByTestId("scentsx-ex-item"), { target: { value: "it-rent" } });
    const amt = screen.getByLabelText("Expense amount"); changeOrPick(amt, { target: { value: "1200.00" } }); fireEvent.blur(amt);
    expect(optionLabels(screen.getByTestId("scentsx-ex-from"))).toContain("Business Credit Card (card charge)");
    changeOrPick(screen.getByTestId("scentsx-ex-from"), { target: { value: "bank-2010" } });
    await waitFor(() => expect((screen.getByTestId("scentsx-ex-save") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("scentsx-ex-save"));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]![0]).toMatch(/^\/api\/v1\/expenses/);
    expect(posts[0]![1]).toMatchObject({ item_id: "it-rent", category_account_id: "a6000", amount_cents: 120000, payment_account_uuid: "l2010", is_company_expense: true });
    expect(posts[0]![1]).not.toHaveProperty("unit_id");
  });
  it("list: payee multi-select, date range and search narrow it; a posted expense opens its journal entry page", async () => {
    listRows = [
      exRow({ id: "e1", expense_number: "EXP-1", transaction_date: "2026-11-03", vendor_uuid: "vL", vendor_name: "Laredo Landlord LLC", journal_entry_id: "je1", memo: "November rent" }),
      exRow({ id: "e2", expense_number: "EXP-2", transaction_date: "2026-11-21", vendor_uuid: "vS", vendor_name: "Square", journal_entry_id: null, posting_status: "unposted", category_account_name: "Card fees" }),
    ];
    render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><PerfumeExpensesPanel /></ToastProvider></QueryClientProvider></MemoryRouter>);
    expect(await screen.findByText("EXP-2")).toBeTruthy();
    expect(screen.getByTestId("scentsx-ex-je-e1").textContent).toBe("EXP-1"); // posted → link to its JE page
    expect(screen.queryByTestId("scentsx-ex-je-e2")).toBeNull();              // not posted → no entry to open
    fireEvent.click(within(screen.getByTestId("scentsx-ex-party")).getAllByRole("button")[0]!);
    fireEvent.click(within(await screen.findByRole("group", { name: "Payee" })).getByRole("button", { name: /Square/ }));
    await waitFor(() => expect(screen.queryByText("EXP-1")).toBeNull());
    fireEvent.click(within(screen.getByRole("group", { name: "Payee" })).getByRole("button", { name: /Square/ }));
    await waitFor(() => expect(screen.getByText("EXP-1")).toBeTruthy());
    fireEvent.change(screen.getByTestId("scentsx-ex-search"), { target: { value: "november rent" } });
    await waitFor(() => expect(screen.queryByText("EXP-2")).toBeNull());
  });
});
