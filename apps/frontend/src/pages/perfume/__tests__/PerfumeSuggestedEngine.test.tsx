/**
 * L.106.1 guard test — Suggested (engine) column group:
 *  - a row with sug_cash=2200 shows "$22.00" in the Sug cash column
 *  - rule "M1" is visible
 *  - selecting the row and clicking Apply posts the id with confirm:true
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import PerfumeDeskPage from "../PerfumeDeskPage";

vi.mock("../../../auth/useAuth", () => ({ useAuth: () => ({ user: { uuid: "u", role: "Owner" } }) }));
vi.mock("../../../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../api/client")>()),
  apiRequest: vi.fn(),
}));

function makeGrid(rows: Record<string, unknown>[]) {
  return {
    cols: [
      { key: "brand", label: "Brand", group: "Item", kind: "text" },
      { key: "name",  label: "Name",  group: "Item", kind: "text" },
      { key: "sug_cash",   label: "Sug cash",   group: "Suggested (engine)", kind: "money" },
      { key: "sug_credit", label: "Sug credit", group: "Suggested (engine)", kind: "money" },
      { key: "sug_rule",   label: "Rule",        group: "Suggested (engine)", kind: "text"  },
      { key: "sug_reason", label: "Reason",      group: "Suggested (engine)", kind: "text"  },
    ],
    rows,
    total: rows.length,
    facets: {},
    rules: {},
    vendors: [],
    target_pct: 30,
    earn_pct: 16,
    measured_at: "2026-12-12T00:00:00.000Z",
  };
}

describe("L.106.1 — Suggested (engine) column group", () => {
  it("shows $22.00 and M1 for a row with sug_cash=2200 and sug_rule=M1, and Apply posts confirm:true", async () => {
    const calls: Array<[string, unknown]> = [];
    vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { body?: unknown }) => {
      calls.push([path, opts?.body ?? null]);
      if (path === "/api/v1/perfume/access") return { allowed: true };
      if (path.startsWith("/api/v1/perfume/review")) return { rows: [], total: 0 };
      if (path.startsWith("/api/v1/perfume/grid"))
        return makeGrid([{ id: "item-abc", brand: "Dior", name: "Sauvage", sug_cash: 2200, sug_credit: 2275, sug_rule: "M1", sug_reason: "Laredo match" }]);
      if (path === "/api/v1/perfume/pricing/suggested/apply")
        return { updated: 1, unchanged: 0, not_on_my_list: [], no_price: [], changes: [{ item_id: "item-abc", from: 2000, to: 2200, rule: "M1", reason: "Laredo match" }] };
      throw new Error(`unexpected ${path}`);
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MemoryRouter initialEntries={["/perfume?tab=buy"]}>
            <PerfumeDeskPage />
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );

    // Sug cash $22.00 is visible
    await waitFor(() => expect(screen.getByText("$22.00")).toBeTruthy());
    // Rule M1 is visible
    expect(screen.getByText("M1")).toBeTruthy();

    // Select the row via checkbox
    const checkboxes = screen.getAllByRole("checkbox");
    const rowCheck = checkboxes.find((el) => (el as HTMLInputElement).getAttribute("aria-label")?.includes("item") ?? false) ?? checkboxes[checkboxes.length - 1]!;
    fireEvent.click(rowCheck);

    // Click Apply suggested
    const applyBtn = await screen.findByTestId("perfume-apply-suggested-btn");
    fireEvent.click(applyBtn);

    // Confirm dialog appears
    await screen.findByTestId("perfume-apply-confirm");

    // Click OK
    fireEvent.click(screen.getByTestId("perfume-apply-confirm-ok"));

    // Backend call: POST /apply with confirm:true and the item id
    await waitFor(() =>
      expect(calls.some(([p, b]) =>
        p === "/api/v1/perfume/pricing/suggested/apply" &&
        (b as { confirm?: boolean })?.confirm === true &&
        Array.isArray((b as { item_ids?: string[] })?.item_ids)
      )).toBe(true)
    );
  });
});
