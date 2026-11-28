/**
 * PerfumeCompanyBrandsTab (CC-2 L.41): Brands tab — sortable table, brand links to traders, empty state.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { PerfumeCompanyBrandsTab } from "../PerfumeCompanyBrandsTab";

vi.mock("../../../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/client")>()),
  apiRequest: vi.fn(),
}));

const mount = (ui: React.ReactNode) =>
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        {ui}
      </QueryClientProvider>
    </MemoryRouter>,
  );

describe("PerfumeCompanyBrandsTab", () => {
  beforeEach(() => {
    vi.mocked(clientApi.apiRequest).mockResolvedValue({
      brands: [
        { brand: "CHANEL", vendor_lines: 5, customer_units: 12, customer_last_bought: "2026-10-15", open_trades: 1 },
        { brand: "DIOR", vendor_lines: 3, customer_units: 0, customer_last_bought: null, open_trades: 0 },
      ],
    });
  });

  it("renders brand rows with correct data", async () => {
    mount(<PerfumeCompanyBrandsTab companyId="co-1" />);
    await waitFor(() => expect(screen.getByText("CHANEL")).toBeInTheDocument());
    expect(screen.getByText("DIOR")).toBeInTheDocument();
  });

  it("brand link goes to traders tab filtered to that brand", async () => {
    mount(<PerfumeCompanyBrandsTab companyId="co-1" />);
    await waitFor(() => expect(screen.getByTestId("perfume-brands-link-CHANEL")).toBeInTheDocument());
    const link = screen.getByTestId("perfume-brands-link-CHANEL") as HTMLAnchorElement;
    expect(link.href).toContain("tab=traders");
    expect(link.href).toContain("brands=CHANEL");
  });

  it("shows empty state when no brands", async () => {
    vi.mocked(clientApi.apiRequest).mockResolvedValue({ brands: [] });
    mount(<PerfumeCompanyBrandsTab companyId="co-empty" />);
    await waitFor(() => expect(screen.getByText("No brands on file for this company.")).toBeInTheDocument());
  });
});
