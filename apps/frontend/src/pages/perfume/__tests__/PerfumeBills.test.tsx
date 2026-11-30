import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeBillsPanel } from "../PerfumeBillsPanel";
import { changeOrPick } from "./pickOption";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-29 22:52 CT: bills screens, combobox filters, creators / wizards, linkage — every write through the one bill engine.
const posts: Array<[string, unknown]> = [];
const gets: string[] = [];
const bill = (o: Record<string, unknown>) => ({ id: "b1", display_id: "BILL-2026-00041", bill_number: "INV-77", vendor_id: "v1", vendor: "Perfume Center Of America", perfume_vendor_id: "pv1",
  bill_date: "2026-11-01", due_date: "2026-11-15", days_past_due: 14, amount_cents: 10000, paid_cents: 0, open_cents: 10000, status: "open", overdue: true,
  purchase_order_id: "po1", po_number: "PO-2026-0007", memo: null, ...o });
beforeEach(() => {
  posts.length = 0; gets.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (opts?.method === "POST") {
      posts.push([path, opts.body]);
      if (path.startsWith("/api/v1/accounting/bills?")) return { bill: { id: "bNEW" } };
      if (path === "/api/v1/mdata/vendors") return { id: "vNEW" };
      if (path.startsWith("/api/v1/accounting/vendor-credits?")) return { id: "vc1" };
      return { ok: true };
    }
    gets.push(path);
    if (path === "/api/v1/scentsx/company") return { company: { id: "sx1", code: "SCENTSX", legal_name: "ScentsX LLC" } };
    if (path === "/api/v1/scentsx/bill-vendors") return { vendors: [{ id: "v1", name: "Perfume Center Of America", perfume_vendor_id: "pv1" }, { id: "v2", name: "Miami Trading Zone", perfume_vendor_id: null }] };
    if (path === "/api/v1/scentsx/bill-accounts") return { accounts: [{ id: "a5100", account_number: "5100", account_name: "Freight In", account_type: "cogs" }, { id: "a6200", account_number: "6200", account_name: "Customs Broker", account_type: "expense" }] };
    if (path === "/api/v1/scentsx/bank-accounts") return { banks: [{ id: "bk1", name: "Operating Checking", account_type: "checking", account_number: "1000" }] };
    if (path.startsWith("/api/v1/scentsx/bills?")) return { rows: [bill({}), bill({ id: "b2", display_id: "BILL-2026-00042", vendor_id: "v2", vendor: "Miami Trading Zone", purchase_order_id: null, po_number: null, overdue: false, days_past_due: -5, open_cents: 2500, amount_cents: 2500 })],
      counts: { all: 2, open: 2, overdue: 1, paid: 0, voided: 0 }, totals: { amount_cents: 12500, open_cents: 12500, overdue_cents: 10000 }, truncated: false };
    if (path === "/api/v1/scentsx/bills/b1") return { bill: { ...bill({ paid_cents: 4000, open_cents: 6000, status: "partial" }), voided_reason: null },
      lines: [{ id: "l1", line_sequence: 1, description: "4 x Bill EDP", account_id: "a1200", account_number: "1200", account_name: "Inventory", amount_cents: 10000, quantity: null, rate_cents: null, item_id: null }],
      payments: [{ id: "p1", date: "2026-11-20", method: "check", check_number: "7001", reference_number: null, amount_cents: 4000, bank_account_id: "bk1", paid_from: "Operating Checking", voided: false, void_reason: null }],
      credits: [], journal: [{ id: "j1", entry_date: "2026-11-01", memo: "Bill BILL-2026-00041", status: "posted", kind: "bill",
        lines: [{ journal_entry_id: "j1", line_sequence: 1, account_number: "1200", account_name: "Inventory", debit_cents: 10000, credit_cents: 0, description: null },
          { journal_entry_id: "j1", line_sequence: 2, account_number: "2000", account_name: "Accounts Payable", debit_cents: 0, credit_cents: 10000, description: null }] }] };
    throw new Error(`unexpected ${path}`);
  });
});
function Where() { const l = useLocation(); return <div data-testid="where">{l.search}</div>; }
const mount = (url = "/perfume?tab=bills") => render(
  <MemoryRouter initialEntries={[url]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
    <Routes><Route path="/perfume" element={<><PerfumeBillsPanel /><Where /></>} /></Routes></ToastProvider></QueryClientProvider></MemoryRouter>);

describe("ScentsX Bills", () => {
  it("lists bills with combobox filters; vendor → its A/P account, PO → the PO, bill → the bill page", async () => {
    mount();
    expect(await screen.findByText("BILL-2026-00041")).toBeTruthy();
    expect(screen.getByTestId("perfume-bills-totals").textContent).toMatch(/2 bills · amount \$125\.00 · open \$125\.00 · overdue \$100\.00/);
    expect(screen.getByText("Open · 14 days late")).toBeTruthy();
    // Vendor is an entity filter → the shared multi-select (pick several vendors at once).
    await waitFor(() => expect(gets).toContain("/api/v1/scentsx/bill-vendors"));
    fireEvent.click(within(screen.getByTestId("perfume-bills-vendor")).getAllByRole("button")[0]!);
    const menu = await screen.findByRole("group", { name: "Vendor" });
    fireEvent.click(within(menu).getByRole("button", { name: /Miami Trading Zone/ }));
    fireEvent.click(within(menu).getByRole("button", { name: /Perfume Center Of America/ }));
    changeOrPick(screen.getByTestId("perfume-bills-status"), { target: { value: "overdue" } });
    await waitFor(() => expect(gets.some((g) => g.startsWith("/api/v1/scentsx/bills?") && /vendor_ids=(v2%2Cv1|v1%2Cv2)/.test(g) && g.includes("status=overdue"))).toBe(true));
    fireEvent.click(await screen.findByText("PO-2026-0007"));
    expect(screen.getByTestId("where").textContent).toBe("?tab=purchases&open=po1");
  });
  it("bill page: lines, payment with bank + check, transaction journal; vendor and PO link out", async () => {
    mount("/perfume?tab=bills&open=b1");
    const page = await screen.findByTestId("perfume-bill-page");
    expect(await within(page).findByText("Operating Checking")).toBeTruthy();
    expect(within(page).getByText("check · check 7001")).toBeTruthy();
    const j = screen.getByTestId("perfume-bill-journal");
    expect(within(j).getAllByText("$100.00")).toHaveLength(2); // Dr inventory = Cr A/P
    fireEvent.click(screen.getByTestId("perfume-bill-vendor"));
    expect(screen.getByTestId("where").textContent).toBe("?tab=payables&open=v1");
  });
  it("Enter bill: vendor + account comboboxes, terms → due date, POSTs one bill with its lines to the bill engine", async () => {
    mount();
    fireEvent.click(await screen.findByTestId("perfume-bills-enter"));
    const drawer = await screen.findByTestId("perfume-enter-bill");
    await waitFor(() => expect(within(drawer).getByTestId("perfume-enter-bill-vendor")).toBeTruthy());
    changeOrPick(within(drawer).getByTestId("perfume-enter-bill-vendor"), { target: { value: "v2" } });
    fireEvent.change(within(drawer).getByTestId("perfume-enter-bill-no"), { target: { value: "MTZ-5531" } });
    await waitFor(() => expect(gets).toContain("/api/v1/scentsx/bill-accounts"));
    changeOrPick(within(drawer).getByTestId("perfume-enter-bill-account-0"), { target: { value: "a5100" } });
    fireEvent.change(within(drawer).getByLabelText("Amount line 1"), { target: { value: "84.50" } });
    fireEvent.blur(within(drawer).getByLabelText("Amount line 1"));
    fireEvent.change(within(drawer).getByTestId("perfume-enter-bill-desc-0"), { target: { value: "Freight from Miami" } });
    await waitFor(() => expect((within(drawer).getByTestId("perfume-enter-bill-save") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(drawer).getByTestId("perfume-enter-bill-save"));
    await waitFor(() => expect(posts.map((p) => p[0].split("?")[0])).toEqual(["/api/v1/accounting/bills"]));
    expect(posts[0]![0]).toContain("operating_company_id=sx1");
    expect(posts[0]![1]).toMatchObject({ vendor_id: "v2", bill_number: "MTZ-5531", amount_cents: 8450, lines: [{ account_id: "a5100", amount_cents: 8450, description: "Freight from Miami" }] });
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("?tab=bills&open=bNEW"));
  });
  it("Pay bills: picks across vendors, one check per vendor through the pay-bills engine", async () => {
    mount();
    fireEvent.click(await screen.findByTestId("perfume-bills-pay"));
    const d = await screen.findByTestId("perfume-pay-bills");
    fireEvent.click(await within(d).findByTestId("perfume-pay-bills-pick-b1"));
    fireEvent.click(within(d).getByTestId("perfume-pay-bills-pick-b2"));
    changeOrPick(within(d).getByTestId("perfume-bills-bank"), { target: { value: "bk1" } });
    fireEvent.change(within(d).getByTestId("perfume-bills-ref"), { target: { value: "8100" } });
    expect(within(d).getByTestId("perfume-pay-bills-total").textContent).toMatch(/2 bills · 2 vendors · \$125\.00 · 2 checks/);
    await waitFor(() => expect((within(d).getByTestId("perfume-pay-bills-save") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(d).getByTestId("perfume-pay-bills-save"));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts.map((p) => p[0])).toEqual(["/api/v1/checks/pay-bills", "/api/v1/checks/pay-bills"]);
    expect(posts[0]![1]).toMatchObject({ operating_company_id: "sx1", payee_kind: "vendor", payee_id: "v1", bank_account_id: "bk1", check_number: "8100", applications: [{ bill_id: "b1", amount_cents: 10000 }] });
    expect(posts[1]![1]).toMatchObject({ payee_id: "v2", check_number: "8101", applications: [{ bill_id: "b2", amount_cents: 2500 }] });
  });
  it("Vendor credit: vendor + account comboboxes, POSTs one credit to the vendor-credit engine, then opens the vendor's Payables to apply it", async () => {
    mount();
    fireEvent.click(await screen.findByTestId("perfume-bills-credit"));
    const d = await screen.findByTestId("perfume-vendor-credit");
    await waitFor(() => expect(gets).toContain("/api/v1/scentsx/bill-accounts"));
    changeOrPick(within(d).getByTestId("perfume-vendor-credit-vendor"), { target: { value: "v1" } });
    changeOrPick(within(d).getByTestId("perfume-vendor-credit-account"), { target: { value: "a5100" } });
    fireEvent.change(within(d).getByLabelText("Credit amount"), { target: { value: "45.00" } });
    fireEvent.blur(within(d).getByLabelText("Credit amount"));
    fireEvent.change(within(d).getByTestId("perfume-vendor-credit-notes"), { target: { value: "PCA credit memo 8812 — 3 damaged testers" } });
    await waitFor(() => expect((within(d).getByTestId("perfume-vendor-credit-save") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(d).getByTestId("perfume-vendor-credit-save"));
    await waitFor(() => expect(posts.map((p) => p[0].split("?")[0])).toEqual(["/api/v1/accounting/vendor-credits"]));
    expect(posts[0]![0]).toContain("operating_company_id=sx1");
    expect(posts[0]![1]).toMatchObject({ vendor_id: "v1", amount_cents: 4500, coa_account_id: "a5100", notes: "PCA credit memo 8812 — 3 damaged testers" });
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("?tab=payables&open=v1"));
  });
  it("deep link ?perfume_vendor= (Vendor ranking drill-down) opens the list filtered to that vendor's book vendor", async () => {
    mount("/perfume?tab=bills&perfume_vendor=pv1");
    await waitFor(() => expect(gets.some((g) => g.startsWith("/api/v1/scentsx/bills?") && g.includes("vendor_ids=v1"))).toBe(true));
  });
  it("deep link ?vendor= opens the list on those book vendors", async () => {
    mount("/perfume?tab=bills&vendor=v2");
    await waitFor(() => expect(gets.some((g) => g.startsWith("/api/v1/scentsx/bills?") && g.includes("vendor_ids=v2"))).toBe(true));
  });
});
