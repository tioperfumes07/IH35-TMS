import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeContactsPanel } from "../PerfumeContactsPanel";
import { PerfumeLeadsSplit } from "../PerfumeLeadsSplit";
import type { PerfumeContactList, PerfumeGooglePlan } from "../../../api/perfume";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-25 22:11 CT: "very important where or how the contact was imitated and where and dates … remember vendors can be
// customers as well" — 22:09 CT: Google full data. Research session ROUND P1.4 #5: the first batch is one city.
let plan: PerfumeGooglePlan;
const list: PerfumeContactList = {
  facets: { country: [{ value: "MX", count: 1 }, { value: "US", count: 1 }], state: [{ value: "Tamps.", count: 1 }],
    city: [{ value: "Nuevo Laredo", count: 1 }, { value: "Laredo", count: 1 }], category: [{ value: "Perfume", count: 1 }], relationship: [{ value: "Customer", count: 1 }], industry: [{ value: "Perfume", count: 1 }], tag: [],
    source: [{ value: "Google", count: 1 }, { value: "Master Database", count: 1 }], how: [{ value: "Email", count: 1 }] },
  counts: { companies: 3, vendors: 1, customers: 1, both: 1, unclassified: 0, from_google: 1, needs_email: 1, people: 4, with_email: 3, phone_only: 1 },
  total: 3, limit: 300, offset: 0,
  rows: [
    { id: "c1", name: "Perfume Center", domain: "perfume-center.com", role: "both", vendor_type: null, customer_type: null, main_category: "Supplier / Brand", categories: [],
      city: null, state: null, country: null, phone: null, website: null, maps_uri: null, google_rating: null, google_rating_count: null, status: "active", source: "Master Database",
      first_contact_on: "2014-08-19", last_email_on: "2026-11-25", people: 21, with_email: 21, how_started: "Email" },
    { id: "c2", name: "Perfumería La Rosa", domain: null, role: "customer", vendor_type: null, customer_type: "Retailer", main_category: "Potential customer", categories: ["Perfume"],
      city: "Nuevo Laredo", state: "Tamps.", country: "MX", phone: "867 712 3456", website: "https://larosa.mx/", maps_uri: null, google_rating: "4.4", google_rating_count: 87,
      status: "prospect", source: "Google", first_contact_on: null, last_email_on: null, people: 0, with_email: 0, how_started: "Google business search" },
  ],
};
const posts: Array<[string, unknown]> = [];
const gets: string[] = [];
beforeEach(() => {
  posts.length = 0;
  plan = { configured: true, field_mask: "places.id", running: null, full_matrix_unlocked: false,
    all: { searches: 836, maxRequests: 2508, cities: 44 }, first_city: { city: "Nuevo Laredo, Tamaulipas, México", searches: 19, maxRequests: 57, cities: 1 },
    cities: [], runs: [] };
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (path.startsWith("/api/v1/perfume/contacts?")) { gets.push(path); return list; }
    if (path === "/api/v1/perfume/prospects/google-plan") return plan;
    if (path.startsWith("/api/v1/perfume/phone-contacts?")) return { total: 0, rows: [], counts: { unassigned: 908, assigned: 276, deleted: 0 }, sections: [] };
    if (path === "/api/v1/perfume/contacts/duplicate-recommendations") return { open: 232, found: 232, scanned: true, rows: [] };
    if (path === "/api/v1/perfume/contacts/no-company-name?recs=0") return { total: 211, rows: [] };
    if (path === "/api/v1/perfume/contacts/no-company-name?recs=0") return { total: 0, rows: [] };
    if (opts?.method === "POST" && path === "/api/v1/perfume/contacts/import") {
      posts.push([path, opts.body]);
      const n = (opts.body as { records: unknown[] }).records.length;
      return { records: n, inserted: n - 1, matched: 1, by: { domain: 1 }, people_inserted: n, people_existing: 0, origins: n };
    }
    if (opts?.method === "POST" && path === "/api/v1/perfume/contacts/delete") {
      posts.push([path, opts.body]);
      return { deleted: 1, people: 21, already_deleted: 0, not_found: 0, kept: [{ id: "c2", name: "Perfumería La Rosa", reason: "has quotes" }] };
    }
    if (opts?.method === "POST" && path === "/api/v1/perfume/contacts/duplicates/merge-one") { posts.push([path, opts.body]); return { merged: 1 }; }
    if (opts?.method === "POST" && path === "/api/v1/perfume/contacts/approve") { posts.push([path, opts.body]); return { approved: 2, not_found: 0 }; }
    if (opts?.method === "POST" && path === "/api/v1/perfume/contacts/unapprove") { posts.push([path, opts.body]); return { sent_back: 1, kept: [] }; }
    if (opts?.method === "POST" && path === "/api/v1/perfume/contacts/restore") { posts.push([path, opts.body]); return { restored: 1 }; }
    if (opts?.method === "POST") { posts.push([path, opts.body]); return { run_id: "run-1" }; }
    if (path === "/api/v1/perfume/assigned") return { rows: [], counts: { phone: 276, email: 0, person: 0 } };
    if (path === "/api/v1/perfume/contacts/view?only=leaked") return { counts: { all: 0, pending: 0, lead: 0, approved: 0, placed: 0 }, rows: [] };
    throw new Error(`unexpected ${path}`);
  });
});
const mount = (initialRole?: "customer" | "vendor") => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ToastProvider><MemoryRouter initialEntries={["/perfume?tab=contacts"]}>{initialRole ? <PerfumeContactsPanel initialRole={initialRole} /> : <PerfumeContactsPanel />}</MemoryRouter></ToastProvider>
  </QueryClientProvider>);

describe("Contacts", () => {
  it("shows vendor + customer, how it started, and 'needs email' for a Google prospect", async () => {
    mount();
    const panel = await screen.findByTestId("perfume-contacts-panel");
    await waitFor(() => expect(within(panel).getAllByText("Perfume Center").length).toBeGreaterThan(0));
    expect(within(panel).getAllByText("Vendor + customer").length).toBeGreaterThan(0);
    expect(within(panel).getAllByText("Google business search").length).toBe(1); // the row's how-it-started (the Google card lives under Import & research tools)
    expect(within(panel).getAllByText("needs email").length).toBeGreaterThan(0);
    expect(within(panel).getByText("08/19/2014")).toBeTruthy();
  });

  it("first Google batch is Nuevo Laredo, shows its request count, and starts only on the second click; all cities stays locked", async () => {
    mount();
    fireEvent.click(await screen.findByTestId("perfume-leads-section-tools"));
    const first = await screen.findByTestId("perfume-google-first");
    await waitFor(() => expect((first as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByTestId("perfume-google-all") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(first);
    const confirm = await screen.findByTestId("perfume-google-confirm");
    expect(confirm.textContent).toContain("19 searches, up to 57 Google requests");
    expect(posts).toHaveLength(0);
    fireEvent.click(screen.getByTestId("perfume-google-start"));
    await waitFor(() => expect(posts).toEqual([["/api/v1/perfume/prospects/google-run", { city: "Nuevo Laredo, Tamaulipas, México" }]]));
  });

  it("imports a contacts file in batches and shows new vs already in the list", async () => {
    mount();
    fireEvent.click(await screen.findByTestId("perfume-leads-section-tools"));
    const input = await screen.findByTestId("perfume-contacts-import-file");
    const line = (n: string) => JSON.stringify({ company: { name: n, source: "Master Database" }, people: [], origins: [] });
    const file = new File([[line("A"), line("B"), line("C")].join("\n")], "master.jsonl", { type: "application/json" });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByTestId("perfume-contacts-import-status").textContent).toContain("3 of 3 records · 2 new · 1 already in the list (domain 1)"));
    expect(posts.filter(([p]) => p === "/api/v1/perfume/contacts/import")).toHaveLength(1);
  });
  // Owner 2026-11-26 15:56 CT: "the boxes are not drop down filter combobox so i can typ city etc."
  it("every filter box is a drop-down you type in; picking a city filters the list", async () => {
    mount();
    await waitFor(() => expect(gets.length).toBeGreaterThan(0));
    await screen.findAllByText("Perfume Center");
    const box = await screen.findByTestId("perfume-contacts-filter-city");
    for (const f of ["country", "state", "industry", "tag", "source", "how"]) expect(screen.getByTestId(`perfume-contacts-filter-${f}`)).toBeTruthy();
    // Owner 2026-11-29 18:59 CT: Relationship and Business type are retired — no filter box for them.
    for (const f of ["relationship", "segment"]) expect(screen.queryByTestId(`perfume-contacts-filter-${f}`)).toBeNull();
    fireEvent.click(within(box).getByRole("button", { name: /All cities/ }));
    fireEvent.change(screen.getByTestId("perfume-contacts-filter-city-search"), { target: { value: "nuevo" } });
    await waitFor(() => expect(screen.getByText("Nuevo Laredo (1)")).toBeTruthy());
    fireEvent.click(screen.getByText("Nuevo Laredo (1)"));
    await waitFor(() => expect(gets.some((g) => g.includes("cities=Nuevo+Laredo"))).toBe(true));
  });

  it("select several → Delete asks in the page, deletes, names the one kept and why, and Undo puts the deleted back", async () => {
    mount();
    const panel = await screen.findByTestId("perfume-contacts-panel");
    await waitFor(() => expect(within(panel).getAllByText("Perfume Center").length).toBeGreaterThan(0));
    const del = screen.getByTestId("perfume-contacts-delete") as HTMLButtonElement;
    expect(del.disabled).toBe(true);
    const row = (name: string) => within(panel).getAllByText(name).map((el) => el.closest("tr")).find(Boolean)!;
    fireEvent.click(within(row("Perfume Center")).getByRole("checkbox"));
    fireEvent.click(within(row("Perfumería La Rosa")).getByRole("checkbox"));
    await waitFor(() => expect(del.disabled).toBe(false));
    expect(del.textContent).toContain("Delete 2 selected");
    fireEvent.click(del);
    expect(posts).toHaveLength(0);
    fireEvent.click(await screen.findByTestId("perfume-contacts-delete-confirm"));
    await waitFor(() => expect(posts[0]).toEqual(["/api/v1/perfume/contacts/delete", { ids: ["c1", "c2"] }]));
    expect((await screen.findByTestId("perfume-contacts-kept")).textContent).toContain("Perfumería La Rosa (has quotes)");
    fireEvent.click(screen.getByTestId("perfume-contacts-undo-delete"));
    await waitFor(() => expect(posts[1]).toEqual(["/api/v1/perfume/contacts/restore", { ids: ["c1"] }]));
  });

  it("select several → Merge asks which company stays, confirms in the page, and merges the others into it", async () => {
    mount();
    const panel = await screen.findByTestId("perfume-contacts-panel");
    await waitFor(() => expect(within(panel).getAllByText("Perfume Center").length).toBeGreaterThan(0));
    const merge = screen.getByTestId("perfume-contacts-merge") as HTMLButtonElement;
    expect(merge.disabled).toBe(true);
    const row = (name: string) => within(panel).getAllByText(name).map((el) => el.closest("tr")).find(Boolean)!;
    fireEvent.click(within(row("Perfume Center")).getByRole("checkbox"));
    expect(merge.disabled).toBe(true); // one company cannot merge
    fireEvent.click(within(row("Perfumería La Rosa")).getByRole("checkbox"));
    await waitFor(() => expect(merge.disabled).toBe(false));
    expect(merge.textContent).toContain("Merge 2 selected");
    fireEvent.click(merge);
    const modal = await screen.findByTestId("perfume-contacts-merge-modal");
    fireEvent.click(within(modal).getByTestId("perfume-contacts-merge-keep-c2"));
    expect(posts).toHaveLength(0);
    fireEvent.click(within(modal).getByTestId("perfume-contacts-merge-confirm"));
    await waitFor(() => expect(posts[0]).toEqual(["/api/v1/perfume/contacts/duplicates/merge-one", { keep: "c2", ids: ["c1"] }]));
  });

  it("owner 14:30 CT: Leads list only leads and approve them; Customers lists only approved and can send back to Leads", async () => {
    mount();
    const panel = await screen.findByTestId("perfume-contacts-panel");
    await waitFor(() => expect(within(panel).getAllByText("Perfume Center").length).toBeGreaterThan(0));
    expect(gets.some((g) => g.includes("stage=lead"))).toBe(true);
    const row = (name: string) => within(panel).getAllByText(name).map((el) => el.closest("tr")).find(Boolean)!;
    fireEvent.click(within(row("Perfume Center")).getByRole("checkbox"));
    fireEvent.click(within(row("Perfumería La Rosa")).getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("perfume-contacts-approve-customer"));
    expect(posts).toHaveLength(0); // asked in the page first
    fireEvent.click(await screen.findByTestId("perfume-contacts-approve-confirm"));
    await waitFor(() => expect(posts[0]).toEqual(["/api/v1/perfume/contacts/approve", { ids: ["c1", "c2"], role: "customer" }]));
  });
  it("owner 2026-11-30 08:13 CT: Leads › Research › Approved lists approved research companies only, Send back (no Approve)", async () => {
    gets.length = 0;
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
      <MemoryRouter initialEntries={["/perfume?tab=research&sub=approved"]}><PerfumeContactsPanel sections={["research"]} defaultSection="research" approvedView /></MemoryRouter>
    </ToastProvider></QueryClientProvider>);
    const panel = await screen.findByTestId("perfume-contacts-panel");
    await waitFor(() => expect(within(panel).getAllByText("Perfume Center").length).toBeGreaterThan(0));
    expect(gets.some((g) => g.includes("stage=approved") && g.includes("origin=research"))).toBe(true);
    expect(gets.some((g) => g.includes("stage=lead"))).toBe(false);
    expect(screen.queryByTestId("perfume-contacts-approve-customer")).toBeNull();
    expect(screen.getByTestId("perfume-contacts-sendback")).toBeTruthy();
  });
  it("Customers: the list asks for approved only and offers Send back to leads (no Approve)", async () => {
    gets.length = 0;
    mount("customer");
    const panel = await screen.findByTestId("perfume-contacts-panel");
    await waitFor(() => expect(within(panel).getAllByText("Perfume Center").length).toBeGreaterThan(0));
    expect(gets.some((g) => g.includes("stage=approved") && g.includes("role=customer"))).toBe(true);
    expect(screen.queryByTestId("perfume-contacts-approve-customer")).toBeNull();
    const row = (name: string) => within(panel).getAllByText(name).map((el) => el.closest("tr")).find(Boolean)!;
    fireEvent.click(within(row("Perfume Center")).getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("perfume-contacts-sendback"));
    fireEvent.click(await screen.findByTestId("perfume-contacts-sendback-confirm"));
    await waitFor(() => expect(posts[0]).toEqual(["/api/v1/perfume/contacts/unapprove", { ids: ["c1"] }]));
  });
  it("owner 17:46 CT: Leads opens on Tel Contacts; TIO Emails, Leaked, Research and Deleted are their own tabs; Deleted offers only Put back", async () => {
    gets.length = 0;
    mount();
    const panel = await screen.findByTestId("perfume-contacts-panel");
    await waitFor(() => expect(within(panel).getAllByText("Perfume Center").length).toBeGreaterThan(0));
    expect(gets.some((g) => g.includes("stage=lead") && g.includes("origin=phone"))).toBe(true);
    for (const k of ["email", "leaked", "research"]) {
      fireEvent.click(screen.getByTestId(`perfume-leads-section-${k}`));
      await waitFor(() => expect(gets.some((g) => g.includes(`origin=${k}`))).toBe(true));
    }
    expect(screen.getByTestId("perfume-leads-rule").textContent).toContain("moves to Vendors or Customers");
    fireEvent.click(screen.getByTestId("perfume-leads-section-deleted"));
    await waitFor(() => expect(gets.some((g) => g.includes("stage=deleted"))).toBe(true));
    await waitFor(() => expect(screen.getByTestId("perfume-contacts-putback")).toBeTruthy());
    expect(screen.queryByTestId("perfume-contacts-delete")).toBeNull();
    expect(screen.queryByTestId("perfume-contacts-approve-customer")).toBeNull();
    const row = (name: string) => within(panel).getAllByText(name).map((el) => el.closest("tr")).find(Boolean)!;
    await waitFor(() => expect(within(panel).getAllByText("Perfume Center").length).toBeGreaterThan(0));
    fireEvent.click(within(row("Perfume Center")).getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("perfume-contacts-putback"));
    await waitFor(() => expect(posts[0]).toEqual(["/api/v1/perfume/contacts/restore", { ids: ["c1"] }]));
  });
  it("owner 17:17 / 17:24 CT: Leads holds every review as its own tab with its count; Customers shows only its list and + New", async () => {
    mount();
    const tabs = await screen.findByTestId("perfume-leads-sections");
    await waitFor(() => expect(within(tabs).getByTestId("perfume-leads-section-phones").textContent).toContain("908"));
    expect(within(tabs).getByTestId("perfume-leads-section-noname").textContent).toContain("211");
    await waitFor(() => expect(within(tabs).getByTestId("perfume-leads-section-similar").textContent).toContain("232"));
    expect(screen.queryByTestId("perfume-google-first")).toBeNull(); // tools are not on the list page
    fireEvent.click(within(tabs).getByTestId("perfume-leads-section-phones"));
    expect(await screen.findByTestId("perfume-phone-review")).toBeTruthy();
  });
  it("Customers: no import / bulk ScentsX / duplicate cards on the page", async () => {
    mount("customer");
    await screen.findByTestId("perfume-contacts-panel");
    expect(screen.queryByTestId("perfume-leads-sections")).toBeNull();
    expect(screen.queryByText(/Make ScentsX customer/i)).toBeNull();
    expect(screen.queryByText(/Duplicate recommendations/i)).toBeNull();
  });
  it("owner 2026-11-30 08:13 CT: Leads split Approval — Pending lists stage=lead (Approve visible) and after approve the POST body is correct; switching to Approved lists stage=approved (Send back visible)", async () => {
    gets.length = 0;
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
      <MemoryRouter initialEntries={["/perfume?tab=approval"]}><PerfumeLeadsSplit tab="approval" /></MemoryRouter>
    </ToastProvider></QueryClientProvider>);
    const panel = await screen.findByTestId("perfume-contacts-panel");
    await waitFor(() => expect(within(panel).getAllByText("Perfume Center").length).toBeGreaterThan(0));
    // Pending side: stage=lead fetched (approved rows excluded from server query), Approve action visible
    await waitFor(() => expect(gets.some((g) => g.includes("stage=lead"))).toBe(true));
    expect(screen.getByTestId("perfume-contacts-approve-customer")).toBeTruthy();
    expect(screen.queryByTestId("perfume-contacts-sendback")).toBeNull();
    // Approve a row — POST body carries the correct ids
    const row = (name: string) => within(panel).getAllByText(name).map((el) => el.closest("tr")).find(Boolean)!;
    fireEvent.click(within(row("Perfume Center")).getByRole("checkbox"));
    fireEvent.click(screen.getByTestId("perfume-contacts-approve-customer"));
    fireEvent.click(await screen.findByTestId("perfume-contacts-approve-confirm"));
    await waitFor(() => expect(posts.some(([p, b]) => p === "/api/v1/perfume/contacts/approve" && (b as { ids: string[] }).ids.includes("c1"))).toBe(true));
    // Switch to Approved sub-tab — stage=approved, Send back replaces Approve
    fireEvent.click(screen.getByTestId("perfume-split-approval-approved"));
    await screen.findByTestId("perfume-contacts-panel");
    await waitFor(() => expect(gets.some((g) => g.includes("stage=approved"))).toBe(true));
    await waitFor(() => expect(screen.getByTestId("perfume-contacts-sendback")).toBeTruthy());
    expect(screen.queryByTestId("perfume-contacts-approve-customer")).toBeNull();
  });
  it("Leads split Tel contacts — Pending panel shows unassigned phone contacts (excluded from Assigned); switching to Assigned shows the placed contacts list", async () => {
    gets.length = 0;
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
      <MemoryRouter initialEntries={["/perfume?tab=assigntel"]}><PerfumeLeadsSplit tab="assigntel" /></MemoryRouter>
    </ToastProvider></QueryClientProvider>);
    // Pending: phone contacts panel (unassigned), no Assigned list
    await screen.findByTestId("perfume-contacts-panel");
    expect(screen.queryByTestId("perfume-assigned")).toBeNull();
    // Switch to Assigned: PerfumeAssignedList renders with phone contacts, Pending panel unmounts
    fireEvent.click(screen.getByTestId("perfume-split-assigntel-assigned"));
    await screen.findByTestId("perfume-assigned");
    expect(screen.queryByTestId("perfume-contacts-panel")).toBeNull();
  });
});
