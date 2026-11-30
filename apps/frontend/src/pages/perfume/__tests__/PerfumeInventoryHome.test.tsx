/** Owner 2026-11-28 20:53 CT: the inventory home — KPIs, aging, sites, top lists and a filtered item table from the HK aging report + sales. */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const api = vi.hoisted(() => ({ getPerfumeInventoryHome: vi.fn() }));
vi.mock("../../../api/perfume", async (orig) => ({ ...(await orig<object>()), ...api }));
import { PerfumeInventoryHome } from "../PerfumeInventoryHome";

const aged = (a: number[]) => Object.fromEntries(["0_30", "31_60", "61_90", "91_120", "120"].flatMap((b, i) => [[`aged_${b}_cents`, a[i]], [`aged_${b}_qty`, a[i]! / 5000]]));
const home = {
  snapshot: { id: "s1", as_of: "2026-11-17", label: "HK inventory aging 11-17", source_file: "HK-TIO-Inventory aging 11-17.xlsx", sales_from: "2026-10-01", sales_to: "2026-11-22", imported_at: "2026-11-28T00:00:00Z" },
  kpis: { skus: 2, units: 75, value_cents: 360000, avg_cost_cents: 4800, aged_120_cents: 110000, aged_120_pct: 0.3056, aged_over_90_cents: 160000, sold_qty: 62, sales_cents: 500000,
    period_days: 53, days_of_supply: 64, sell_through_pct: 0.45, no_sale_skus: 1, no_sale_value_cents: 10000, sold_out_skus: 1, unlinked_skus: 2,
    cost_cents: 360000, margin_pct: 0.28, wholesale: { qty: 60, sales_cents: 480000, cost_cents: 374400, margin_pct: 0.22 }, stores: { qty: 2, sales_cents: 20000, cost_cents: 10000, margin_pct: 0.5 } },
  aging: [{ bucket: "0_30", qty: 20, value_cents: 100000 }, { bucket: "31_60", qty: 10, value_cents: 50000 }, { bucket: "61_90", qty: 10, value_cents: 50000 },
    { bucket: "91_120", qty: 10, value_cents: 50000 }, { bucket: "120", qty: 25, value_cents: 110000 }],
  sites: [{ site: "008", name: "Laredo store", kind: "store", skus: 2, units: 65, value_cents: 310000, aged_120_cents: 110000, aged_0_30_cents: 50000, sold_qty: 60, sales_cents: 480000 },
    { site: "011", name: "Laredo 2", kind: "border_duty_free", skus: 1, units: 10, value_cents: 50000, aged_120_cents: 0, aged_0_30_cents: 50000, sold_qty: 2, sales_cents: 20000 }],
  rows: [{ item_number: "ZZ1", name: "ZZ ONE EDP 100ML (M)", item_id: null, brand: null, gender: null, product_type: null, size_ml: null, conc: null, upc: null, qty: 70, value_cents: 350000, sites: 2,
    sold_qty: 60, sales_cents: 480000, days_of_supply: 62, ...aged([100000, 50000, 50000, 50000, 100000]) }],
  total: 1,
  top: { stores: [], aged: [{ item_number: "ZZ2", name: "ZZ TWO EDT", brand: null, qty: 5, value_cents: 10000, aged_120_cents: 10000, sold_qty: 0, sales_cents: 0 }],
    sellers: [{ item_number: "ZZ1", name: "ZZ ONE EDP", brand: null, qty: 70, value_cents: 350000, aged_120_cents: 100000, sold_qty: 60, sales_cents: 480000 }], dead: [] },
  filters: { brands: [{ brand: "Zara", n: 3 }], product_types: [{ product_type: "Regular", n: 2 }], groups: [{ code: "03", name: "Fragrance & beauty", n: 2, value_cents: 360000 }] },
};

const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><PerfumeInventoryHome /></MemoryRouter></QueryClientProvider>);

describe("PerfumeInventoryHome", () => {
  beforeEach(() => { api.getPerfumeInventoryHome.mockReset(); api.getPerfumeInventoryHome.mockResolvedValue(home); });

  it("shows the report date, the KPIs, the aging bands, both duty-free-aware site kinds and the items", async () => {
    mount();
    await screen.findByTestId("perfume-invhome");
    expect(screen.getByTestId("perfume-invhome-source").textContent).toContain("HK inventory aging 11-17");
    const k = screen.getByTestId("perfume-invhome-kpis");
    expect(k.textContent).toContain("$3,600.00");
    expect(k.textContent).toContain("30.6%");
    expect(within(screen.getByTestId("perfume-invhome-aging")).getByTestId("perfume-invhome-legend-120").textContent).toContain("$1,100.00");
    expect(screen.getByTestId("perfume-invhome-site-011").textContent).toContain("Border duty free");
    expect(screen.getByTestId("perfume-invhome-items").textContent).toContain("ZZ ONE EDP 100ML (M)");
    expect(screen.getByTestId("perfume-invhome-top-sellers").textContent).toContain("$4,800.00");
  });

  it("an aging band, a site tick and the search box filter the report", async () => {
    mount();
    await screen.findByTestId("perfume-invhome");
    fireEvent.click(screen.getByTestId("perfume-invhome-legend-120"));
    await waitFor(() => expect(api.getPerfumeInventoryHome).toHaveBeenCalledWith(expect.objectContaining({ bucket: "120" })));
    fireEvent.click(screen.getByTestId("perfume-invhome-site-008"));
    await waitFor(() => expect(api.getPerfumeInventoryHome).toHaveBeenCalledWith(expect.objectContaining({ bucket: "120", sites: "008" })));
    fireEvent.change(screen.getByTestId("perfume-invhome-search"), { target: { value: "one" } });
    await waitFor(() => expect(api.getPerfumeInventoryHome).toHaveBeenCalledWith(expect.objectContaining({ q: "one", sites: "008" })));
    fireEvent.click(screen.getByTestId("perfume-invhome-clear"));
    await waitFor(() => expect(api.getPerfumeInventoryHome).toHaveBeenLastCalledWith(expect.objectContaining({ q: undefined, sites: undefined, bucket: undefined })));
  });

  it("v3 layout: hides item_number, sold_qty, margin_pct, days_of_supply and all aging buckets by default", async () => {
    mount();
    await screen.findByTestId("perfume-invhome-items");
    const headers = screen.getAllByRole("columnheader").map((th) => th.textContent ?? "");
    expect(headers.some((h) => h.includes("Item #"))).toBe(false);
    expect(headers.some((h) => h.includes("Days of supply"))).toBe(false);
    expect(headers.some((h) => h.includes("Margin"))).toBe(false);
    expect(headers.some((h) => h.includes("30-day"))).toBe(false);
    expect(headers.some((h) => h.includes("60-day"))).toBe(false);
    expect(headers.some((h) => h.includes("90-day"))).toBe(false);
    // Core visible columns
    expect(headers.some((h) => h.includes("Item"))).toBe(true);
    expect(headers.some((h) => h.includes("On hand"))).toBe(true);
  });

  it("says plainly when no report is loaded", async () => {
    api.getPerfumeInventoryHome.mockResolvedValue({ ...home, snapshot: null, kpis: null });
    mount();
    expect((await screen.findByTestId("perfume-invhome-empty")).textContent).toContain("No HK inventory report loaded yet");
  });
});
