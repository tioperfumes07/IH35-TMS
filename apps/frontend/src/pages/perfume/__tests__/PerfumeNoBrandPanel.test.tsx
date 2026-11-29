import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeNoBrandPanel } from "../PerfumeNoBrandPanel";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-28 17:24 CT: items with no brand, one row per short form; the owner names the brand once.
const posts: unknown[] = [];
beforeEach(() => {
  posts.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (path === "/api/v1/perfume/item-file-options") return { brands: ["NARCISO RODRIGUEZ", "TOM FORD"], models: [], sizes: [] };
    if (path === "/api/v1/perfume/item-file-no-brand" && opts?.method === "POST") { posts.push(opts.body); return { prefix: "NR", brand: "NARCISO RODRIGUEZ", remembered: true, updated: 61, already_an_item: [] }; }
    if (path === "/api/v1/perfume/item-file-no-brand") return { total: 70, on_inventory: 61, groups: [
      { prefix: "NR", items: 61, on_inventory: 61, samples: ["NR FOR HER EDP · 100 ml", "NR MUSC NOIR · 50 ml"], alias_brand: null },
      { prefix: "THE", items: 9, on_inventory: 0, samples: ["THE ONE · 100 ml"], alias_brand: null },
    ] };
    throw new Error(`not in this test: ${path}`);
  });
});

describe("Items › No brand", () => {
  it("lists short forms on my inventory, picks the brand once, applies with remember", async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><PerfumeNoBrandPanel /></ToastProvider></QueryClientProvider>);
    await screen.findByTestId("perfume-nobrand-cell-NR");
    expect(screen.queryByTestId("perfume-nobrand-cell-THE")).toBeNull(); // not on my inventory → hidden by default
    fireEvent.click(screen.getByTestId("perfume-nobrand-only-inventory"));
    await screen.findByTestId("perfume-nobrand-cell-THE");
    const cell = screen.getByTestId("perfume-nobrand-cell-NR");
    expect((within(cell).getByTestId("perfume-nobrand-apply-NR") as HTMLButtonElement).disabled).toBe(true);
    const input = within(cell).getByTestId("perfume-nobrand-brand-NR");
    fireEvent.focus(input); fireEvent.change(input, { target: { value: "narc" } });
    fireEvent.click(await screen.findByText("NARCISO RODRIGUEZ"));
    fireEvent.click(within(cell).getByTestId("perfume-nobrand-apply-NR"));
    await waitFor(() => expect(posts).toEqual([{ prefix: "NR", brand: "NARCISO RODRIGUEZ", remember: true }]));
  });
});
