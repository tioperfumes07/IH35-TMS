import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import PerfumeDeskPage from "../PerfumeDeskPage";

vi.mock("../../../auth/useAuth", () => ({ useAuth: () => ({ user: { uuid: "u", role: "Owner" } }) }));
vi.mock("../../../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/client")>()),
  apiRequest: vi.fn(),
}));

// 5 vendors: cheapest 3 by price = ALPHA (100), BETA (200), GAMMA (300); expensive = DELTA (400), ECHO (500)
const BUY_COLS = [
  { key: "brand", label: "Brand", group: "Item", kind: "text" },
  { key: "my_offer_price", label: "My offer price", group: "Mine", kind: "money" },
  { key: "v:alpha:price", label: "List price", group: "ALPHA", kind: "money" },
  { key: "v:beta:price",  label: "List price", group: "BETA",  kind: "money" },
  { key: "v:gamma:price", label: "List price", group: "GAMMA", kind: "money" },
  { key: "v:delta:price", label: "List price", group: "DELTA", kind: "money" },
  { key: "v:echo:price",  label: "List price", group: "ECHO",  kind: "money" },
];
const BUY_ROWS = [
  { id: "i1", brand: "ARMAF", my_offer_price: 1800, "v:alpha:price": 100, "v:beta:price": 200, "v:gamma:price": 300, "v:delta:price": 400, "v:echo:price": 500 },
];
const BUY_GRID = { cols: BUY_COLS, rows: BUY_ROWS, total: 1, facets: {}, rules: {}, vendors: [], target_pct: 11, earn_pct: 16, measured_at: "2026-12-01T00:00:00.000Z" };

// 5 wholesaler vendors for comp/analysis views (returned by /api/v1/perfume/vendors)
const VENDOR_LIST = {
  vendors: [
    { id: "v1", name: "PCA",   roles: ["wholesale"] },
    { id: "v2", name: "MTZ",   roles: ["wholesale"] },
    { id: "v3", name: "EXC",   roles: ["wholesale"] },
    { id: "v4", name: "BHD",   roles: ["wholesale"] },
    { id: "v5", name: "LTD",   roles: ["wholesale"] },
  ],
};

// Competition view uses c: prefix; useCompPicks controls which are shown (3 by default after L.72.13)
const COMP_COLS = [
  { key: "brand", label: "Brand", group: "Item", kind: "text" },
  { key: "my_offer_price", label: "My offer price", group: "Mine", kind: "money" },
  { key: "c:v1:price", label: "List price", group: "PCA", kind: "money" },
  { key: "c:v2:price", label: "List price", group: "MTZ", kind: "money" },
  { key: "c:v3:price", label: "List price", group: "EXC", kind: "money" },
  { key: "c:v4:price", label: "List price", group: "BHD", kind: "money" },
  { key: "c:v5:price", label: "List price", group: "LTD", kind: "money" },
];
const COMP_GRID = { cols: COMP_COLS, rows: [{ id: "i1", brand: "ARMAF", my_offer_price: 1800 }], total: 1, facets: {}, rules: {}, vendors: [], measured_at: "2026-12-01T00:00:00.000Z" };

function setup(tab: string) {
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string) => {
    if (path === "/api/v1/perfume/access") return { allowed: true };
    if (path.startsWith("/api/v1/perfume/review")) return { rows: [], total: 0 };
    if (path === "/api/v1/perfume/vendors") return VENDOR_LIST;
    if (path.startsWith("/api/v1/perfume/grid")) {
      if (path.includes("view=buy")) return BUY_GRID;
      if (path.includes("view=comp")) return COMP_GRID;
      if (path.includes("view=analysis")) return COMP_GRID;
      return BUY_GRID;
    }
    throw new Error(`unexpected ${path}`);
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[`/perfume?tab=${tab}`]}>
          <PerfumeDeskPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe("L.72.13 — 3 cheapest vendor columns by default", () => {
  beforeEach(() => { window.localStorage.clear(); });

  it("buy view shows only 3 vendor column groups by default (cheapest by price)", async () => {
    setup("buy");
    // Wait for the group-band row (rendered once columns are known)
    const groupRow = await screen.findByTestId("parity-table-column-groups");
    // After data loads (rows with prices), sortedVendorIds = [alpha,beta,gamma,delta,echo] and default = first 3 cheapest
    await waitFor(() => {
      const text = groupRow.textContent ?? "";
      expect(text).toContain("ALPHA");
      expect(text).toContain("BETA");
      expect(text).toContain("GAMMA");
      expect(text).not.toContain("DELTA");
      expect(text).not.toContain("ECHO");
    });
  });

  it("buy view shows a 4th vendor group after adding it via saved picker state", async () => {
    // Pre-seed the localStorage pick to include DELTA (4th vendor) explicitly
    window.localStorage.setItem("perfume-vendor-pick-buy-v2", JSON.stringify(["alpha", "beta", "gamma", "delta"]));
    setup("buy");
    const groupRow = await screen.findByTestId("parity-table-column-groups");
    await waitFor(() => {
      const text = groupRow.textContent ?? "";
      expect(text).toContain("ALPHA");
      expect(text).toContain("DELTA");
      expect(text).not.toContain("ECHO");
    });
  });

  it("comp view shows only 3 competitor groups by default (first 3 from vendor list)", async () => {
    // Competition view: c:*:price columns are default-visible and managed by useCompPicks (3 by default after L.72.13)
    setup("comp");
    const groupRow = await screen.findByTestId("parity-table-column-groups");
    await waitFor(() => {
      const text = groupRow.textContent ?? "";
      // First 3 competitors from vendor list (v1, v2, v3 = PCA, MTZ, EXC)
      expect(text).toContain("PCA");
      expect(text).toContain("MTZ");
      expect(text).toContain("EXC");
      // 4th and 5th should be hidden by compOff
      expect(text).not.toContain("BHD");
      expect(text).not.toContain("LTD");
    });
  });
});
