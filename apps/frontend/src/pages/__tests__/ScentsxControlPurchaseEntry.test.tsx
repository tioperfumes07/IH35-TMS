import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi, beforeEach } from "vitest";
import * as scentsxApi from "../../api/scentsx";
import * as perfumeApi from "../../api/perfume";
import { ToastProvider } from "../../components/Toast";
import { ScentsxControlPurchaseEntry } from "../perfume/ScentsxControlPurchaseEntry";

vi.mock("../../api/scentsx", () => ({
  createPerfumePurchaseOrder: vi.fn(),
  getPerfumePOLineCost: vi.fn(),
}));

vi.mock("../../components/Combobox", () => ({
  SelectCombobox: ({ value, onChange, children, ...rest }: { value?: string; onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void; children?: React.ReactNode; [k: string]: unknown }) => (
    <select value={value ?? ""} onChange={onChange} {...rest}>{children}</select>
  ),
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
    <MemoryRouter initialEntries={["/perfume?tab=poentry"]}>
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <ScentsxControlPurchaseEntry />
        </ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.mocked(perfumeApi.listPerfumeVendors).mockResolvedValue({ vendors: [VENDOR] });
  vi.mocked(perfumeApi.listPerfumeLocations).mockResolvedValue({ locations: [LOCATION] });
  vi.mocked(perfumeApi.searchPerfumeItems).mockResolvedValue({ items: [ITEM] });
  vi.mocked(scentsxApi.createPerfumePurchaseOrder).mockResolvedValue({ id: "po-001", number: "PO-2026-0001", needs_approval: false });
  vi.mocked(scentsxApi.getPerfumePOLineCost).mockResolvedValue({ unit_cost_cents: 1500, source: "last cost" });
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

  // L.67.1b: single POST with header + lines (not two-phase)
  it("save sends a single POST with header and non-zero unit_cost_cents from prefill", async () => {
    wrap();
    // Wait for vendor data to load (option appears), then select
    await screen.findByRole("option", { name: "Fragrance House" });
    fireEvent.change(screen.getByTestId("po-entry-vendor"), { target: { value: "v-001" } });
    await waitFor(() => expect((screen.getByTestId("po-entry-vendor") as HTMLSelectElement).value).toBe("v-001"));
    // Add item — cost will be prefilled via getPerfumePOLineCost (1500 cents)
    const search = screen.getByTestId("po-entry-item-search");
    fireEvent.change(search, { target: { value: "Chan" } });
    await waitFor(() => expect(screen.getByText("Chanel No. 5 100ml")).toBeTruthy());
    fireEvent.mouseDown(screen.getByText("Chanel No. 5 100ml"));
    // Wait for cost prefill
    await waitFor(() => expect(vi.mocked(scentsxApi.getPerfumePOLineCost)).toHaveBeenCalledWith("item-001", "v-001"));
    await waitFor(() => expect(screen.getByTestId("po-entry-lines")).toBeTruthy());
    // Save
    fireEvent.click(screen.getByTestId("po-entry-save"));
    await waitFor(() => expect(vi.mocked(scentsxApi.createPerfumePurchaseOrder)).toHaveBeenCalledOnce());
    const call = vi.mocked(scentsxApi.createPerfumePurchaseOrder).mock.calls[0]![0];
    // Single POST body includes lines[]
    expect(call.lines).toBeDefined();
    expect(call.lines!.length).toBe(1);
    // Cost is non-zero (prefilled from last cost)
    expect(call.lines![0]!.unit_cost_cents).toBe(1500);
    expect(call.lines![0]!.item_id).toBe("item-001");
    expect(call.lines![0]!.qty).toBe(1);
  });

  // L.67.1d: PO number is a link (DocLink), not plain text
  it("done state shows PO number as a link", async () => {
    wrap();
    await screen.findByRole("option", { name: "Fragrance House" });
    fireEvent.change(screen.getByTestId("po-entry-vendor"), { target: { value: "v-001" } });
    await waitFor(() => expect((screen.getByTestId("po-entry-vendor") as HTMLSelectElement).value).toBe("v-001"));
    const search = screen.getByTestId("po-entry-item-search");
    fireEvent.change(search, { target: { value: "Chan" } });
    await waitFor(() => expect(screen.getByText("Chanel No. 5 100ml")).toBeTruthy());
    fireEvent.mouseDown(screen.getByText("Chanel No. 5 100ml"));
    await waitFor(() => expect(screen.getByTestId("po-entry-lines")).toBeTruthy());
    fireEvent.click(screen.getByTestId("po-entry-save"));
    await waitFor(() => expect(screen.getByTestId("po-entry-done")).toBeTruthy());
    expect(screen.getByTestId("po-entry-po-link")).toBeTruthy();
    expect(screen.getByTestId("po-entry-po-link").textContent).toBe("PO-2026-0001");
  });

  // L.67.1e: needs_approval banner shown when backend returns needs_approval: true
  it("shows needs-approval banner when backend says needs_approval true", async () => {
    vi.mocked(scentsxApi.createPerfumePurchaseOrder).mockResolvedValue({ id: "po-002", number: "PO-2026-0002", needs_approval: true });
    wrap();
    await screen.findByRole("option", { name: "Fragrance House" });
    fireEvent.change(screen.getByTestId("po-entry-vendor"), { target: { value: "v-001" } });
    await waitFor(() => expect((screen.getByTestId("po-entry-vendor") as HTMLSelectElement).value).toBe("v-001"));
    const search = screen.getByTestId("po-entry-item-search");
    fireEvent.change(search, { target: { value: "Chan" } });
    await waitFor(() => expect(screen.getByText("Chanel No. 5 100ml")).toBeTruthy());
    fireEvent.mouseDown(screen.getByText("Chanel No. 5 100ml"));
    await waitFor(() => expect(screen.getByTestId("po-entry-lines")).toBeTruthy());
    fireEvent.click(screen.getByTestId("po-entry-save"));
    await waitFor(() => expect(screen.getByTestId("po-entry-needs-approval")).toBeTruthy());
  });
});
