/** "+ Invoice" (owner 2026-11-30 11:11 CT): a direct invoice — customer, store, items at the customer's price level, tax preview, one POST
 *  to the direct-invoice engine (order → ship → invoice → post on the server), then the new invoice opens. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeInvoicesPanel } from "../PerfumeInvoicesPanel";
import { changeOrPick } from "./pickOption";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));
const site = (code: string, name: string, kind: string) => ({ code, name, kind, own: true, active: true, sort_order: 1 });
const posts: Array<[string, unknown]> = [];
const gets: string[] = [];
beforeEach(() => {
  posts.length = 0; gets.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (opts?.method === "POST") { posts.push([path, opts.body]); return { invoice: { invoice_id: "inew", invoice_display_id: "INV-2026-00077", order_id: "o9", order_number: "SO-000099", total_cents: 32475, tax_cents: 2475, tax_reason: "8.25 %" } } as never; }
    gets.push(path);
    if (path === "/api/v1/scentsx/company") return { company: { id: "sx1", code: "SCENTSX", legal_name: "ScentsX LLC" } } as never;
    if (path === "/api/v1/scentsx/invoice-customers") return { customers: [] } as never;
    if (path.startsWith("/api/v1/scentsx/invoices?")) return { rows: [], counts: { all: 0, open: 0, overdue: 0, paid: 0, voided: 0 }, totals: { total_cents: 0, open_cents: 0, overdue_cents: 0 }, truncated: false } as never;
    if (path.startsWith("/api/v1/perfume/contacts?")) return { rows: path.includes("q=Buyer") ? [{ id: "cc1", name: "DI Buyer LLC" }] : [], total: 1, counts: {}, limit: 8, offset: 0 } as never;
    if (path === "/api/v1/perfume/inventory/sites") return { sites: [site("TST", "Test store", "store"), site("011", "Laredo", "border_duty_free")] } as never;
    if (path.startsWith("/api/v1/catalogs/payment-terms?")) return { payment_terms: [{ id: "t30", terms_name: "Net 30", days_until_due: 30 }] } as never;
    if (path.startsWith("/api/v1/perfume/quote-items?")) return { items: [{ id: "i1", display_name: "DI EDP 100ml", upc: "111", best: { cents: 7200, vendor_id: "v", vendor: "V" } }] } as never;
    if (path.startsWith("/api/v1/scentsx/store-sale/price?")) return { price: { cents: 15000, level: "Wholesale A", tax_exempt: false } } as never;
    if (path.startsWith("/api/v1/scentsx/store-sale/tax?")) return { tax: { taxable: true, reason: "Texas sales tax 8.25 % (Laredo)", rate_bps: 825, jurisdiction: "Laredo", location_code: "TST", duty_free: false, needs_export_choice: false } } as never;
    return {} as never;
  });
});
function Where() { const l = useLocation(); return <div data-testid="where">{l.search}</div>; }
const mount = () => render(<MemoryRouter initialEntries={["/perfume?tab=invoices"]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><PerfumeInvoicesPanel /><Where /></ToastProvider></QueryClientProvider></MemoryRouter>);

describe("+ Invoice (direct, no sales order)", () => {
  it("customer → store → item at the customer's price → tax preview → one POST; the new invoice opens", async () => {
    mount();
    await waitFor(() => expect((screen.getByTestId("perfume-invoices-new") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("perfume-invoices-new"));
    const d = await screen.findByTestId("perfume-direct-invoice");
    expect((within(d).getByTestId("perfume-di-save") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(d).getByTestId("perfume-di-customer-find"), { target: { value: "Buyer" } });
    fireEvent.click(await within(d).findByTestId("perfume-di-customer-cc1"));
    expect(within(d).getByTestId("perfume-di-customer-picked").textContent).toContain("DI Buyer LLC");
    changeOrPick(within(d).getByTestId("perfume-di-site"), { target: { value: "TST" } });
    changeOrPick(within(d).getByTestId("perfume-di-terms"), { target: { value: "t30" } });
    fireEvent.change(within(d).getByLabelText("Add an item"), { target: { value: "DI EDP" } });
    const qty = within(d).queryByLabelText(/Quantity/i); if (qty) fireEvent.change(qty, { target: { value: "2" } });
    fireEvent.click(await within(d).findByTestId("perfume-di-item-i1"));
    await waitFor(() => expect(within(d).getByTestId("perfume-di-lines").textContent).toContain("DI EDP 100ml"));
    expect(gets.some((g) => g.startsWith("/api/v1/scentsx/store-sale/price?") && g.includes("company_id=cc1"))).toBe(true);
    // force 2 units in the line, then the totals: $300.00 + 8.25 % = $324.75
    fireEvent.change(within(d).getByLabelText("DI EDP 100ml qty"), { target: { value: "2" } });
    await waitFor(() => expect(within(d).getByTestId("perfume-di-totals").textContent).toContain("Total $324.75"));
    fireEvent.change(within(d).getByTestId("perfume-di-memo"), { target: { value: "Phone order" } });
    fireEvent.click(within(d).getByTestId("perfume-di-save"));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]![0]).toBe("/api/v1/scentsx/invoices/direct");
    expect(posts[0]![1]).toEqual({ contact_company_id: "cc1", location_code: "TST", channel: "wholesale", for_export: null, payment_terms_id: "t30", memo: "Phone order",
      lines: [{ item_id: "i1", qty: 2, unit_price_cents: 15000 }] });
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("?tab=invoices&open=inew"));
  });
});
