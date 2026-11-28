import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeDupRecommendations } from "../PerfumeDupRecommendations";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-28 17:17 CT: similar names reviewed one pair at a time — Merge / Not the same / Skip, pick which stays.
const card = (id: string, name: string) => ({ id, name, role: "customer", city: "Miami", state: "FL", phone: null, domain: null, people: 2 });
let rows = [
  { id: "r1", reasons: ["similar_name"], score: 0.92, first_seen_at: "2026-11-28", a: card("a1", "Kalli Trade"), b: card("b1", "Kalli Trade BV"), keep: "a" },
  { id: "r2", reasons: ["same_phone"], score: 0.8, first_seen_at: "2026-11-28", a: card("a2", "Rosa Perfumes"), b: card("b2", "Perfumeria Rosa"), keep: "a" },
];
const posts: Array<[string, unknown]> = [];
beforeEach(() => {
  posts.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (path === "/api/v1/perfume/contacts/duplicate-recommendations") return { open: rows.length, found: rows.length, scanned: true, rows };
    if (opts?.method === "POST") { posts.push([path, opts.body]); const id = (opts.body as { ids: string[] }).ids[0]; rows = rows.filter((r) => r.id !== id); return { merged: 1, dismissed: 1 }; }
    throw new Error(`unexpected ${path}`);
  });
});

describe("similar names, one pair at a time", () => {
  it("shows one pair, lets B stay, merges it, then marks the next not the same", async () => {
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><MemoryRouter><PerfumeDupRecommendations onDone={() => {}} /></MemoryRouter></ToastProvider></QueryClientProvider>);
    const one = await screen.findByTestId("perfume-duprec-one");
    expect(within(one).getByTestId("perfume-duprec-one-a").textContent).toContain("Kalli Trade");
    fireEvent.click(within(within(one).getByTestId("perfume-duprec-one-b")).getByRole("radio"));
    fireEvent.click(screen.getByTestId("perfume-duprec-one-merge"));
    await waitFor(() => expect(posts[0]).toEqual(["/api/v1/perfume/contacts/duplicate-recommendations/confirm", { ids: ["r1"], keep: { r1: "b" } }]));
    await waitFor(() => expect(screen.getByTestId("perfume-duprec-one-a").textContent).toContain("Rosa Perfumes"));
    fireEvent.click(screen.getByTestId("perfume-duprec-one-not"));
    await waitFor(() => expect(posts[1]).toEqual(["/api/v1/perfume/contacts/duplicate-recommendations/dismiss", { ids: ["r2"] }]));
    expect(await screen.findByTestId("perfume-duprec-done")).toBeTruthy();
  });
});
