/** Owner 2026-11-29 22:52 CT "combo box filters": Sales orders, Quotes and Purchase orders filter by their party (multi-select,
 *  incl. a document whose customer is not linked to a contact) and by date range — the same shared bar on all three. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeOrdersPanel } from "../PerfumeOrdersPanel";
import { PerfumePurchasesPanel } from "../PerfumePurchasesPanel";
import { PerfumeQuotesPanel } from "../PerfumeQuotesPanel";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

const base = { quote_id: null, quote_number: null, customer_email: null, customer_phone: null, ship_to: null, ship_by: null, status: "open", currency: "USD", terms: null, notes: null,
  purchase_orders: 0, location_code: null, sale_for_export: null, total_cents: 1000, cost_cents: 500, costed_total_cents: 1000, lines: 1, units: 1, units_shipped: 0 };
const orders = [
  { ...base, id: "o1", number: "SO-000001", company_id: "cA", customer_name: "Alpha Duty Free", order_date: "2026-11-02" },
  { ...base, id: "o2", number: "SO-000002", company_id: "cB", customer_name: "Bravo Imports", order_date: "2026-11-20" },
  { ...base, id: "o3", number: "SO-000003", company_id: null, customer_name: "Walk-in Laredo", order_date: "2026-11-25" },
];
const quotes = orders.map((o, i) => ({ id: `q${i + 1}`, number: `QT-00000${i + 1}`, company_id: o.company_id, customer_name: o.customer_name, customer_email: null, customer_phone: null,
  quote_date: o.order_date, valid_until: null, status: "draft", currency: "USD", terms: null, notes: null, total_cents: 1000, cost_cents: 500, costed_total_cents: 1000, lines: 1, units: 1, order_id: null, order_number: null }));
const pos = [
  { id: "p1", number: "PO-000001", vendor_id: "vA", vendor_name: "Perfume Center Of America", vendor_contact: null, sales_order_id: null, sales_order_number: null, sales_order_customer: null,
    order_date: "2026-11-03", expected_by: null, status: "open", currency: "USD", terms: null, notes: null, location_code: null, total_cents: 1000, lines: 1, units: 1, units_received: 0 },
  { id: "p2", number: "PO-000002", vendor_id: "vB", vendor_name: "Miami Trading Zone", vendor_contact: null, sales_order_id: null, sales_order_number: null, sales_order_customer: null,
    order_date: "2026-11-21", expected_by: null, status: "open", currency: "USD", terms: null, notes: null, location_code: null, total_cents: 1000, lines: 1, units: 1, units_received: 0 },
];
beforeEach(() => {
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string) => {
    if (path === "/api/v1/perfume/orders") return { orders } as never;
    if (path === "/api/v1/perfume/quotes") return { quotes } as never;
    if (path === "/api/v1/perfume/purchase-orders") return { purchase_orders: pos } as never;
    return {} as never;
  });
});
const mount = (ui: React.ReactNode) => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>{ui}</ToastProvider></QueryClientProvider></MemoryRouter>);
const pick = async (testId: string, group: string, names: RegExp[]) => {
  fireEvent.click(within(screen.getByTestId(testId)).getAllByRole("button")[0]!);
  const menu = await screen.findByRole("group", { name: group });
  for (const n of names) fireEvent.click(within(menu).getByRole("button", { name: n }));
};

describe("party + date filters on the document lists", () => {
  it("Sales orders: pick two customers (one not linked to a contact), then a date range narrows further", async () => {
    mount(<PerfumeOrdersPanel />);
    expect(await screen.findByText("SO-000002")).toBeTruthy();
    await pick("perfume-orders-party", "Customer", [/Alpha Duty Free/, /Walk-in Laredo \(not linked\)/]);
    await waitFor(() => expect(screen.queryByText("SO-000002")).toBeNull());
    expect(screen.getByText("SO-000001")).toBeTruthy();
    expect(screen.getByText("SO-000003")).toBeTruthy();
    fireEvent.focus(screen.getByLabelText("Customer From"));
    fireEvent.change(screen.getByLabelText("Customer From"), { target: { value: "11/10/2026" } });
    fireEvent.blur(screen.getByLabelText("Customer From"));
    await waitFor(() => expect(screen.queryByText("SO-000001")).toBeNull());
    expect(screen.getByText("SO-000003")).toBeTruthy();
  });
  it("Quotes: customer multi-select narrows the list", async () => {
    mount(<PerfumeQuotesPanel />);
    expect(await screen.findByText("QT-000001")).toBeTruthy();
    await pick("perfume-quotes-party", "Customer", [/Bravo Imports/]);
    await waitFor(() => expect(screen.queryByText("QT-000001")).toBeNull());
    expect(screen.getByText("QT-000002")).toBeTruthy();
  });
  it("Purchase orders: vendor multi-select narrows the list", async () => {
    mount(<PerfumePurchasesPanel />);
    expect(await screen.findByText("PO-000001")).toBeTruthy();
    await pick("perfume-pos-party", "Vendor", [/Miami Trading Zone/]);
    await waitFor(() => expect(screen.queryByText("PO-000001")).toBeNull());
    expect(screen.getByText("PO-000002")).toBeTruthy();
  });
});
