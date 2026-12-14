import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeResearchQueue, ResearchStrip } from "../PerfumeResearchQueue";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// ROUND 136.1 (PR-D): "Needs your eye" and "Rejected" — rows from the research ledger, Apply / Reject / Re-open, and the six-number strip.
const row = (over: Record<string, unknown>) => ({ id: "c1", company_id: "co1", company: "Rosa Perfumes", kind: "phone", value: "787-269-2656", source_type: "own_site",
  source_url: "https://rosa.test/contact", score: 70, reason: "name and city agree", found_by: "cc1", found_at: "2026-12-14T04:00:00Z", decided_at: null, on_file: null, can_apply: true, ...over });
const posts: Array<[string, unknown]> = [];
let queued: unknown[] = []; let rejected: unknown[] = []; let refuseOnce = false;
beforeEach(() => {
  posts.length = 0; refuseOnce = false;
  queued = [row({}), row({ id: "c2", company: "Zeta Scents", value: "https://zeta.test", kind: "website", score: 55, on_file: "https://old.zeta.test" })];
  rejected = [row({ id: "c9", company: "Old Aromas", value: "305 555 0199", reason: "country mismatch", score: 30 })];
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (path.startsWith("/api/v1/perfume/research/candidates?")) {
      const isRejected = path.includes("decision=rejected"); const rows = isRejected ? rejected : queued;
      return { decision: isRejected ? "rejected" : "queued", total: rows.length, rows };
    }
    if (path === "/api/v1/perfume/research/summary") return { by_decision: { applied: 412, queued: 37, rejected: 9, superseded: 0 }, companies: { found: 301, not_public: 44, not_finished: 618 } };
    if (opts?.method === "POST") {
      posts.push([path, opts.body]);
      if (refuseOnce) { refuseOnce = false; throw new clientApi.ApiError(409, { error: "field_not_blank", message: "This field already has a value.", on_file: "https://old.zeta.test" }); }
      return { id: "c1", decision: "applied", reason: null, wrote: true, replaced: null };
    }
    throw new Error(`unexpected ${path}`);
  });
});
const mount = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><MemoryRouter>{ui}</MemoryRouter></ToastProvider></QueryClientProvider>);
const tr = (panel: HTMLElement, text: string) => within(panel).getAllByText(text).map((el) => el.closest("tr")).find(Boolean)!;

describe("research queue — Needs your eye", () => {
  it("renders the queued rows and applies one", async () => {
    mount(<PerfumeResearchQueue mode="queued" />);
    const panel = await screen.findByTestId("perfume-research-queued");
    await waitFor(() => expect(within(panel).getByText("Rosa Perfumes")).toBeTruthy());
    expect(within(tr(panel, "Rosa Perfumes")).getByText("787-269-2656")).toBeTruthy();
    expect(within(tr(panel, "Zeta Scents")).getByText("https://old.zeta.test")).toBeTruthy();
    fireEvent.click(screen.getByTestId("perfume-research-apply-c1"));
    await waitFor(() => expect(posts[0]).toEqual(["/api/v1/perfume/research/candidates/c1/decide", { decision: "applied" }]));
  });

  it("a filled field shows both values and replaces only after the owner confirms", async () => {
    mount(<PerfumeResearchQueue mode="queued" />);
    await screen.findByTestId("perfume-research-apply-c2");
    refuseOnce = true;
    fireEvent.click(screen.getByTestId("perfume-research-apply-c2"));
    const modal = await screen.findByTestId("perfume-research-replace-modal");
    expect(within(modal).getByText("https://old.zeta.test")).toBeTruthy();
    expect(posts).toHaveLength(1);
    fireEvent.click(screen.getByTestId("perfume-research-replace-confirm"));
    await waitFor(() => expect(posts[1]).toEqual(["/api/v1/perfume/research/candidates/c2/decide", { decision: "applied", overwrite: true }]));
  });

  it("rejects with a reason, asked in the page", async () => {
    mount(<PerfumeResearchQueue mode="queued" />);
    fireEvent.click(await screen.findByTestId("perfume-research-reject-c1"));
    expect(posts).toHaveLength(0);
    fireEvent.change(await screen.findByTestId("perfume-research-reject-reason"), { target: { value: "wrong company" } });
    fireEvent.click(screen.getByTestId("perfume-research-reject-confirm"));
    await waitFor(() => expect(posts[0]).toEqual(["/api/v1/perfume/research/candidates/c1/decide", { decision: "rejected", reason: "wrong company" }]));
  });

  it("says so in a sentence when nothing is waiting", async () => {
    queued = [];
    mount(<PerfumeResearchQueue mode="queued" />);
    expect(await screen.findByText("No values waiting for your review.")).toBeTruthy();
  });
});

describe("research queue — Rejected", () => {
  it("renders the rejected rows with the reason and re-opens one", async () => {
    mount(<PerfumeResearchQueue mode="rejected" />);
    const panel = await screen.findByTestId("perfume-research-rejected");
    await waitFor(() => expect(within(panel).getByText("Old Aromas")).toBeTruthy());
    expect(within(tr(panel, "Old Aromas")).getByText("country mismatch")).toBeTruthy();
    expect(screen.queryByTestId("perfume-research-apply-c9")).toBeNull();
    fireEvent.click(screen.getByTestId("perfume-research-reopen-c9"));
    await waitFor(() => expect(posts[0]).toEqual(["/api/v1/perfume/research/candidates/c9/decide", { decision: "queued", reason: "country mismatch" }]));
  });
});

describe("research strip", () => {
  it("shows the six numbers from the summary", async () => {
    mount(<ResearchStrip />);
    const strip = await screen.findByTestId("perfume-research-strip");
    await waitFor(() => expect(strip.textContent).toContain("412"));
    for (const t of ["Values applied", "Needs your eye", "37", "Values rejected", "9", "Companies found", "301", "Companies not public", "44", "Companies not finished", "618"]) expect(strip.textContent).toContain(t);
  });
});
