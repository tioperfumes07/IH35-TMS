import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeSavedListsBar, groupMyLists, myListLabel, savedListLabel } from "../PerfumeSavedListsBar";
import type { PerfumeSavedList } from "../../../api/perfume";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-19 05:46 CT: save the current lists, then switch between them — nothing is deleted.
// L.158 owner 2026-12-14 16:18 CT: "all lists should be merged into jsut one" — ONE picker; a list's prices and costs switch together.
const S = (o: Partial<PerfumeSavedList>): PerfumeSavedList => ({ key: "k", vendor_id: "vo", vendor_name: "MY OFFER", kind: "offer", number: 1, name: "n", list_ids: ["l"], files: ["f"],
  first_date: "2026-11-13", last_date: "2026-11-13", lines: 582, in_use: false, imported_at: "2026-11-13T10:00:00Z", ...o });
let saved: PerfumeSavedList[] = [];
const posts: unknown[] = [];
beforeEach(() => {
  posts.length = 0;
  saved = [
    S({ key: "Offer v3", number: 1, name: "Offer v3", first_date: "2026-12-07", last_date: "2026-12-07", lines: 1056, in_use: true, imported_at: "2026-12-07T10:00:00Z" }),
    S({ key: "HK 12-07", vendor_id: "vi", kind: "inventory", number: 1, name: "HK 12-07", first_date: "2026-12-07", last_date: "2026-12-07", lines: 4854, in_use: true, imported_at: "2026-12-07T11:00:00Z" }),
    S({ key: "My list 12-14-2026", number: 2, name: "My list 12-14-2026", first_date: "2026-12-14", last_date: "2026-12-14", lines: 1056, imported_at: "2026-12-14T21:00:00Z" }),
    S({ key: "My list 12-14-2026", vendor_id: "vi", kind: "inventory", number: 2, name: "My list 12-14-2026", first_date: "2026-12-14", last_date: "2026-12-14", lines: 4841, imported_at: "2026-12-14T21:00:01Z" }),
  ];
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (path === "/api/v1/perfume/mine/saved-lists") return { saved };
    if (path === "/api/v1/perfume/mine/my-list/use") {
      posts.push(opts?.body);
      const b = opts?.body as { key: string | null };
      saved = saved.map((s) => ({ ...s, in_use: s.key === b.key }));
      return { ok: true, price_in_use: 1, cost_in_use: 1 };
    }
    throw new Error(`unexpected ${path}`);
  });
});

describe("My list (one list: prices + costs)", () => {
  it("one side keeps its own label", () => {
    expect(savedListLabel(S({ number: 2, name: "LISTA IVA testers", first_date: "2026-11-19", last_date: "2026-11-19", lines: 108 }))).toBe("Offer 2 · LISTA IVA testers · Nov 19, 2026 · 108 lines");
  });
  it("groups the price side and the cost side of one name into one list", () => {
    const g = groupMyLists(saved);
    expect(g.map((x) => [x.name, x.price?.lines ?? null, x.cost?.lines ?? null])).toEqual([["Offer v3", 1056, null], ["HK 12-07", null, 4854], ["My list 12-14-2026", 1056, 4841]]);
    expect(myListLabel(g[2]!)).toBe("My list 3 · My list 12-14-2026 · Dec 14, 2026 · 1,056 priced · 4,841 with cost");
  });
  it("one pick puts both sides of the list in use", async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><PerfumeSavedListsBar /></ToastProvider></QueryClientProvider>);
    const input = await screen.findByRole("combobox", { name: "My list" }) as HTMLInputElement;
    await waitFor(() => expect(screen.getByTestId("perfume-saved-in-use").textContent).toContain("Prices: Offer v3 · Costs and stock: HK 12-07"));
    fireEvent.focus(input); fireEvent.click(input);
    fireEvent.click(await screen.findByText("My list 3 · My list 12-14-2026 · Dec 14, 2026 · 1,056 priced · 4,841 with cost"));
    await waitFor(() => expect(posts).toEqual([{ key: "My list 12-14-2026" }]));
    await waitFor(() => expect(screen.getByTestId("perfume-saved-in-use").textContent).toContain("Prices: My list 12-14-2026 · Costs and stock: My list 12-14-2026"));
  });
});
