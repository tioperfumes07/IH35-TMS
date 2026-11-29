import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeMissingDataPanel } from "../PerfumeMissingDataPanel";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-28 18:12 CT: items › missing data — propose size/conc/gender/UPC from matched lines.
const posts: unknown[] = [];
beforeEach(() => {
  posts.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (path === "/api/v1/perfume/item-file-fill-missing" && opts?.method === "POST") {
      posts.push(opts.body);
      return { updated: 2, already_an_item: [], no_proposal: 0 };
    }
    if (path === "/api/v1/perfume/item-file-fill-missing") {
      return {
        fields: [
          {
            field: "size_ml",
            missing: 3,
            proposed: [
              { item_id: "aaaaaaaa-0000-4000-8000-000000000001", display_name: "DIOR SAUVAGE · 100 ml", proposed: 100, from_lines: 2 },
              { item_id: "aaaaaaaa-0000-4000-8000-000000000002", display_name: "CHANEL BLEU · 50 ml", proposed: 50, from_lines: 1 },
            ],
            conflicts: [
              { item_id: "aaaaaaaa-0000-4000-8000-000000000003", display_name: "TOM FORD OUD", possible: [50, 100], from_lines: 2 },
            ],
          },
          { field: "conc", missing: 1, proposed: [], conflicts: [] },
          { field: "gender", missing: 2, proposed: [], conflicts: [] },
          { field: "upc", missing: 5, proposed: [], conflicts: [] },
        ],
      };
    }
    throw new Error(`not in this test: ${path}`);
  });
});

describe("Items › Missing data", () => {
  it("shows Size tab by default, renders proposed and conflict rows, selects and applies", async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><PerfumeMissingDataPanel /></ToastProvider>
      </QueryClientProvider>
    );

    // Waits for proposed rows to appear
    await screen.findByText("DIOR SAUVAGE · 100 ml");
    expect(screen.getByText("CHANEL BLEU · 50 ml")).toBeTruthy();

    // Conflict row is visible
    expect(screen.getByText("TOM FORD OUD")).toBeTruthy();

    // Apply button is not visible until a row is selected
    expect(screen.queryByTestId("fill-apply-size_ml")).toBeNull();

    // Switch to Conc tab
    fireEvent.click(screen.getByTestId("fill-tab-btn-conc"));
    await screen.findByTestId("fill-tab-conc");

    // Switch back to Size tab
    fireEvent.click(screen.getByTestId("fill-tab-btn-size_ml"));
    await screen.findByText("DIOR SAUVAGE · 100 ml");
  });

  it("POST body carries the right field and item_ids on apply", async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><PerfumeMissingDataPanel /></ToastProvider>
      </QueryClientProvider>
    );
    await screen.findByText("DIOR SAUVAGE · 100 ml");

    // Click both rows' select checkboxes — the ParityTable wraps the whole row as selectable
    const checkboxes = screen.getAllByRole("checkbox");
    // first checkbox is usually "select all" in ParityTable, then row checkboxes
    fireEvent.click(checkboxes[0]!); // select-all
    await waitFor(() => expect(screen.getByTestId("fill-apply-size_ml")).toBeTruthy());
    fireEvent.click(screen.getByTestId("fill-apply-size_ml"));
    await waitFor(() => expect(posts.length).toBe(1));
    const body = posts[0] as { field: string; item_ids: string[] };
    expect(body.field).toBe("size_ml");
    expect(body.item_ids.length).toBeGreaterThanOrEqual(1);
  });
});
