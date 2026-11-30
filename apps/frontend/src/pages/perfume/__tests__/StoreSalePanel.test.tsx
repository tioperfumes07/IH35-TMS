/**
 * Store sale window (L.64.1 CC1, landed by LEAD) — rendered, typed into, rung up. Owner 2026-11-29 14:59 / 17:14 / 18:10 / 19:02 CT:
 * one tab per store (every HK Global store is a duty-free store), customer number / name → data fills, store price (never supplier cost),
 * tax from the store with liquor left out, duty-free stores ask For export / Stays in the USA, a walk-in sale asks to register the customer.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { StoreSalePanel } from "../StoreSalePanel";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

const site = (code: string, name: string, kind: string) => ({ code, name, kind, own: true, active: true, address: null, sort_order: 1, units: 0, items: 0,
  fifo_value_cents: 0, state: "TX", tax_jurisdiction: null, sales_tax_rate_pct: "8.25", tax_rate_source: null, tax_rate_verified_on: null });
const posts: Array<[string, unknown]> = [];
beforeEach(() => {
  posts.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (path === "/api/v1/perfume/inventory/sites") return { sites: [site("011", "Laredo", "border_duty_free"), site("TST", "Test store", "store"), site("008", "Bodega", "warehouse")] };
    if (path === "/api/v1/scentsx/company") return { company: { id: "co1", short_name: "ScentsX LLC" } };
    if (path.startsWith("/api/v1/banking/accounts/all")) return { accounts: [{ id: "b1", account_name: "Cash drawer" }] };
    if (path.startsWith("/api/v1/perfume/contacts?")) return { rows: path.includes("q=Rosa") ? [{ id: "c9", name: "Perfumeria Rosa", main_phone: "956 555 0101", city: "Laredo", state: "TX" }] : [], total: 1, counts: {}, limit: 8, offset: 0 };
    if (path.startsWith("/api/v1/perfume/quote-items?")) return { items: [
      { id: "i1", display_name: "Test EDP 100ml", upc: "111", best: { cents: 7200 } }, { id: "i2", display_name: "Tequila 750ml", upc: "222", best: { cents: 2000 } }] };
    if (path.startsWith("/api/v1/scentsx/store-sale/price?item_id=i1")) return { price: { cents: 10000, level: "Retail", tax_exempt: false } };
    if (path.startsWith("/api/v1/scentsx/store-sale/price?item_id=i2")) return { price: { cents: 3000, level: "Retail", tax_exempt: true } };
    if (path.startsWith("/api/v1/scentsx/store-sale/tax?")) {
      const exp = /for_export=(true|false)/.exec(path)?.[1];
      if (path.includes("location_code=011") && !exp) return { tax: { taxable: false, reason: "Duty-free store — choose", rate_bps: 0, jurisdiction: null, location_code: "011", duty_free: true, needs_export_choice: true } };
      if (exp === "true") return { tax: { taxable: false, reason: "For export at Laredo (duty free) — no sales tax", rate_bps: 0, jurisdiction: "Laredo, TX", location_code: "011", duty_free: true, needs_export_choice: false } };
      return { tax: { taxable: true, reason: "Walk-in sale — sales tax 8.25% (Laredo, TX)", rate_bps: 825, jurisdiction: "Laredo, TX", location_code: "011", duty_free: true, needs_export_choice: false } };
    }
    if (opts?.method === "POST" && path === "/api/v1/perfume/contacts/create") { posts.push([path, opts.body]); return { id: "new-cust", existed: false }; }
    if (opts?.method === "POST" && path === "/api/v1/scentsx/store-sale") { posts.push([path, opts.body]);
      return { ok: true, result: { order_id: "o1", order_number: "SO-1", invoice_id: "v1", invoice_display_id: "INV-1", total_cents: 13825, tax_cents: 825, tax_reason: "x", change_cents: 0 } }; }
    throw new Error(`not in this test: ${path}`);
  });
});
const renderPanel = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><MemoryRouter>
  <StoreSalePanel /></MemoryRouter></ToastProvider></QueryClientProvider>);
const addItem = async (q: string, name: string) => {
  fireEvent.change(screen.getByTestId("store-sale-item-search"), { target: { value: q } });
  fireEvent.focus(screen.getByTestId("store-sale-item-search"));
  fireEvent.mouseDown(await screen.findByText(name));
};

describe("store sale window", () => {
  it("a tab per selling store (duty-free included, warehouse not); customer fills; store price; liquor untaxed; export choice; register prompt", async () => {
    renderPanel();
    // tabs: the duty-free store and the plain store; never the warehouse
    expect(await screen.findByTestId("store-tab-011")).toBeTruthy();
    expect(screen.getByTestId("store-tab-TST")).toBeTruthy();
    expect(screen.queryByTestId("store-tab-008")).toBeNull();
    const win = screen.getByTestId("store-sale-011");

    // customer by name → data fills
    fireEvent.change(within(win).getByTestId("store-sale-customer-search"), { target: { value: "Rosa" } });
    fireEvent.focus(within(win).getByTestId("store-sale-customer-search"));
    fireEvent.mouseDown(await within(win).findByTestId("customer-option-c9"));
    expect(within(win).getByTestId("store-sale-customer-filled").textContent).toContain("Perfumeria Rosa");
    fireEvent.click(within(win).getByLabelText("Dismiss")); // back to walk-in for the register prompt below

    // lines at the store price (never the supplier cost 72.00 / 20.00)
    await addItem("Test", "Test EDP 100ml");
    await addItem("Teq", "Tequila 750ml");
    await waitFor(() => expect(within(win).getAllByText("$130.00").length).toBeGreaterThan(0)); // subtotal 100 + 30
    expect(within(win).getByText("Tax — choose For export or Stays in the USA")).toBeTruthy(); // never "loading" while waiting on the cashier
    expect(within(win).getByText(/no sales tax/)).toBeTruthy(); // the tequila line

    // duty-free: Ring up is blocked until the sale names export / USA
    expect((within(win).getByTestId("store-sale-save") as HTMLButtonElement).disabled).toBe(true);
    const exportBox = within(win).getByTestId("store-sale-export");
    fireEvent.focus(exportBox); fireEvent.click(exportBox);
    fireEvent.change(exportBox, { target: { value: "Stays" } });
    const usa = await screen.findByRole("option", { name: "Stays in the USA (taxed)" });
    fireEvent.mouseDown(usa); fireEvent.click(usa);
    // stays in the USA: 8.25 % on the perfume only = $8.25 → total $138.25
    await waitFor(() => expect(within(win).getAllByText("$138.25").length).toBeGreaterThan(0));

    // walk-in → "Register this customer?" → Register and ring up
    fireEvent.click(within(win).getByTestId("store-sale-save"));
    expect(await within(win).findByTestId("store-sale-register")).toBeTruthy();
    fireEvent.change(within(win).getByTestId("store-sale-register-name"), { target: { value: "Ana Store" } });
    fireEvent.change(within(win).getByTestId("store-sale-register-phone"), { target: { value: "956 555 0199" } });
    fireEvent.click(within(win).getByTestId("store-sale-register-save"));
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[0]![0]).toBe("/api/v1/perfume/contacts/create");
    expect((posts[0]![1] as { company: Record<string, unknown> }).company).toMatchObject({ name: "Ana Store", role: "customer", phone: "956 555 0199" });
    expect(posts[1]![0]).toBe("/api/v1/scentsx/store-sale");
    expect(posts[1]![1]).toMatchObject({ location_code: "011", contact_company_id: "new-cust", for_export: false,
      lines: [{ item_id: "i1", qty: 1, unit_price_cents: 10000 }, { item_id: "i2", qty: 1, unit_price_cents: 3000 }],
      payment: { method: "cash", bank_account_id: "b1", amount_cents: 13825 } });
    expect(await within(win).findByTestId("store-sale-receipt")).toBeTruthy();
  });
});
