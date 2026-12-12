import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeCompanyEdit } from "../PerfumeCompanyEdit";
import { changeOrPick } from "./pickOption";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-28 20:53 CT: "i edited Abdul Shamim to skg duty free, when i tried to put the contact, there is no contact data in the edit company modal".
const calls: Array<[string, string | undefined, unknown]> = [];
beforeEach(() => {
  calls.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    calls.push([path, opts?.method, opts?.body]);
    if (path === "/api/v1/perfume/catalogs") return { kinds: [] };
    if (path === "/api/v1/perfume/payment-methods") return { methods: [
      { id: "pm-ach", code: "ach", display_name: "ACH", sort_order: 1, is_active: true, voided_at: null },
      { id: "pm-old", code: "old", display_name: "Retired method", sort_order: 2, is_active: true, voided_at: "2026-01-01" }] };
    if (path.endsWith("/details")) return { changed: 0 };
    if (path.startsWith("/api/v1/perfume/people/")) return { person: { id: "p1" }, changed: ["phones"], removed: true };
    if (path.endsWith("/people")) return { person: { id: "new" } };
    return {};
  });
});
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
  <PerfumeCompanyEdit id="c1" co={{ name: "SKG Duty Free" }} people={[{ id: "p1", name: "Abdul Shamim", title: null, email: "abdul@skg.com", phones: ["+1 (305) 555-0100"] }]} onSaved={() => {}} />
</ToastProvider></QueryClientProvider>);

describe("Edit company — contacts", () => {
  it("shows the company's people; a changed phone saves on the person, a new row adds a person", async () => {
    mount();
    fireEvent.click(screen.getByTestId("perfume-company-edit"));
    expect((await screen.findByTestId("perfume-coedit-contact-0-name") as HTMLInputElement).value).toBe("Abdul Shamim");
    fireEvent.change(screen.getByTestId("perfume-coedit-contact-0-phones"), { target: { value: "+1 (305) 555-0100, +1 (305) 555-0101" } });
    fireEvent.click(screen.getByTestId("perfume-coedit-contact-add"));
    fireEvent.change(screen.getByTestId("perfume-coedit-contact-1-name"), { target: { value: "Maria" } });
    fireEvent.change(screen.getByTestId("perfume-coedit-contact-1-email"), { target: { value: "Maria@SKG.com" } });
    fireEvent.click(screen.getByTestId("perfume-coedit-save"));
    await waitFor(() => expect(calls.find(([p, m]) => p === "/api/v1/perfume/people/p1" && m === "PATCH")?.[2])
      .toMatchObject({ name: "Abdul Shamim", email: "abdul@skg.com", phones: ["+1 (305) 555-0100", "+1 (305) 555-0101"] }));
    await waitFor(() => expect(calls.find(([p, m]) => p === "/api/v1/perfume/companies/c1/people" && m === "POST")?.[2]).toMatchObject({ name: "Maria", email: "maria@skg.com" }));
  });
  it("Remove marks the person and Save removes it (restorable)", async () => {
    mount();
    fireEvent.click(screen.getByTestId("perfume-company-edit"));
    fireEvent.click(await screen.findByTestId("perfume-coedit-contact-0-remove"));
    fireEvent.click(screen.getByTestId("perfume-coedit-save"));
    await waitFor(() => expect(calls.some(([p, m]) => p === "/api/v1/perfume/people/p1/remove" && m === "POST")).toBe(true));
  });
  it("L.70.2: the default payment method is picked from the live payment methods (voided ones hidden) and saved on the company", async () => {
    mount();
    fireEvent.click(screen.getByTestId("perfume-company-edit"));
    await waitFor(() => expect(calls.some(([p]) => p === "/api/v1/perfume/payment-methods")).toBe(true));
    changeOrPick(await screen.findByTestId("perfume-coedit-payment-method"), { target: { value: "pm-ach" } });
    expect(screen.queryByText("Retired method")).toBeNull();
    fireEvent.click(screen.getByTestId("perfume-coedit-save"));
    await waitFor(() => expect(calls.find(([p, m]) => p === "/api/v1/perfume/companies/c1/details" && m === "PATCH")?.[2]).toMatchObject({ payment_method_id: "pm-ach" }));
  });
  it("L.151 Individual (no company) checkbox saves is_individual", async () => {
    mount();
    fireEvent.click(screen.getByTestId("perfume-company-edit"));
    const box = await screen.findByTestId("perfume-coedit-individual") as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(screen.getByTestId("perfume-coedit-save"));
    await waitFor(() => expect(calls.find(([p, m]) => p === "/api/v1/perfume/companies/c1/details" && m === "PATCH")?.[2]).toMatchObject({ is_individual: true }));
  });
});
