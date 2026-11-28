/**
 * PerfumeReportsHub tests — L.40 CC-2 (tabs, hover-menu items, click-opens).
 * Done = type tabs render, hover dropdown lists the right reports, clicking a pick opens the panel.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeReportsHubPanel } from "../PerfumeReportsHubPanel";

vi.mock("../../../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/client")>()),
  apiRequest: vi.fn(),
}));

vi.mock("../PerfumeReceivablesPanel", () => ({ PerfumeReceivablesPanel: () => <div data-testid="mock-receivables" /> }));
vi.mock("../PerfumeRankingPanel", () => ({ PerfumeRankingPanel: () => <div data-testid="mock-ranking" /> }));
vi.mock("../PerfumeAccountsPanel", () => ({ PerfumeAccountsPanel: () => <div data-testid="mock-accounts" /> }));
vi.mock("../PerfumeSalespeoplePanel", () => ({ PerfumeSalespeoplePanel: () => <div data-testid="mock-salespeople" /> }));
vi.mock("../PerfumePayablesPanel", () => ({ PerfumePayablesPanel: () => <div data-testid="mock-payables" /> }));
vi.mock("../PerfumeVendorRankingPanel", () => ({ PerfumeVendorRankingPanel: () => <div data-testid="mock-vendorranking" /> }));
vi.mock("../PerfumeInventoryPanel", () => ({ PerfumeValuationPanel: () => <div data-testid="mock-valuation" /> }));
vi.mock("../PerfumeFamiliesPanel", () => ({ PerfumeReorderPanel: () => <div data-testid="mock-reorder" />, FamilySelect: () => null }));
vi.mock("../PerfumeStatementsPanel", () => ({ PerfumeStatementsPanel: () => <div data-testid="mock-statements" /> }));
vi.mock("../PerfumeSalesTaxPanel", () => ({ PerfumeSalesTaxPanel: () => <div data-testid="mock-salestax" /> }));

beforeEach(() => {
  vi.mocked(clientApi.apiRequest).mockResolvedValue({
    rows: [], total: { payments: 0, amount_cents: 0, applied_cents: 0 }, truncated: false,
    from: "2026-11-01", to: "2026-11-28",
  });
});

const mount = () =>
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider>
          <PerfumeReportsHubPanel />
        </ToastProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );

describe("PerfumeReportsHubPanel", () => {
  it("renders all 6 type tabs", () => {
    mount();
    expect(screen.getByTestId("perfume-reports-type-sales")).toBeInTheDocument();
    expect(screen.getByTestId("perfume-reports-type-ar")).toBeInTheDocument();
    expect(screen.getByTestId("perfume-reports-type-ap")).toBeInTheDocument();
    expect(screen.getByTestId("perfume-reports-type-items")).toBeInTheDocument();
    expect(screen.getByTestId("perfume-reports-type-pricing")).toBeInTheDocument();
    expect(screen.getByTestId("perfume-reports-type-accounting")).toBeInTheDocument();
  });

  it("hover on a type tab shows its drop-down items", async () => {
    mount();
    const arTab = screen.getByTestId("perfume-reports-type-ar").parentElement!;
    fireEvent.mouseEnter(arTab);
    await waitFor(() => expect(screen.getByTestId("perfume-reports-menu-ar")).toBeInTheDocument());
    expect(screen.getByTestId("perfume-reports-pick-receivables")).toBeInTheDocument();
    expect(screen.getByTestId("perfume-reports-pick-ranking")).toBeInTheDocument();
    expect(screen.getByTestId("perfume-reports-pick-accounts")).toBeInTheDocument();
    expect(screen.getByTestId("perfume-reports-pick-payments")).toBeInTheDocument();
  });

  it("clicking a pick from the drop-down opens that panel", async () => {
    mount();
    const arTab = screen.getByTestId("perfume-reports-type-ar").parentElement!;
    fireEvent.mouseEnter(arTab);
    await waitFor(() => expect(screen.getByTestId("perfume-reports-menu-ar")).toBeInTheDocument());
    fireEvent.click(screen.getByTestId("perfume-reports-pick-ranking"));
    await waitFor(() => expect(screen.getByTestId("perfume-reports-panel-ranking")).toBeInTheDocument());
    expect(screen.getByTestId("mock-ranking")).toBeInTheDocument();
  });

  it("clicking the type tab itself switches to it and shows first report sub-tab", async () => {
    mount();
    fireEvent.click(screen.getByTestId("perfume-reports-type-ap"));
    await waitFor(() => expect(screen.getByTestId("perfume-reports-panel-payables")).toBeInTheDocument());
    expect(screen.getByTestId("mock-payables")).toBeInTheDocument();
  });

  it("Sales type hover shows salesinquiry, salespeople, returns", async () => {
    mount();
    const salesTab = screen.getByTestId("perfume-reports-type-sales").parentElement!;
    fireEvent.mouseEnter(salesTab);
    await waitFor(() => expect(screen.getByTestId("perfume-reports-menu-sales")).toBeInTheDocument());
    expect(screen.getByTestId("perfume-reports-pick-salesinquiry")).toBeInTheDocument();
    expect(screen.getByTestId("perfume-reports-pick-salespeople")).toBeInTheDocument();
    expect(screen.getByTestId("perfume-reports-pick-returns")).toBeInTheDocument();
  });
});
