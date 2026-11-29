import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeCreateCompany } from "../PerfumeCreateCompany";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-28 14:58 CT: catalogs as multi-select drop-downs (Relationship, Business type), address boxes sized like an address,
// and SEVERAL contacts in the creator.
const kinds = [
  { kind: "category", values: [{ value: "Supplier / Brand" }, { value: "Potential customer" }] },
  { kind: "segment", values: [{ value: "Perfume wholesale" }, { value: "Beauty supply / cosmetics" }] },
  { kind: "industry", values: [{ value: "Perfume" }] }, { kind: "review_tag", values: [] }, { kind: "vendor_type", values: [{ value: "Distributor" }] },
];
const posts: Array<[string, unknown]> = [];
beforeEach(() => {
  posts.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (path.startsWith("/api/v1/perfume/catalogs")) return { kinds };
    if (opts?.method === "POST" && path === "/api/v1/perfume/contacts/create") { posts.push([path, opts.body]); return { id: "new1", existed: false }; }
    if (path.startsWith("/api/v1/perfume/contacts?")) return { counts: {}, total: path.includes("q=Rosa") ? 1 : 0, limit: 6, offset: 0,
      rows: path.includes("q=Rosa") ? [{ id: "lead9", name: "Perfumeria Rosa", main_contact: "Ana", main_email: "ana@rosa.mx", main_phone: null, city: "Laredo", country: "MX" }] : [] };
    if (path.startsWith("/api/v1/perfume/contact-picker?")) return { sections: [],
      people: [{ id: "pp1", name: "Luis Lead", title: null, email: "luis@lead.mx", phones: [], company_id: "c-lead", company: "Lead Co", in_leads: true },
               { id: "pp2", name: "Carl Customer", title: null, email: "carl@cust.com", phones: [], company_id: "c-cust", company: "Cust Co", in_leads: false }],
      phone: [{ id: "pc1", name: "Zed Phone", company_text: null, phones: ["+1 956 555 0101"], emails: [], country: "USA", section: "USA", books: null, assigned_company_id: null, assigned_company: null },
              { id: "pc2", name: "Zed Taken", company_text: null, phones: ["+1 956 555 0102"], emails: [], country: "USA", section: "USA", books: null, assigned_company_id: "x", assigned_company: "X Co" }] };
    if (opts?.method === "POST") { posts.push([path, opts.body]); return { approved: 1, not_found: 0, assigned: 1, skipped: 0, email_kept: [], moved: true }; }
    throw new Error(`not in this test: ${path}`);
  });
});

describe("create vendor — the professional creator", () => {
  it("several relationships and business types, address sized like an address, three contacts", async () => {
    const opened: string[] = [];
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><MemoryRouter>
      <PerfumeCreateCompany role="vendor" onCreated={() => {}} onOpen={(id) => opened.push(id)} /></MemoryRouter></ToastProvider></QueryClientProvider>);
    fireEvent.click(screen.getByTestId("perfume-create-vendor"));
    const d = await screen.findByTestId("perfume-create-modal");
    fireEvent.change(within(d).getByTestId("perfume-create-name"), { target: { value: "Darielle" } });

    // Relationship: two values from the drop-down
    const rel = within(d).getByTestId("perfume-create-relationships");
    fireEvent.click(within(rel).getAllByRole("button")[0]!);
    await waitFor(() => expect(within(rel).getByText("Supplier / Brand")).toBeTruthy());
    fireEvent.click(within(rel).getByText("Supplier / Brand"));
    fireEvent.click(within(rel).getByText("Potential customer"));
    const bt = within(d).getByTestId("perfume-create-business-types");
    fireEvent.click(within(bt).getAllByRole("button")[0]!);
    fireEvent.click(await within(bt).findByText("Perfume wholesale"));
    fireEvent.click(within(bt).getByText("Beauty supply / cosmetics"));

    // Address: street full width, State and ZIP narrow, City wide
    const span = (k: string) => within(d).getByTestId(`perfume-create-${k}`).closest("label")!.className;
    expect(span("address")).toContain("col-span-12");
    expect(span("state")).toContain("md:col-span-2");
    expect(span("zip")).toContain("md:col-span-2");
    expect(span("city")).toContain("md:col-span-5");
    fireEvent.change(within(d).getByTestId("perfume-create-city"), { target: { value: "Miami" } });
    fireEvent.change(within(d).getByTestId("perfume-create-state"), { target: { value: "FL" } });
    fireEvent.change(within(d).getByTestId("perfume-create-zip"), { target: { value: "33172" } });

    // Three contacts
    fireEvent.change(within(d).getByTestId("perfume-create-contact-0-name"), { target: { value: "Brian Oberlender" } });
    fireEvent.change(within(d).getByTestId("perfume-create-contact-0-email"), { target: { value: "Bryan200029@yahoo.com" } });
    fireEvent.click(within(d).getByTestId("perfume-create-contact-add"));
    fireEvent.change(within(d).getByTestId("perfume-create-contact-1-name"), { target: { value: "Ana Lopez" } });
    fireEvent.change(within(d).getByTestId("perfume-create-contact-1-phone"), { target: { value: "(305) 555-0101" } });
    fireEvent.click(within(d).getByTestId("perfume-create-contact-add"));
    fireEvent.change(within(d).getByTestId("perfume-create-contact-2-email"), { target: { value: "not-an-email" } });
    expect((within(d).getByTestId("perfume-create-save") as HTMLButtonElement).disabled).toBe(true); // a bad email blocks Save
    fireEvent.change(within(d).getByTestId("perfume-create-contact-2-email"), { target: { value: "orders@darielle.com" } });

    fireEvent.click(within(d).getByTestId("perfume-create-save"));
    await waitFor(() => expect(posts).toHaveLength(1));
    const body = posts[0]![1] as { company: Record<string, unknown>; people: Array<Record<string, unknown>> };
    expect(body.company).toMatchObject({ name: "Darielle", role: "vendor", city: "Miami", state: "FL", zip: "33172",
      relationships: ["Supplier / Brand", "Potential customer"], main_category: "Supplier / Brand",
      business_types: ["Perfume wholesale", "Beauty supply / cosmetics"], segment: "Perfume wholesale", domain: null }); // a yahoo address is never the company domain
    expect(body.people).toEqual([
      { name: "Brian Oberlender", title: null, email: "bryan200029@yahoo.com", phones: [], role: "vendor" },
      { name: "Ana Lopez", title: null, email: null, phones: ["(305) 555-0101"], role: "vendor" },
      { name: null, title: null, email: "orders@darielle.com", phones: [], role: "vendor" },
    ]);
    // Owner 2026-11-29 17:14 CT: a new vendor continues into its vendor setup step; "Open profile" opens it.
    const setup = await screen.findByTestId("perfume-create-setup");
    expect(within(setup).getByTestId("perfume-create-setup-vendor")).toBeTruthy();
    expect(opened).toEqual([]);
    fireEvent.click(within(setup).getByTestId("perfume-create-setup-done"));
    await waitFor(() => expect(opened).toEqual(["new1"]));
  });
  it("owner 17:17 CT: typing a name shows the lead on file to approve instead; picking unassigned contacts assigns / moves them after create", async () => {
    const opened: string[] = [];
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><MemoryRouter>
      <PerfumeCreateCompany role="vendor" onCreated={() => {}} onOpen={(id) => opened.push(id)} /></MemoryRouter></ToastProvider></QueryClientProvider>);
    fireEvent.click(screen.getByTestId("perfume-create-vendor"));
    const d = await screen.findByTestId("perfume-create-modal");
    // Contacts: only people still in Leads and phone contacts not assigned are offered.
    fireEvent.change(within(d).getByTestId("perfume-person-finder-q"), { target: { value: "zed" } });
    await waitFor(() => expect(within(d).getByTestId("perfume-person-finder-phone-pc1")).toBeTruthy());
    expect(within(d).queryByTestId("perfume-person-finder-phone-pc2")).toBeNull();
    expect(within(d).queryByTestId("perfume-person-finder-person-pp2")).toBeNull();
    fireEvent.click(within(d).getByTestId("perfume-person-finder-phone-pc1"));
    fireEvent.click(within(d).getByTestId("perfume-person-finder-person-pp1"));
    expect(within(d).getByTestId("perfume-create-picked").textContent).toContain("Zed Phone");
    fireEvent.change(within(d).getByTestId("perfume-create-name"), { target: { value: "New House" } });
    fireEvent.click(within(d).getByTestId("perfume-create-save"));
    await waitFor(() => expect(posts.map((p) => p[0])).toEqual(["/api/v1/perfume/contacts/create", "/api/v1/perfume/phone-contacts/assign", "/api/v1/perfume/people/pp1/move"]));
    expect(posts[1]![1]).toEqual({ ids: ["pc1"], company_id: "new1" });
    expect(posts[2]![1]).toEqual({ company_id: "new1" });
  });
  it("a name that is already a lead offers Approve instead of a second record", async () => {
    const opened: string[] = [];
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><MemoryRouter>
      <PerfumeCreateCompany role="customer" onCreated={() => {}} onOpen={(id) => opened.push(id)} /></MemoryRouter></ToastProvider></QueryClientProvider>);
    fireEvent.click(screen.getByTestId("perfume-create-customer"));
    const d = await screen.findByTestId("perfume-create-modal");
    fireEvent.change(within(d).getByTestId("perfume-create-name"), { target: { value: "Rosa" } });
    fireEvent.click(await within(d).findByTestId("perfume-create-approve-lead9"));
    await waitFor(() => expect(posts).toContainEqual(["/api/v1/perfume/contacts/approve", { ids: ["lead9"], role: "customer" }]));
    await waitFor(() => expect(opened).toEqual(["lead9"]));
  });
});
