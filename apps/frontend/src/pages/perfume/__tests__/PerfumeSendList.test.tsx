import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeSendListPanel } from "../PerfumeSendListPanel";
import { changeOrPick } from "./pickOption";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-26 23:23 CT: pick what the list shows; restricted brands out of every list.
const calls: Array<[string, unknown]> = [];
const forList: string[] = [];
beforeEach(() => {
  calls.length = 0;
  forList.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (opts?.method) calls.push([path, opts.body]);
    if (path === "/api/v1/perfume/send-list/restricted") return { brands: ["CHANEL"], items: [] };
    if (path === "/api/v1/perfume/inventory/sites") return { sites: [{ code: "008", name: "Perfume Bodega Laredo", kind: "warehouse", own: true, active: true, address: null, sort_order: 1, units: 0, items: 0, fifo_value_cents: 0 }] };
    if (path === "/api/v1/perfume/price-levels") return { levels: [{ id: "l1", name: "Retail", channel: "retail", method: "margin", pct: 28, cost_basis: "avg", floor_pct: null, active: true, sort_order: 10, fixed_prices: 0, customers: 0 }] };
    if (path === "/api/v1/perfume/campaigns") return { campaigns: [] };
    if (path === "/api/v1/perfume/send-list/preview") return { rows: [{ item_id: "i1", description: "DIOR SAUVAGE EDT 100ML (M)", brand: "DIOR", category: "Men", size: 100, conc: "EDT", upc: "3348901250146", tio_code: "", qty: 12, my_price: 7800, level_price: null }],
      total: 1, level: null, our_items: 3876, brands: ["CHANEL", "DIOR"], left_out: { restricted: 40, brand: 0, no_stock: 1200, category: 0 } };
    if (path.startsWith("/api/v1/perfume/contacts/for-list?")) {
      forList.push(path);
      return { side: "customer", types: [], country: null, count: 12, companies: 9, with_email: 11, never_offer_excluded: 3, not_mailable_excluded: 1, no_type: 2, contacts: [],
        types_on_side: [{ business_type: "distributor", contacts: 7 }, { business_type: "wholesale", contacts: 5 }] };
    }
    throw new Error(`unexpected ${path}`);
  });
});
const mount = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><PerfumeSendListPanel /></ToastProvider></QueryClientProvider></MemoryRouter>);

describe("send list", () => {
  it("previews our items, a column ticked off leaves the request, a restricted brand is added", async () => {
    mount();
    const k = await screen.findByTestId("perfume-sendlist-kpis");
    await waitFor(() => expect(within(k).getByText("3,876")).toBeTruthy());
    expect(await screen.findByText("DIOR SAUVAGE EDT 100ML (M)")).toBeTruthy();
    fireEvent.click(screen.getByTestId("perfume-send-col-upc"));
    await waitFor(() => expect(calls.some(([p, b]) => p === "/api/v1/perfume/send-list/preview" && !(b as { columns: string[] }).columns.includes("upc"))).toBe(true));
    fireEvent.change(screen.getByTestId("perfume-send-restricted-input"), { target: { value: "VERSACE" } });
    fireEvent.click(screen.getByTestId("perfume-send-restricted-add"));
    await waitFor(() => expect(calls).toContainEqual(["/api/v1/perfume/send-list/restricted", { brands: ["CHANEL", "VERSACE"], item_ids: [] }]));
  });

  // ROUND 182.1: the side first, then only the types that side has; the contacts left out are counted on the screen.
  it("picks a side, then that side's types, and shows how many are left out", async () => {
    mount();
    const side = await screen.findByTestId("perfume-send-side");
    expect(forList).toEqual([]);
    changeOrPick(side, { target: { value: "customer" } });
    await waitFor(() => expect(forList).toEqual(["/api/v1/perfume/contacts/for-list?side=customer"]));
    expect((await screen.findByTestId("perfume-send-to-count")).textContent).toContain("12 contacts (11 with an email) at 9 companies · left out: 3 never offer, 1 cannot be emailed");
    fireEvent.click(within(screen.getByTestId("perfume-sendlist-to")).getByRole("button", { name: /type/i }));
    expect(screen.queryByText(/^Brand \(/)).toBeNull();
    fireEvent.click(await screen.findByText("Distributor (7)"));
    await waitFor(() => expect(forList.at(-1)).toBe("/api/v1/perfume/contacts/for-list?side=customer&types=distributor"));
  });
});
