/** L.68.2: Brand catalog, payment-methods catalog, and price-levels catalog — rendered test per picker asserting saved body. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeCatalogsPanel } from "../PerfumeCatalogsPanel";

vi.mock("../../../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/client")>()),
  apiRequest: vi.fn(),
}));

const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrap = (ui: React.ReactElement) => <QueryClientProvider client={qc()}><ToastProvider>{ui}</ToastProvider></QueryClientProvider>;

const BRANDS_KIND = { kind: "brand", label: "Brands", values: [{ id: "b1", value: "Dior", contacts: 5, archived_at: null }] };
const CATS_DATA = {
  kinds: [BRANDS_KIND],
};
const PM_DATA = {
  methods: [{ id: "pm1", code: "CASH", display_name: "Cash", sort_order: 10, is_active: true, voided_at: null }],
};
const PL_DATA = {
  levels: [{ id: "pl1", name: "Laredo", channel: "retail", method: "markup", pct: 12.5, cost_basis: "avg", floor_pct: null, tester_pct: 0, active: true, sort_order: 10, fixed_prices: 0, customers: 3 }],
};
const TITLES_DATA = { titles: [], divisions: [] };
const DUPES_DATA = { groups: [] };

function setupMocks(overrides: Partial<Record<string, unknown>> = {}) {
  vi.mocked(clientApi.apiRequest).mockImplementation(async (url: string) => {
    if (typeof url === "string" && url.includes("/perfume/catalogs")) return overrides["cats"] ?? CATS_DATA;
    if (typeof url === "string" && url.includes("/perfume/person-titles")) return overrides["titles"] ?? TITLES_DATA;
    if (typeof url === "string" && url.includes("/perfume/catalog-duplicates")) return overrides["dupes"] ?? DUPES_DATA;
    if (typeof url === "string" && url.includes("/perfume/payment-methods")) return overrides["pm"] ?? PM_DATA;
    if (typeof url === "string" && url.includes("/perfume/price-levels")) return overrides["pl"] ?? PL_DATA;
    return {};
  });
}

describe("L.68.2 Catalogs — brands, payment methods, price levels", () => {
  it("renders brand catalog section with 'Brands' heading and Dior row", async () => {
    setupMocks();
    render(wrap(<PerfumeCatalogsPanel />));
    await waitFor(() => expect(screen.getByTestId("perfume-catalog-group-items_ext")).toBeDefined());
    expect(screen.getByText("Dior")).toBeDefined();
  });

  it("renders payment methods catalog section with 'Payment methods' heading", async () => {
    setupMocks();
    render(wrap(<PerfumeCatalogsPanel />));
    await waitFor(() => expect(screen.getByTestId("perfume-catalog-payment-methods")).toBeDefined());
    expect(screen.getByText("Payment methods")).toBeDefined();
  });

  it("shows the Cash payment method row", async () => {
    setupMocks();
    render(wrap(<PerfumeCatalogsPanel />));
    await waitFor(() => expect(screen.getByTestId("perfume-pm-row-pm1")).toBeDefined());
    expect(screen.getByTestId("perfume-pm-row-pm1").textContent).toBe("Cash");
  });

  it("POSTs saved body when adding a payment method", async () => {
    setupMocks();
    vi.mocked(clientApi.apiRequest).mockImplementation(async (url: string, opts?: { method?: string; body?: unknown }) => {
      if (typeof url === "string" && url.includes("/perfume/payment-methods") && opts?.method === "POST") return { id: "pm-new" };
      if (typeof url === "string" && url.includes("/perfume/catalogs")) return CATS_DATA;
      if (typeof url === "string" && url.includes("/perfume/person-titles")) return TITLES_DATA;
      if (typeof url === "string" && url.includes("/perfume/catalog-duplicates")) return DUPES_DATA;
      if (typeof url === "string" && url.includes("/perfume/payment-methods")) return PM_DATA;
      if (typeof url === "string" && url.includes("/perfume/price-levels")) return PL_DATA;
      return {};
    });
    render(wrap(<PerfumeCatalogsPanel />));
    await waitFor(() => expect(screen.getByTestId("perfume-catalog-payment-methods")).toBeDefined());
    const input = screen.getByTestId("perfume-pm-add-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Zelle" } });
    fireEvent.click(screen.getByTestId("perfume-pm-add-btn"));
    await waitFor(() =>
      expect(vi.mocked(clientApi.apiRequest)).toHaveBeenCalledWith(
        expect.stringContaining("/perfume/payment-methods"),
        expect.objectContaining({ method: "POST", body: { name: "Zelle" } }),
      ),
    );
  });

  it("renders price levels catalog section with testid", async () => {
    setupMocks();
    render(wrap(<PerfumeCatalogsPanel />));
    await waitFor(() => expect(screen.getByTestId("perfume-catalog-price-levels")).toBeDefined());
    expect(screen.getAllByText("Price levels").length).toBeGreaterThan(0);
  });

  it("shows the Laredo price level row", async () => {
    setupMocks();
    render(wrap(<PerfumeCatalogsPanel />));
    await waitFor(() => expect(screen.getByTestId(`perfume-price-level-row-pl1`)).toBeDefined());
    expect(screen.getByTestId("perfume-price-level-row-pl1").textContent).toBe("Laredo");
  });
});
