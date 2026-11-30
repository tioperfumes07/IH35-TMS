import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeWholesalePanel } from "../PerfumeWholesalePanel";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

const level = { id: "lv1", name: "Wholesale", channel: "wholesale", active: true, tester_pct: 70, markup_pct: null, margin_pct: null };
const item = { item_id: "i1", display_name: "ARMAF · CLUB NUIT · 100 ml", tio_code: "56001", brand: "ARMAF", family: null, category: "Fragrance", product_type: "Regular",
  conc: "EDP", gender: "M", upc: "123456789012", case_pack: 6, min_order_qty: 6, available: 50, price_cents: 2250, case_price_cents: 13500, price_from: "rule",
  regular_item_id: null, regular_name: null, breaks: [], price_set_on: null, origin_country: "US", hs_code: "3303.00" };

beforeEach(() => {
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string) => {
    if (path.startsWith("/api/v1/perfume/price-levels")) return { levels: [level] };
    if (path.startsWith("/api/v1/perfume/catalogs")) return { kinds: [] };
    if (path.startsWith("/api/v1/perfume/families")) return { rows: [] };
    if (path.startsWith("/api/v1/perfume/wholesale-list")) return { level, rows: [item], total: 1 };
    throw new Error(`unexpected ${path}`);
  });
});

const mount = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><PerfumeWholesalePanel /></ToastProvider></QueryClientProvider></MemoryRouter>);

describe("PerfumeWholesalePanel", () => {
  it("v3 layout: hides TIO code, gender, UPC, case pack, case price, quantity breaks and price date by default", async () => {
    mount();
    await waitFor(() => expect(screen.queryAllByText("ARMAF · CLUB NUIT · 100 ml").length).toBeGreaterThan(0));
    const headers = screen.getAllByRole("columnheader").map((th) => th.textContent ?? "");
    expect(headers.some((h) => h.includes("TIO code"))).toBe(false);
    expect(headers.some((h) => h.includes("Gender"))).toBe(false);
    expect(headers.some((h) => h.includes("UPC"))).toBe(false);
    expect(headers.some((h) => h.includes("Case pack"))).toBe(false);
    expect(headers.some((h) => h.includes("Case price"))).toBe(false);
    expect(headers.some((h) => h.includes("Quantity breaks"))).toBe(false);
    expect(headers.some((h) => h.includes("Price date"))).toBe(false);
    // Core visible columns
    expect(headers.some((h) => h.includes("Item"))).toBe(true);
    expect(headers.some((h) => h.includes("Price"))).toBe(true);
  });
});
