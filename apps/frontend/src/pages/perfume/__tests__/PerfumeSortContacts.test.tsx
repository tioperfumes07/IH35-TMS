// L.152 (owner 12-12-2026 14:11 CT): Sort contacts — ✓ accepts the suggestion, many rows save in one click, Not relevant sets aside.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeSortContacts } from "../PerfumeSortContacts";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));
const A = "00000000-0000-4000-8000-00000000000a", B = "00000000-0000-4000-8000-00000000000b", C = "00000000-0000-4000-8000-00000000000c";
const calls: Array<[string, string | undefined, unknown]> = [];
beforeEach(() => {
  calls.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    calls.push([path, opts?.method, opts?.body]);
    if (path === "/api/v1/perfume/contacts/sort-queue") return { counts: { to_sort: 3, not_relevant: 1, individual: 1, company: 1 }, rows: [
      { kind: "person", id: A, name: "Gerardo Rangel", email: "mary.lore@live.com.mx", phones: [], company_id: "g", company: "Gerardo Rangel", role: "customer", sources: ["Phone"],
        suggestion: { kind: "individual", reason: "personal email, no company found", role: "customer" },
        matches: [{ kind: "phone_card", id: "00000000-0000-4000-8000-0000000000dd", name: "Gerardo R", detail: "+52 55 3276 3855", score: 0.8, why: "same first name + surname initial" }] },
      { kind: "phone_card", id: B, name: "Juan Chofer", email: null, phones: ["+52 81 1111 2222"], company_id: null, company: null, role: null, sources: ["Phone"],
        suggestion: { kind: "not_relevant", reason: "\"Chofer\" in the name — not perfume" } },
      { kind: "phone_card", id: C, name: "Sanjeev", email: null, phones: ["+1 (956) 555-0000"], company_id: null, company: null, role: null, sources: ["Phone"],
        suggestion: { kind: "company", reason: "Broadway contact (your rule)", company_id: "c-bw", company_name: "Broadway Perfumes", role: "both" } },
    ] };
    if (path === "/api/v1/perfume/contacts/sort/apply") return { ok: true };
    if (path === "/api/v1/perfume/research/summary") return { by_decision: { applied: 5, queued: 703, rejected: 2329 }, companies: { found: 1, not_public: 2, not_finished: 3 } };
    return { rows: [], people: [], phone: [], sections: [] };
  });
});
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><ToastProvider><PerfumeSortContacts /></ToastProvider></MemoryRouter></QueryClientProvider>);
const applied = () => calls.filter(([p]) => p === "/api/v1/perfume/contacts/sort/apply").map(([, , b]) => b);

describe("Sort contacts — the mockup: click a contact, decide on the right", () => {
  it("the first contact opens with its suggestion; Approve saves it as suggested and opens the next", async () => {
    mount();
    expect(await screen.findByTestId("perfume-sort-current")).toHaveTextContent("Gerardo Rangel");
    fireEvent.click(screen.getByTestId("perfume-sort-save"));
    await waitFor(() => expect(applied()[0]).toEqual({ action: "approve", items: [{ kind: "person", id: A }], role: "customer", individual: true }));
    await waitFor(() => expect(screen.getByTestId("perfume-sort-current")).toHaveTextContent("Juan Chofer"));
  });
  it("clicking a contact opens it; a company suggestion pre-fills company and role", async () => {
    mount();
    fireEvent.click(await screen.findByTestId(`perfume-sort-open-${C}`));
    expect(screen.getByTestId("perfume-sort-current")).toHaveTextContent("Sanjeev");
    expect(screen.getByTestId("perfume-sort-target-picked")).toHaveTextContent("Broadway Perfumes");
    fireEvent.click(screen.getByTestId("perfume-sort-save"));
    await waitFor(() => expect(applied()[0]).toEqual({ action: "approve", items: [{ kind: "phone_card", id: C }], role: "both", company_id: "c-bw", title_id: null }));
  });
  it("manual: a person, as vendor", async () => {
    mount();
    await screen.findByTestId("perfume-sort-current");
    fireEvent.click(screen.getByTestId("perfume-sort-who-person"));
    fireEvent.click(screen.getByTestId("perfume-sort-role-vendor"));
    fireEvent.click(screen.getByTestId("perfume-sort-save"));
    await waitFor(() => expect(applied()[0]).toEqual({ action: "approve", items: [{ kind: "person", id: A }], role: "vendor", individual: true }));
  });
  it("L.179: Trader — a person approved as a customer whose type is Trader", async () => {
    mount();
    await screen.findByTestId("perfume-sort-current");
    fireEvent.click(screen.getByTestId("perfume-sort-who-person"));
    fireEvent.click(screen.getByTestId("perfume-sort-role-trader"));
    expect(screen.getByTestId("perfume-sort-save")).toHaveTextContent(/as trader/i);
    fireEvent.click(screen.getByTestId("perfume-sort-save"));
    await waitFor(() => expect(applied()[0]).toEqual({ action: "approve", items: [{ kind: "person", id: A }], role: "customer", customer_type: "Trader", individual: true }));
  });
  it("tick all + Accept each one's suggestion sends one call per suggestion group", async () => {
    mount();
    await screen.findByTestId(`perfume-sort-row-${C}`);
    fireEvent.click(screen.getByTestId("perfume-sort-select-page"));
    fireEvent.click(await screen.findByTestId("perfume-sort-accept"));
    await waitFor(() => expect(applied()).toHaveLength(3));
    expect(applied()).toEqual(expect.arrayContaining([expect.objectContaining({ action: "not_relevant", items: [{ kind: "phone_card", id: B }] })]));
  });
  it("Not relevant sets the open contact aside and it leaves the list", async () => {
    mount();
    fireEvent.click(await screen.findByTestId(`perfume-sort-open-${B}`));
    fireEvent.click(screen.getByTestId("perfume-sort-notrelevant"));
    await waitFor(() => expect(applied()[0]).toMatchObject({ action: "not_relevant", items: [{ kind: "phone_card", id: B }] }));
    await waitFor(() => expect(screen.queryByTestId(`perfume-sort-row-${B}`)).toBeNull());
  });
});

describe("Sort contacts — search, several filters, sort (owner 14:30 + 14:32 CT)", () => {
  it("typing a name leaves only that contact", async () => {
    mount();
    await screen.findByTestId(`perfume-sort-row-${C}`);
    fireEvent.change(screen.getByTestId("perfume-sort-search"), { target: { value: "sanj" } });
    await waitFor(() => expect(screen.queryByTestId(`perfume-sort-row-${A}`)).toBeNull());
    expect(screen.getByTestId(`perfume-sort-row-${C}`)).toBeTruthy();
    expect(screen.queryByTestId(`perfume-sort-row-${B}`)).toBeNull();
  });
  it("two suggestion chips at once show both kinds", async () => {
    mount();
    await screen.findByTestId(`perfume-sort-row-${C}`);
    fireEvent.click(screen.getByTestId("perfume-sort-dd-sug-btn"));
    fireEvent.click(screen.getByTestId("perfume-sort-filter-individual"));
    fireEvent.click(screen.getByTestId("perfume-sort-filter-not_relevant"));
    await waitFor(() => expect(screen.queryByTestId(`perfume-sort-row-${C}`)).toBeNull());
    expect(screen.getByTestId(`perfume-sort-row-${A}`)).toBeTruthy();
    expect(screen.getByTestId(`perfume-sort-row-${B}`)).toBeTruthy();
  });
  it("each row shows where it came from in the owner's words", async () => {
    mount();
    expect(await screen.findByTestId(`perfume-sort-row-${A}`)).toHaveTextContent("Cel contacts");
  });
});

describe("Sort contacts — layout grid (R106.1)", () => {
  it("two-column container uses grid not flex-wrap (no sideways scroll at ≥1024px)", async () => {
    mount();
    await screen.findByTestId("perfume-sort-layout");
    const layout = screen.getByTestId("perfume-sort-layout");
    expect(layout.className).toContain("grid");
    expect(layout.className).toContain("lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]");
    expect(layout.className).not.toContain("flex-wrap");
    const panel = screen.getByTestId("perfume-sort-panel");
    expect(panel.className).toContain("lg:sticky");
    expect(panel.className).not.toContain("flex-[2_1_440px]");
  });
});

describe("Sort contacts — company and its contact person in separate boxes (owner 14:59 CT)", () => {
  it("a company plus a NEW contact person name sends person_name with the company", async () => {
    mount();
    fireEvent.click(await screen.findByTestId(`perfume-sort-open-${C}`));
    fireEvent.change(screen.getByTestId("perfume-sort-person-select"), { target: { value: "__new" } });
    fireEvent.change(screen.getByTestId("perfume-sort-person-new"), { target: { value: "Contabilidad" } });
    fireEvent.click(screen.getByTestId("perfume-sort-save"));
    await waitFor(() => expect(applied()[0]).toEqual({ action: "approve", items: [{ kind: "phone_card", id: C }], role: "both", company_id: "c-bw", title_id: null, person_name: "Contabilidad" }));
  });
  it("filters are drop-downs: closed until clicked", async () => {
    mount();
    await screen.findByTestId(`perfume-sort-row-${C}`);
    expect(screen.queryByTestId("perfume-sort-filter-phone")).toBeNull();
    fireEvent.click(screen.getByTestId("perfume-sort-dd-came-btn"));
    expect(screen.getByTestId("perfume-sort-filter-phone")).toBeTruthy();
  });
});

describe("Sort contacts — same person in the phone book (owner 15:12 CT)", () => {
  it("shows the phone contact that is probably the same person and links it to the open person", async () => {
    mount();
    expect(await screen.findByTestId("perfume-sort-matches")).toHaveTextContent("Gerardo R");
    fireEvent.click(screen.getByTestId("perfume-sort-link-00000000-0000-4000-8000-0000000000dd"));
    await waitFor(() => expect(applied()[0]).toEqual({ action: "approve", items: [{ kind: "phone_card", id: "00000000-0000-4000-8000-0000000000dd" }], role: "customer", person_id: A }));
  });
});

describe("Sort contacts — research review entry (ROUND 144.1)", () => {
  it("shows Needs your eye and Values rejected with their live counts, each a link to its list", async () => {
    mount();
    const strip = await screen.findByTestId("perfume-research-strip");
    await waitFor(() => expect(strip.textContent).toContain("703"));
    expect(strip.textContent).toContain("2,329");
    const hrefs = Array.from(strip.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/perfume?tab=contacts&sub=needseye");
    expect(hrefs).toContain("/perfume?tab=contacts&sub=rejectedfinds");
  });
});

// ROUND 167.1 D3 (owner 12-14 16:38 CT): "in sort contacts i am missing the gear so i can adjust quantities shown per page."
describe("Sort contacts — the same table toolbar as All contacts", () => {
  it("has the table-settings gear with rows per page 25 / 50 / 100 / 250 / 500, print, Export CSV and Export Excel; the size is remembered", async () => {
    window.localStorage.clear();
    mount();
    await screen.findByTestId(`perfume-sort-row-${C}`);
    expect(screen.getByTestId("parity-table-print")).toBeTruthy();
    expect(screen.getByTestId("parity-table-export")).toBeTruthy();
    expect(screen.getByTestId("parity-table-export-xlsx")).toBeTruthy();
    fireEvent.click(screen.getByTestId("perfume-sort-gear"));
    const size = await screen.findByLabelText("Rows per page") as HTMLSelectElement;
    expect([...size.options].map((o) => o.value)).toEqual(["25", "50", "100", "250", "500"]);
    fireEvent.change(size, { target: { value: "250" } });
    await waitFor(() => expect(window.localStorage.getItem("perfume-sort-contacts-v2:page-size")).toBe("250"));
  });
});

