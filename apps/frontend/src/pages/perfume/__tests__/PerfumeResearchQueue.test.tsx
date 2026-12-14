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

// ROUND 167.1: "Needs your eye" is one card per company — Vanity Trading's five values are ONE card with ONE address line.
const line = (over: Record<string, unknown>) => ({ group: "phone", kinds: ["phone"], found: "x", on_file: null, conflict: false, can_apply: true, candidate_ids: ["x"], score: 70,
  sources: [{ source_type: "own_site", source_url: "https://vanity.test" }], reasons: [], ...over });
const vanity = { company_id: "v1", company: "Vanity Trading Inc.", score: 70, missing: ["website"], values: 4, lines: [
  line({ group: "address", kinds: ["address", "city", "state", "country"], found: "125 NEW FIELD AVE, EDISON, NJ, USA", on_file: "1 Wall Street, New York", conflict: true, candidate_ids: ["a1", "a2", "a3", "a4"] }),
] };
const zeta = { company_id: "z1", company: "Zeta Scents", score: 55, missing: [], values: 2, lines: [
  line({ group: "website", kinds: ["website"], found: "https://zeta.test", candidate_ids: ["w1"] }),
  line({ group: "people", kinds: ["person_name"], found: "Ana Ruiz", can_apply: false, candidate_ids: ["p1"] }),
] };

describe("research queue — Needs your eye (cards)", () => {
  beforeEach(() => {
    const base = vi.mocked(clientApi.apiRequest).getMockImplementation()!;
    vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) =>
      (path.startsWith("/api/v1/perfume/research/candidates/cards") && !path.includes("decision=rejected") ? { cards_total: queued.length ? 2 : 0, values_total: queued.length ? 6 : 0, same_as_on_file_hidden: 1, cards: queued.length ? [vanity, zeta] : [] } : base(path, opts)));
  });

  it("one card per company, the address parts on one line, the header counts companies and values", async () => {
    mount(<PerfumeResearchQueue mode="queued" />);
    const card = await screen.findByTestId("perfume-research-card-v1");
    expect(within(card).getAllByTestId("perfume-research-line-address")).toHaveLength(1);
    expect(within(card).getByText("125 NEW FIELD AVE, EDISON, NJ, USA")).toBeTruthy();
    expect(within(card).getByText("1 Wall Street, New York")).toBeTruthy();
    expect(screen.getAllByText("Vanity Trading Inc.")).toHaveLength(1);
    expect(screen.getByTestId("perfume-research-cards-count").textContent).toBe("2 companies (6 values)");
    expect(within(card).getByTestId("perfume-research-card-note").textContent).toBe("Vanity Trading Inc. — already in your list. These values are proposed for it.");
  });

  it("Accept all with a value on file asks first, then posts every candidate behind the card", async () => {
    mount(<PerfumeResearchQueue mode="queued" />);
    fireEvent.click(await screen.findByTestId("perfume-research-accept-all-v1"));
    const modal = await screen.findByTestId("perfume-research-replace-modal");
    expect(within(modal).getByText("1 Wall Street, New York")).toBeTruthy();
    expect(posts).toHaveLength(0);
    fireEvent.click(screen.getByTestId("perfume-research-replace-confirm"));
    await waitFor(() => expect(posts.map((p) => p[0])).toEqual(["a1", "a2", "a3", "a4"].map((id) => `/api/v1/perfume/research/candidates/${id}/decide`)));
    expect(posts[0]![1]).toEqual({ decision: "applied", overwrite: true });
  });

  it("Accept all on a card with blank fields applies the company fields; Reject all rejects every value", async () => {
    mount(<PerfumeResearchQueue mode="queued" />);
    fireEvent.click(await screen.findByTestId("perfume-research-accept-all-z1"));
    await waitFor(() => expect(posts).toEqual([["/api/v1/perfume/research/candidates/w1/decide", { decision: "applied" }]]));
    posts.length = 0;
    fireEvent.click(screen.getByTestId("perfume-research-reject-all-z1"));
    await waitFor(() => expect(posts.map((p) => p[0])).toEqual(["w1", "p1"].map((id) => `/api/v1/perfume/research/candidates/${id}/decide`)));
  });

  it("a single line can be rejected alone", async () => {
    mount(<PerfumeResearchQueue mode="queued" />);
    fireEvent.click(await screen.findByTestId("perfume-research-line-reject-p1"));
    await waitFor(() => expect(posts).toEqual([["/api/v1/perfume/research/candidates/p1/decide", { decision: "rejected", reason: "rejected by the owner on the card" }]]));
  });

  it("says so in a sentence when nothing is waiting", async () => {
    queued = [];
    mount(<PerfumeResearchQueue mode="queued" />);
    expect(await screen.findByText("No values waiting for your review.")).toBeTruthy();
  });
});

describe("research queue — Rejected (history, one card per company)", () => {
  beforeEach(() => {
    const base = vi.mocked(clientApi.apiRequest).getMockImplementation()!;
    vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
      if (path.startsWith("/api/v1/perfume/research/candidates/cards")) {
        expect(path).toContain("decision=rejected");
        return { cards_total: 1, values_total: 1, same_as_on_file_hidden: 0, cards: [{ company_id: "o1", company: "Old Aromas", score: 30, missing: [], values: 1,
          lines: [line({ group: "phone", found: "305 555 0199", candidate_ids: ["c9"], reasons: ["country mismatch"] })] }] };
      }
      return base(path, opts);
    });
  });
  it("renders the rejected company once, read-only, and re-opens a value", async () => {
    mount(<PerfumeResearchQueue mode="rejected" />);
    const panel = await screen.findByTestId("perfume-research-rejected");
    await waitFor(() => expect(within(panel).getAllByText("Old Aromas")).toHaveLength(1));
    expect(screen.queryByTestId("perfume-research-accept-all-o1")).toBeNull();
    expect(screen.getByTestId("perfume-research-line-reopen-c9").getAttribute("title")).toBe("country mismatch");
    fireEvent.click(screen.getByTestId("perfume-research-line-reopen-c9"));
    await waitFor(() => expect(posts[0]).toEqual(["/api/v1/perfume/research/candidates/c9/decide", { decision: "queued", reason: "re-opened by the owner" }]));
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
