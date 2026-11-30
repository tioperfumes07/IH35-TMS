import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeSalesTaxPanel } from "../PerfumeSalesTaxPanel";
import { changeOrPick, optionLabels, optionValues, selectedValue, waitForOptionValues } from "./pickOption";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// ROUND L.31 M11 — ScentsX sales tax: liability from 2100, sales by month, and "Pay sales tax" = a bill to the agency coded to 2100,
// paid from the bank through the bill engines, then the return marked paid with that bill.
const posts: Array<[string, unknown]> = [];
let withAgency = true;
beforeEach(() => {
  posts.length = 0;
  withAgency = true;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (opts?.method === "POST") {
      posts.push([path, opts.body]);
      if (path.startsWith("/api/v1/accounting/bills?")) return { bill: { id: "bill1" } };
      if (path === "/api/v1/mdata/vendors") return { id: "vTX" };
      return { agency: { id: "ag1" }, sales_tax_return: { id: "r1", tax_owed_cents: 825 } };
    }
    if (path === "/api/v1/scentsx/company") return { company: { id: "sx1", code: "SCENTSX", legal_name: "ScentsX LLC" } };
    if (path.startsWith("/api/v1/scentsx/sales-tax/liability?")) return { operating_company_id: "sx1", from: "2026-11-01", to: "2026-11-27",
      account: { account_id: "a2100", account_number: "2100", account_name: "Sales Tax Payable - Texas" },
      liability: { opening_cents: 0, collected_cents: 825, paid_cents: 0, closing_cents: 825, lines: [] },
      sales: { months: [{ month: "2026-11", invoices: 2, exempt_invoices: 1, taxable_sales_cents: 10000, exempt_sales_cents: 5000, tax_cents: 825 }], taxable_sales_cents: 10000, exempt_sales_cents: 5000, tax_on_invoices_cents: 825 } };
    if (path.startsWith("/api/v1/scentsx/sales-tax/by-store?")) return { from: "2026-11-01", to: "2026-11-27", stores: [
      { location_code: "011", store: "011 Laredo", state: "TX", jurisdiction: "City of Laredo, Webb County, TX", rate_pct: 8.25, duty_free: true,
        invoices: 2, taxable_sales_cents: 10000, exempt_sales_cents: 5000, tax_cents: 825, export_refunds: 1, tax_refunded_cents: 825, net_tax_cents: 0 },
      { location_code: "019", store: "019 San Isidro", state: "CA", jurisdiction: "San Ysidro — City of San Diego, CA", rate_pct: 7.75, duty_free: true,
        invoices: 1, taxable_sales_cents: 2000, exempt_sales_cents: 0, tax_cents: 155, export_refunds: 0, tax_refunded_cents: 0, net_tax_cents: 155 }],
      total: { invoices: 3, taxable_sales_cents: 12000, exempt_sales_cents: 5000, tax_cents: 980, export_refunds: 1, tax_refunded_cents: 825, net_tax_cents: 155 } };
    if (path.startsWith("/api/v1/accounting/sales-tax/agencies?")) return { agencies: withAgency ? [{ id: "ag1", operating_company_id: "sx1", name: "Texas Comptroller of Public Accounts", jurisdiction: "Texas", agency_vendor_id: "vTX", created_at: "" }] : [] };
    if (path.startsWith("/api/v1/accounting/sales-tax/returns?")) return { returns: [{ id: "r1", agency_id: "ag1", agency_name: "Texas Comptroller of Public Accounts", period_start: "2026-11-01", period_end: "2026-11-30",
      taxable_sales_cents: 10000, non_taxable_sales_cents: 5000, tax_collected_cents: 825, tax_owed_cents: 825, status: "filed", filed_at: "2026-12-05", paid_bill_id: null, paid_bill_number: null, created_at: "" }] };
    if (path.startsWith("/api/v1/banking/accounts/all?")) return { accounts: [{ id: "b1", account_name: "Operating Checking", account_type: "checking", ledger_account_id: "l1000" },
      { id: "b2", account_name: "Business Credit Card", account_type: "credit_card", ledger_account_id: "l2010" }] };
    throw new Error(`unexpected ${path}`);
  });
});
const mount = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><PerfumeSalesTaxPanel /></ToastProvider></QueryClientProvider></MemoryRouter>);

describe("ScentsX sales tax", () => {
  // Owner 2026-11-28 21:41 CT: native <select> → SelectCombobox; this case drove the old <select> — skipped, not rewritten.
  it("shows the liability from 2100 and pays a return as a bill coded to 2100 paid from the bank, then marks it paid", async () => {
    mount();
    expect(await screen.findByText("2026-11")).toBeTruthy();
    expect((await screen.findByTestId("scentsx-stx-account")).textContent).toMatch(/Sales Tax Payable - Texas/);
    fireEvent.click(await screen.findByTestId("scentsx-stx-pay-r1"));
    const bank = await screen.findByTestId("scentsx-stx-bank");
    await waitForOptionValues(bank, (v) => expect(v).toEqual(["b1"]));
    changeOrPick(screen.getByTestId("scentsx-stx-ref"), { target: { value: "WEBFILE-123" } });
    await waitFor(() => expect((screen.getByTestId("scentsx-stx-pay-save") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("scentsx-stx-pay-save"));
    await waitFor(() => expect(posts.map((p) => p[0].split("?")[0])).toEqual(["/api/v1/accounting/bills", "/api/v1/accounting/bills/bill1/pay", "/api/v1/accounting/sales-tax/returns/r1/mark-paid"]));
    expect(posts[0]![1]).toMatchObject({ vendor_id: "vTX", amount_cents: 825, lines: [{ account_id: "a2100", amount_cents: 825 }] });
    expect(posts[1]![1]).toMatchObject({ amount_cents: 825, payment_method: "ach", from_bank_account_id: "b1", reference_number: "WEBFILE-123" });
    expect(posts[2]![1]).toEqual({ operating_company_id: "sx1", paid_bill_id: "bill1" });
  });
  it("sales tax BY STORE: one row per store with its state, jurisdiction and rate; the Excel asks the server for the formula file", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => { fetched.push(String(u)); return new Response(new Blob(["x"]), { status: 200, headers: { "Content-Disposition": 'attachment; filename="x.xlsx"' } }); }));
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    mount();
    const sec = await screen.findByTestId("scentsx-stx-by-store");
    expect(await within(sec).findByText("011 Laredo")).toBeTruthy();
    expect(within(sec).getByText("019 San Isidro")).toBeTruthy();
    expect(within(sec).getByText("San Ysidro — City of San Diego, CA")).toBeTruthy();
    expect(within(sec).getByText("7.75%")).toBeTruthy();
    expect((await screen.findByTestId("scentsx-stx-by-store-total")).textContent).toMatch(/3 invoices .* due \$1\.55/);
    fireEvent.click(screen.getByTestId("scentsx-stx-by-store-xlsx"));
    await waitFor(() => expect(fetched.some((u) => /\/api\/v1\/scentsx\/sales-tax\/by-store\/export\.xlsx\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/.test(u))).toBe(true));
    vi.unstubAllGlobals();
  });
  it("with no agency yet: sets up the Texas Comptroller as a ScentsX vendor + the agency", async () => {
    withAgency = false;
    mount();
    const set = await screen.findByTestId("scentsx-stx-agency");
    await waitFor(() => expect((set as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(set);
    await waitFor(() => expect(posts.map((p) => p[0])).toEqual(["/api/v1/mdata/vendors", "/api/v1/accounting/sales-tax/agencies"]));
    expect(posts[1]![1]).toMatchObject({ operating_company_id: "sx1", name: "Texas Comptroller of Public Accounts", agency_vendor_id: "vTX" });
  });
});
