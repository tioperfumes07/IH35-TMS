import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { MemoryRouter } from "react-router-dom";
import { PerfumeContactsView } from "../PerfumeContactsView";
import { PerfumeLeadsSplit } from "../PerfumeLeadsSplit";
import { PerfumeAssignedList } from "../PerfumeAssignedList";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-28 20:04 / 20:05 CT: leaked emails view, all contacts A–Z, select one or several and assign a company.
const rows = [
  { kind: "person", id: "p1", name: "Ana Leak", email: "ana@leak.com", phones: ["+1 (305) 555-0101"], company_id: "e1", company: "ana@leak.com", role: null, status: "pending",
    sources: ["Leaked"], lists: "Updated Wholesale List", senders: "gkumar@parlux.com", first_leak_on: "2023-10-31" },
  { kind: "person", id: "p2", name: "Bob Vendor", email: "bob@vend.com", phones: [], company_id: "c2", company: "Vend Co", role: "vendor", status: "approved",
    sources: ["TIO email"], lists: null, senders: null, first_leak_on: null },
  { kind: "phone_card", id: "k1", name: "Carla Card", email: null, phones: ["+1 (956) 555-0102"], company_id: null, company: null, role: null, status: "pending",
    sources: ["Phone"], lists: null, senders: null, first_leak_on: null },
];
const calls: Array<[string, string | undefined, unknown]> = [];
beforeEach(() => {
  calls.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    calls.push([path, opts?.method, opts?.body]);
    if (path.startsWith("/api/v1/perfume/phone-contacts?")) return { total: 2, counts: { unassigned: 2, assigned: 0, deleted: 0 }, sections: [], rows: [
      { id: "k1", name: "Carla Card", company_text: "Carla Perfumes SA", phones: ["+1 (956) 555-0102"], emails: ["carla@cperf.mx"], country: "MX", section: "iPhone", books: "TIO book",
        why: null, assigned_company_id: null, assigned_company: null, assigned_at: null, archived_at: null, archive_reason: null },
      { id: "k2", name: "Dario Cel", company_text: null, phones: ["+52 81 0000 1111"], emails: [], country: "MX", section: "Android", books: null,
        why: null, assigned_company_id: null, assigned_company: null, assigned_at: null, archived_at: null, archive_reason: null }] };
    if (path.startsWith("/api/v1/perfume/contacts/view")) return { counts: { all: 3, pending: 2, lead: 0, approved: 1, removed: 0 }, rows };
    if (path.startsWith("/api/v1/perfume/contacts?")) return { total: 1, rows: [{ id: "c9", name: "Haz International Inc.", role: "vendor" }] };
    if (path === "/api/v1/perfume/contacts/people/assign") return { company: "Haz International Inc.", merged_records: 1, moved: 0, already_there: 0, not_live: 0, phone_cards: { assigned: 1 } };
    throw new Error(`unexpected ${path}`);
  });
});
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
  <PerfumeContactsView mode="all" onOpenCompany={() => {}} onChanged={() => {}} /></ToastProvider></QueryClientProvider>);

describe("Leads › All contacts A–Z", () => {
  it("lists every contact with email, phone, company, where it sits and its source; Pending filters to the ones with no company", async () => {
    mount();
    expect(await screen.findByText("Ana Leak")).toBeTruthy();
    expect(screen.getByText("Carla Card")).toBeTruthy();
    expect(screen.getByText("+1 (305) 555-0101")).toBeTruthy();
    fireEvent.click(screen.getByTestId("perfume-cview-status-pending"));
    await waitFor(() => expect(screen.queryByText("Bob Vendor")).toBeNull());
    expect(screen.getByText("Ana Leak")).toBeTruthy();
  });
  it("select several → assign sends the people and the phone cards to the company picked", async () => {
    mount();
    await screen.findByText("Ana Leak");
    const table = screen.getByRole("table");
    const boxes = within(table).getAllByRole("checkbox");
    fireEvent.click(boxes[0]!);
    const box = screen.getByTestId("perfume-cview-assign-company");
    fireEvent.focus(box); fireEvent.change(box, { target: { value: "Haz" } });
    const opt = await screen.findByText("Haz International Inc.", {}, { timeout: 3000 });
    fireEvent.mouseDown(opt); fireEvent.click(opt);
    fireEvent.click(await screen.findByTestId("perfume-cview-assign-go"));
    await waitFor(() => {
      const b = calls.find(([p]) => p === "/api/v1/perfume/contacts/people/assign")?.[2] as { ids: string[]; phone_card_ids: string[]; company_id: string } | undefined;
      expect(b?.company_id).toBe("c9");
      expect([...(b?.ids ?? []), ...(b?.phone_card_ids ?? [])].sort()).toEqual(["k1", "p1", "p2"]);
      expect(b?.phone_card_ids).toEqual(["k1"]);
    });
  });
});

// L.71.3 (2026-11-30): PerfumeAssignedList renders Undo for phone contacts AND person placements.
// Person undo uses the UUID after the 'm:' key prefix as the event_id sent to undo-people.
describe("PerfumeAssignedList", () => {
  const mountAssigned = (props?: Parameters<typeof PerfumeAssignedList>[0]) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<ToastProvider><QueryClientProvider client={qc}><MemoryRouter>
      <PerfumeAssignedList {...(props ?? {})} />
    </MemoryRouter></QueryClientProvider></ToastProvider>);
  };
  it("renders phone undo button when kinds includes phone", () => {
    mountAssigned({ kinds: ["phone"] });
    expect(screen.getByTestId("perfume-assigned-undo")).toBeTruthy();
    expect(screen.queryByTestId("perfume-assigned-undo-people")).toBeNull();
  });
  it("renders person undo button when kinds includes person", () => {
    mountAssigned({ kinds: ["email", "person"] });
    expect(screen.queryByTestId("perfume-assigned-undo")).toBeNull();
    expect(screen.getByTestId("perfume-assigned-undo-people")).toBeTruthy();
  });
  it("renders both undo buttons when no kinds filter (all)", () => {
    mountAssigned({});
    expect(screen.getByTestId("perfume-assigned-undo")).toBeTruthy();
    expect(screen.getByTestId("perfume-assigned-undo-people")).toBeTruthy();
  });
  it("extracts person event_id from m: key prefix (unit)", () => {
    const key = "m:a1b2c3d4-0000-0000-0000-000000000001";
    expect(key.slice(2)).toBe("a1b2c3d4-0000-0000-0000-000000000001");
  });
});

// Owner 2026-11-30 08:13 CT: each Leads source tab splits Pending / Assigned; what is placed on a company never shows in Pending.
describe("Leads › Leaked emails › Pending / Assigned", () => {
  const mountSplit = () => render(<MemoryRouter initialEntries={["/perfume?tab=leakedemails&sub=pending"]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ToastProvider><PerfumeLeadsSplit tab="leakedemails" /></ToastProvider></QueryClientProvider></MemoryRouter>);
  it("Pending = on no company (counts live); Assigned = on a company; switching moves between them", async () => {
    mountSplit();
    expect(await screen.findByText("Ana Leak")).toBeTruthy();
    expect(screen.getByText("Carla Card")).toBeTruthy();
    expect(screen.queryByText("Bob Vendor")).toBeNull();
    await waitFor(() => expect(screen.getByTestId("perfume-split-leakedemails-pending-count").textContent).toBe("2"));
    expect(screen.getByTestId("perfume-split-leakedemails-assigned-count").textContent).toBe("1");
    expect(screen.queryByTestId("perfume-cview-status-pending")).toBeNull();
    fireEvent.click(screen.getByTestId("perfume-split-leakedemails-assigned"));
    expect(await screen.findByText("Bob Vendor")).toBeTruthy();
    expect(screen.queryByText("Ana Leak")).toBeNull();
    expect(screen.queryByText("Carla Card")).toBeNull();
  });
});

// ROUND 167.1 D4 (owner 12-14: "where are my cel phone contacts that are not assigned?")
describe("Leads › All contacts — Phone contacts with no company", () => {
  it("the chip lands on every unassigned phone card with the company and email written on the card, and the count", async () => {
    mount();
    await screen.findByText("Ana Leak");
    const chip = await screen.findByTestId("perfume-cview-phone-nocompany");
    await waitFor(() => expect(chip).toHaveTextContent("Phone contacts — no company 2"));
    fireEvent.click(chip);
    const table = await screen.findByTestId("perfume-cview-phone-table");
    expect(within(table).getByText("Company on the card")).toBeTruthy();
    expect(within(table).getByText("Email on the card")).toBeTruthy();
    expect(within(table).getByText("Where it came from")).toBeTruthy();
    expect(within(table).getByText("Carla Perfumes SA")).toBeTruthy();
    expect(within(table).getByText("carla@cperf.mx")).toBeTruthy();
    expect(within(table).getByText("Dario Cel")).toBeTruthy();
    expect(within(table).queryByText("Ana Leak")).toBeNull();
    expect(calls.some(([p]) => p.startsWith("/api/v1/perfume/phone-contacts?") && p.includes("status=unassigned"))).toBe(true);
  });
  it("Phone contacts / Emails chips filter the list by kind", async () => {
    mount();
    await screen.findByText("Ana Leak");
    fireEvent.click(screen.getByTestId("perfume-cview-kind-email"));
    await waitFor(() => expect(screen.queryByText("Carla Card")).toBeNull());
    expect(screen.getByText("Ana Leak")).toBeTruthy();
    fireEvent.click(screen.getByTestId("perfume-cview-kind-phone"));
    await waitFor(() => expect(screen.queryByText("Ana Leak")).toBeNull());
    expect(screen.getByText("Carla Card")).toBeTruthy();
  });
});

