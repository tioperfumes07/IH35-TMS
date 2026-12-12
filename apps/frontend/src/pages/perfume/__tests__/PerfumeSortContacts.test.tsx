// L.152 (owner 12-12-2026 14:11 CT): Sort contacts — ✓ accepts the suggestion, many rows save in one click, Not relevant sets aside.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
        suggestion: { kind: "individual", reason: "personal email, no company found", role: "customer" } },
      { kind: "phone_card", id: B, name: "Juan Chofer", email: null, phones: ["+52 81 1111 2222"], company_id: null, company: null, role: null, sources: ["Phone"],
        suggestion: { kind: "not_relevant", reason: "\"Chofer\" in the name — not perfume" } },
      { kind: "phone_card", id: C, name: "Sanjeev", email: null, phones: ["+1 (956) 555-0000"], company_id: null, company: null, role: null, sources: ["Phone"],
        suggestion: { kind: "company", reason: "Broadway contact (your rule)", company_id: "c-bw", company_name: "Broadway Perfumes", role: "both" } },
    ] };
    if (path === "/api/v1/perfume/contacts/sort/apply") return { ok: true };
    return { rows: [], people: [], phone: [], sections: [] };
  });
});
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><PerfumeSortContacts /></ToastProvider></QueryClientProvider>);
const applied = () => calls.filter(([p]) => p === "/api/v1/perfume/contacts/sort/apply").map(([, , b]) => b);

describe("Sort contacts", () => {
  it("✓ on a row accepts its suggestion (company → that company with its role)", async () => {
    mount();
    fireEvent.click(await screen.findByTestId(`perfume-sort-ok-${C}`));
    await waitFor(() => expect(applied()[0]).toEqual({ action: "approve", items: [{ kind: "phone_card", id: C }], role: "both", company_id: "c-bw" }));
  });
  it("select all + Accept suggestions sends one call per suggestion group", async () => {
    mount();
    fireEvent.click(await screen.findByTestId("perfume-sort-select-page"));
    fireEvent.click(screen.getByTestId("perfume-sort-accept"));
    await waitFor(() => expect(applied()).toHaveLength(3));
    expect(applied()).toEqual(expect.arrayContaining([
      { action: "approve", items: [{ kind: "person", id: A }], role: "customer", individual: true },
      expect.objectContaining({ action: "not_relevant", items: [{ kind: "phone_card", id: B }] }),
    ]));
  });
  it("manual: Individual + Vendor + Save", async () => {
    mount();
    fireEvent.click((await screen.findByTestId(`perfume-sort-row-${A}`)).querySelector("input")!);
    fireEvent.click(screen.getByTestId("perfume-sort-target-individual"));
    fireEvent.click(screen.getByTestId("perfume-sort-role-vendor"));
    fireEvent.click(screen.getByTestId("perfume-sort-save"));
    await waitFor(() => expect(applied()[0]).toEqual({ action: "approve", items: [{ kind: "person", id: A }], role: "vendor", individual: true }));
  });
  it("✕ sets the row aside and it leaves the list", async () => {
    mount();
    fireEvent.click(await screen.findByTestId(`perfume-sort-x-${B}`));
    await waitFor(() => expect(applied()[0]).toMatchObject({ action: "not_relevant", items: [{ kind: "phone_card", id: B }] }));
    await waitFor(() => expect(screen.queryByTestId(`perfume-sort-row-${B}`)).toBeNull());
  });
});
