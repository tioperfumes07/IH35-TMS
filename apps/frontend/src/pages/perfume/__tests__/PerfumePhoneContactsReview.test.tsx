import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumePhoneContactsReview } from "../PerfumePhoneContactsReview";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-28 17:24 CT: phone contacts not assigned — own tab, select several, delete (archive) or put back.
const rows = [
  { id: "p1", name: "Ana Buyer", company_text: "Rosa", phones: ["+52 81 5555 0101"], emails: [], country: "Mexico", section: "Mexico", books: null, why: null, assigned_company_id: null, assigned_company: null, assigned_at: null, archived_at: null, archive_reason: null },
  { id: "p2", name: "Cousin Joe", company_text: null, phones: ["+1 956 555 0102"], emails: [], country: "USA", section: "USA", books: null, why: null, assigned_company_id: null, assigned_company: null, assigned_at: null, archived_at: null, archive_reason: null },
];
const posts: Array<[string, unknown]> = [];
beforeEach(() => {
  posts.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (path.startsWith("/api/v1/perfume/phone-contacts?")) return { total: 2, rows, counts: { unassigned: 908, assigned: 276, deleted: 3 }, sections: [{ section: "Mexico", n: 691 }, { section: "USA", n: 345 }] };
    if (opts?.method === "POST") { posts.push([path, opts.body]); return { deleted: 2, restored: 0 }; }
    throw new Error(`unexpected ${path}`);
  });
});
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><MemoryRouter><PerfumePhoneContactsReview /></MemoryRouter></ToastProvider></QueryClientProvider>);

describe("phone contacts review", () => {
  it("shows the counts, selects several, asks in the page, and deletes (archives) them", async () => {
    mount();
    await waitFor(() => expect(screen.getByTestId("perfume-phone-review-unassigned").textContent).toContain("908"));
    expect(screen.getByTestId("perfume-phone-review-deleted").textContent).toContain("3");
    const panel = screen.getByTestId("perfume-phone-review");
    const row = (name: string) => within(panel).getAllByText(name).map((el) => el.closest("tr")).find(Boolean)!;
    fireEvent.click(within(row("Ana Buyer")).getByRole("checkbox"));
    fireEvent.click(within(row("Cousin Joe")).getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("perfume-phone-review-delete"));
    expect(posts).toHaveLength(0);
    fireEvent.click(await screen.findByTestId("perfume-phone-review-delete-confirm"));
    await waitFor(() => expect(posts[0]).toEqual(["/api/v1/perfume/phone-contacts/delete", { ids: ["p1", "p2"] }]));
  });
});
