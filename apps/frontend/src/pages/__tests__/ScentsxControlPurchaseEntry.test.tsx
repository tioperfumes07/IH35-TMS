import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import * as scentsxApi from "../../api/scentsx";
import * as perfumeApi from "../../api/perfume";
import { ToastProvider } from "../../components/Toast";
import { ScentsxControlPurchaseEntry } from "../perfume/ScentsxControlPurchaseEntry";

vi.mock("../../api/scentsx", () => ({
  createPerfumePurchaseOrder: vi.fn(),
  addPerfumePurchaseLine: vi.fn(),
}));

vi.mock("../../api/perfume", () => ({
  listPerfumeVendors: vi.fn(),
  listPerfumeLocations: vi.fn(),
  searchPerfumeItems: vi.fn(),
}));

const VENDOR = { id: "v-001", name: "Fragrance House", kind: "buy", roles: [], active: true, sort_order: 0, earn_pct: null };
const ITEM = { id: "item-001", display_name: "Chanel No. 5 100ml", internal_code: "CH100", upcs: null };
const LOCATION = { code: "011", name: "Laredo", sort_order: 1, active: true, updated_at: "2026-01-01T00:00:00Z" };

function wrap() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <ScentsxControlPurchaseEntry />
      </ToastProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.mocked(perfumeApi.listPerfumeVendors).mockResolvedValue({ vendors: [VENDOR] });
  vi.mocked(perfumeApi.listPerfumeLocations).mockResolvedValue({ locations: [LOCATION] });
  vi.mocked(perfumeApi.searchPerfumeItems).mockResolvedValue({ items: [ITEM] });
  vi.mocked(scentsxApi.createPerfumePurchaseOrder).mockResolvedValue({ id: "po-001", number: "PO-2026-0001" });
  vi.mocked(scentsxApi.addPerfumePurchaseLine).mockResolvedValue({ id: "pol-001" });
});

describe("ScentsxControlPurchaseEntry", () => {
  it("renders CONTROL header and vendor selector", async () => {
    wrap();
    expect(screen.getByTestId("po-entry-header")).toBeTruthy();
    expect(screen.getByTestId("po-entry-panel")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("po-entry-vendor")).toBeTruthy());
  });

  it("searches items and adds a line", async () => {
    wrap();
    const search = screen.getByTestId("po-entry-item-search");
    fireEvent.change(search, { target: { value: "Chan" } });
    await waitFor(() => expect(screen.getByText("Chanel No. 5 100ml")).toBeTruthy());
    fireEvent.mouseDown(screen.getByText("Chanel No. 5 100ml"));
    await waitFor(() => expect(screen.getByTestId("po-entry-lines")).toBeTruthy());
  });

  it("requires a vendor to save", async () => {
    wrap();
    const search = screen.getByTestId("po-entry-item-search");
    fireEvent.change(search, { target: { value: "Chan" } });
    await waitFor(() => fireEvent.mouseDown(screen.getByText("Chanel No. 5 100ml")));
    await waitFor(() => expect(screen.getByTestId("po-entry-save")).toBeTruthy());
    fireEvent.click(screen.getByTestId("po-entry-save"));
    expect(vi.mocked(scentsxApi.createPerfumePurchaseOrder)).not.toHaveBeenCalled();
  });

  it("shows totals row and clear button after adding a line", async () => {
    wrap();
    const search = screen.getByTestId("po-entry-item-search");
    fireEvent.change(search, { target: { value: "Chan" } });
    await waitFor(() => fireEvent.mouseDown(screen.getByText("Chanel No. 5 100ml")));
    await waitFor(() => expect(screen.getByTestId("po-entry-total-units")).toBeTruthy());
    expect(screen.getByTestId("po-entry-total-units").textContent).toBe("1");
    expect(screen.getByTestId("po-entry-clear")).toBeTruthy();
  });

  it("clear button removes all lines", async () => {
    wrap();
    const search = screen.getByTestId("po-entry-item-search");
    fireEvent.change(search, { target: { value: "Chan" } });
    await waitFor(() => fireEvent.mouseDown(screen.getByText("Chanel No. 5 100ml")));
    await waitFor(() => expect(screen.getByTestId("po-entry-clear")).toBeTruthy());
    fireEvent.click(screen.getByTestId("po-entry-clear"));
    await waitFor(() => expect(screen.queryByTestId("po-entry-clear")).toBeNull());
  });
});
