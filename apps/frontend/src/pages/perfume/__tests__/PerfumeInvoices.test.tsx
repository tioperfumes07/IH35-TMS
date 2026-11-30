/**
 * ScentsX Invoices panel (L.70.1b):
 *   - list with KPI counts + totals row
 *   - customer MultiSelectDropdown filter + ?customer= deep link (Gap 1)
 *   - Receive payments run: toolbar → customer picker → PaymentEntry → one POST with N applications (Gap 2)
 *   - invoice page opens on row click
 *   - customer cell in list is a button that opens ?tab=receivables (Gap 5)
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeInvoicesPanel } from "../PerfumeInvoicesPanel";
import { changeOrPick } from "./pickOption";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

const posts: Array<[string, unknown]> = [];
const gets: string[] = [];

const invRow = (o: Record<string, unknown> = {}) => ({
  id: "i1", display_id: "INV-2026-00001", customer_id: "c1", customer: "SHOPEASY LLC", perfume_company_id: "p1",
  issue_date: "2026-11-27", due_date: "2026-12-27", so_id: null, so_number: null,
  total_cents: 10000, paid_cents: 0, open_cents: 10000, status: "open", overdue: false, days_overdue: null, ...o,
});

const invDetail = {
  invoice: { id: "i1", display_id: "INV-2026-00001", status: "open", customer_id: "c1", customer: "SHOPEASY LLC",
    issue_date: "2026-11-27", due_date: "2026-12-27", total_cents: 10000, paid_cents: 0, open_cents: 10000,
    so_id: null, so_number: null, memo: null, void_reason: null, overdue: false, days_overdue: 0 },
  lines: [{ id: "l1", account_id: "a4000", income_account_number: "4000", income_account_name: "Sales",
    description: "GOOD GIRL 50ml", quantity: 4, unit_amount_cents: 2500, amount_cents: 10000 }],
  payments: [],
  credits: [],
  journal: [{ id: "j1", entry_date: "2026-11-27", memo: "Invoice posting", status: "posted", kind: "invoice",
    lines: [
      { journal_entry_id: "j1", line_sequence: 1, account_id: "a1200", account_number: "1200", account_name: "Accounts Receivable", debit_cents: 10000, credit_cents: 0, description: null },
      { journal_entry_id: "j1", line_sequence: 2, account_id: "a4000", account_number: "4000", account_name: "Sales", debit_cents: 0, credit_cents: 10000, description: null },
    ] }],
};

const customerAcct = {
  as_of: "2026-11-27", days: { d1: 30, d2: 60, d3: 90 }, operating_company_id: "sx1",
  customer: { id: "c1", name: "SHOPEASY LLC", perfume_company_id: "p1", terms_days: 30, credit_limit_cents: 0 },
  buckets: { current: 10000, b1: 0, b2: 0, b3: 0, total: 10000 },
  open_invoices: [{ id: "i1", number: "INV-2026-00001", status: "open", issue_date: "2026-11-27", due_date: "2026-12-27",
    days: 0, total_cents: 10000, paid_cents: 0, open_cents: 10000, bucket: "current", so_id: null, so_number: null, payments: [] }],
  invoices: [], payments: [],
};

beforeEach(() => {
  posts.length = 0; gets.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (opts?.method === "POST" || opts?.method === "PUT") { posts.push([path, opts.body]); return { id: "pm1", display_id: "PMT-2026-00001", amount_unapplied_cents: 0, applications_count: 1 }; }
    gets.push(path);
    if (path === "/api/v1/scentsx/company") return { company: { id: "sx1", code: "SCENTSX", legal_name: "ScentsX LLC" } };
    if (path === "/api/v1/scentsx/invoice-customers") return { customers: [{ id: "c1", name: "SHOPEASY LLC", perfume_company_id: "p1" }, { id: "c2", name: "MIAMI BEAUTY", perfume_company_id: "p2" }] };
    if (path.startsWith("/api/v1/scentsx/invoices?")) return { rows: [invRow()], counts: { all: 1, open: 1, overdue: 0, paid: 0, voided: 0 }, totals: { total_cents: 10000, open_cents: 10000, overdue_cents: 0 }, truncated: false };
    if (path === "/api/v1/scentsx/invoices/i1") return invDetail;
    if (path.startsWith("/api/v1/scentsx/receivables/customers/c1")) return customerAcct;
    throw new Error(`unexpected ${path}`);
  });
});

function Where() { const l = useLocation(); return <div data-testid="where">{l.search}</div>; }
const mount = (url = "/perfume?tab=invoices") => render(
  <MemoryRouter initialEntries={[url]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
    <Routes><Route path="/perfume" element={<><PerfumeInvoicesPanel /><Where /></>} /></Routes>
  </ToastProvider></QueryClientProvider></MemoryRouter>);

describe("ScentsX Invoices", () => {
  it("lists invoices with KPI counts and totals; customer MultiSelectDropdown filters the query", async () => {
    mount();
    expect(await screen.findByText("INV-2026-00001")).toBeTruthy();
    expect(screen.getByTestId("perfume-invoices-totals").textContent).toMatch(/1 invoice/);
    // Vendor (customer) is an entity filter → multi-select.
    await waitFor(() => expect(gets).toContain("/api/v1/scentsx/invoice-customers"));
    fireEvent.click(within(screen.getByTestId("perfume-invoices-customer")).getAllByRole("button")[0]!);
    const menu = await screen.findByRole("group", { name: "Customer" });
    fireEvent.click(within(menu).getByRole("button", { name: /SHOPEASY/ }));
    await waitFor(() => expect(gets.some((g) => g.startsWith("/api/v1/scentsx/invoices?") && g.includes("customer_ids"))).toBe(true));
  });

  it("?customer= deep link pre-filters the list to that customer", async () => {
    mount("/perfume?tab=invoices&customer=c1");
    await waitFor(() => expect(gets.some((g) => g.startsWith("/api/v1/scentsx/invoices?") && g.includes("customer_ids"))).toBe(true));
  });

  it("invoice page: lines, balanced journal (Dr A/R = Cr Sales), customer links to receivables", async () => {
    mount("/perfume?tab=invoices&open=i1");
    const page = await screen.findByTestId("perfume-invoice-page");
    expect(await within(page).findByText("GOOD GIRL 50ml")).toBeTruthy();
    const j = screen.getByTestId("perfume-invoice-journal");
    expect(within(j).getAllByText("$100.00")).toHaveLength(2); // Dr A/R = Cr Sales
    // Customer cell on the page opens receivables account.
    const custLink = screen.getByTestId("perfume-invoice-customer");
    expect(custLink.closest("button")).toBeTruthy();
    fireEvent.click(custLink.closest("button")!);
    await waitFor(() => expect(screen.getByTestId("where").textContent).toMatch(/tab=receivables/));
  });

  it("customer cell in list is a button that opens the customer's receivables account (Gap 5)", async () => {
    mount();
    const custCell = await screen.findByText("SHOPEASY LLC");
    expect(custCell.closest("button")).toBeTruthy(); // DocLink tab="receivables" id={r.customer_id}
    fireEvent.click(custCell.closest("button")!);
    await waitFor(() => expect(screen.getByTestId("where").textContent).toMatch(/tab=receivables.*open=c1|open=c1.*tab=receivables/));
  });

  it("Receive payments run: pick customer → PaymentEntry fires one POST to the payment engine", async () => {
    mount();
    await screen.findByText("INV-2026-00001");
    fireEvent.click(screen.getByTestId("perfume-invoices-receive-run"));
    const panel = await screen.findByTestId("perfume-invoices-receive-run-panel");
    changeOrPick(within(panel).getByTestId("perfume-invoices-receive-customer"), { target: { value: "c1" } });
    const pay = await screen.findByTestId("perfume-ar-payment");
    changeOrPick(within(pay).getByLabelText("Payment amount"), { target: { value: "100.00" } });
    fireEvent.blur(within(pay).getByLabelText("Payment amount"));
    fireEvent.click(within(pay).getByTestId("perfume-ar-pay-oldest"));
    await waitFor(() => expect((within(pay).getByTestId("perfume-ar-pay-save") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(pay).getByTestId("perfume-ar-pay-save"));
    await waitFor(() => expect(posts.some(([p, b]) =>
      p.includes("/api/v1/accounting/payments") &&
      (b as Record<string, unknown>)?.customer_id === "c1" &&
      Array.isArray((b as Record<string, unknown>)?.apply_to)
    )).toBe(true));
  });

  it("closing the Receive panel from the × button hides it", async () => {
    mount();
    await screen.findByText("INV-2026-00001");
    fireEvent.click(screen.getByTestId("perfume-invoices-receive-run"));
    expect(await screen.findByTestId("perfume-invoices-receive-run-panel")).toBeTruthy();
    fireEvent.click(screen.getByTestId("perfume-invoices-receive-close"));
    await waitFor(() => expect(screen.queryByTestId("perfume-invoices-receive-run-panel")).toBeNull());
  });
});
