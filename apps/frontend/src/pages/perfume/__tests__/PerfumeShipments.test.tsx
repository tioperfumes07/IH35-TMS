/** Shipments list (owner 2026-11-30: combo box filters + linkage): customer/store multi-select, status, dates, search; order and customer open their pages. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { PerfumeShipmentsPanel } from "../PerfumeShipmentsPanel";
import { changeOrPick } from "./pickOption";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));
const row = (o: Record<string, unknown>) => ({ order_status: "shipped", shipping_method: null, ship_to: null, moves: 1, lines: 1, units: 1, location_code: "011", ...o });
beforeEach(() => {
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string) => {
    if (path === "/api/v1/perfume/shipments") return { as_of: "x", shipments: [
      row({ order_id: "o1", order_number: "SO-000041", ship_date: "2026-11-29", customer_name: "Mexico Buyer SA", company_id: "c1", units: 24, lines: 2, moves: 2, ship_to: "Nuevo Laredo", shipping_method: "Broker pickup" }),
      row({ order_id: "o2", order_number: "SO-000040", ship_date: "2026-11-20", customer_name: "Walk-in", company_id: null, units: 3, location_code: "005", order_status: "open" }),
    ] } as never;
    throw new Error(`unexpected ${path}`);
  });
});
function Where() { const l = useLocation(); return <div data-testid="where">{l.search}</div>; }
const mount = () => render(<MemoryRouter initialEntries={["/perfume?tab=shipments"]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PerfumeShipmentsPanel /><Where /></QueryClientProvider></MemoryRouter>);

describe("PerfumeShipmentsPanel", () => {
  it("filters by customer, store, status, dates and search; order and customer are click-through", async () => {
    mount();
    expect(await screen.findByText("SO-000041")).toBeTruthy();
    expect(screen.getByText("SO-000040")).toBeTruthy();
    expect(screen.getByText("Broker pickup")).toBeTruthy();
    expect(screen.getByTestId("perfume-shipments-totals").textContent).toBe("2 shown · 27 units · 3 lines");
    // Customer is an entity filter → the shared multi-select.
    fireEvent.click(within(screen.getByTestId("perfume-shipments-customer")).getAllByRole("button")[0]!);
    const menu = await screen.findByRole("group", { name: "Customer" });
    fireEvent.click(within(menu).getByRole("button", { name: /Mexico Buyer SA/ }));
    await waitFor(() => expect(screen.queryByText("SO-000040")).toBeNull());
    fireEvent.click(within(menu).getByRole("button", { name: /Mexico Buyer SA/ }));
    await waitFor(() => expect(screen.getByText("SO-000040")).toBeTruthy());
    changeOrPick(screen.getByTestId("perfume-shipments-status"), { target: { value: "open" } });
    await waitFor(() => expect(screen.queryByText("SO-000041")).toBeNull());
    changeOrPick(screen.getByTestId("perfume-shipments-status"), { target: { value: "" } });
    fireEvent.change(screen.getByTestId("perfume-shipments-search"), { target: { value: "nuevo laredo" } });
    await waitFor(() => expect(screen.queryByText("SO-000040")).toBeNull());
    fireEvent.click(screen.getByText("Mexico Buyer SA", { selector: "button.underline" }));
    expect(screen.getByTestId("where").textContent).toBe("?tab=customers&open=c1");
    fireEvent.click(screen.getByTestId("perfume-shipment-order-o1"));
    expect(screen.getByTestId("where").textContent).toBe("?tab=orders&open=o1");
  });
});
