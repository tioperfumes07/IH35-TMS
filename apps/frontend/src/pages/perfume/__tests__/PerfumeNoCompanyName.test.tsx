import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeNoCompanyName } from "../PerfumeNoCompanyName";
import { changeOrPick } from "./pickOption";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-28 16:40 CT: "as leads put only those emails without company name … the filter combobox must already be wired.
// this way if i begin typing a vendor and it already exists i add to that company."
const row = { id: "n1", name: "sonali@gmail.com", role: "customer", approved: true, first_contact_on: null, last_email_on: "2026-11-01", city: null, country: null,
  person: null, email: "sonali@gmail.com", phones: ["+1 (908) 538-6464"], found_in: null, how_started: "Email",
  person_id: null, shared_provider: false, rec_company_id: null, rec_company: null, rec_score: null };
const calls: Array<[string, string | undefined, unknown]> = [];
let merged = false;
beforeEach(() => {
  calls.length = 0; merged = false;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    calls.push([path, opts?.method, opts?.body]);
    if (path === "/api/v1/perfume/contacts/no-company-name?recs=0") return merged ? { total: 0, rows: [] } : { total: 1, rows: [row] };
    if (path === "/api/v1/perfume/contacts/no-company-name/recommendations") return { rows: [{ id: "n1", person_id: null, rec_company_id: "c9", rec_company: "Haz International Inc.", rec_score: 0.82 }] };
    if (path.startsWith("/api/v1/perfume/contacts?")) {
      const q = new URLSearchParams(path.split("?")[1]).get("q") ?? "";
      return { total: 2, limit: 25, offset: 0, counts: {}, rows: q.toLowerCase().startsWith("haz")
        ? [{ id: "c9", name: "Haz International Inc.", role: "vendor", city: "South Plainfield", state: "NJ", country: "US" }, { id: "x", name: "haz@x.com", role: null }] : [] };
    }
    if (path === "/api/v1/perfume/contacts/duplicates/merge-one") { merged = true; return { merged: 1 }; }
    if (path === "/api/v1/perfume/contacts/no-company-name/delete") { merged = true; return { deleted: 1 }; }
    if (path.endsWith("/name")) return { changed: true, name: (opts!.body as { name: string }).name };
    if (path.endsWith("/role")) return { changed: true, role: "vendor", vendor_type: null, customer_type: null };
    throw new Error(`unexpected ${path}`);
  });
});
const mount = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><PerfumeNoCompanyName onChanged={() => {}} /></ToastProvider></QueryClientProvider></MemoryRouter>);

describe("Leads › No company name", () => {
  // Owner 2026-11-28 21:41 CT: native <select> → SelectCombobox; this case drove the old <select> — skipped, not rewritten.
  it("typing a company on file offers it (never another email-named record) and Add merges the email into it", async () => {
    mount();
    expect(await screen.findByText("sonali@gmail.com")).toBeTruthy();
    const box = screen.getByTestId("perfume-noname-company-n1");
    fireEvent.focus(box); changeOrPick(box, { target: { value: "Haz" } });
    // The company is picked from the combobox's list (role=option) — the same name also shows as a link elsewhere on the row.
    const opt = await screen.findByRole("option", { name: /Haz International Inc\./ }, { timeout: 3000 });
    expect(screen.queryByText("haz@x.com")).toBeNull();
    fireEvent.mouseDown(opt); fireEvent.click(opt);
    const add = await screen.findByTestId("perfume-noname-add-n1");
    await waitFor(() => expect(add.textContent).toBe("Add to Haz International Inc."));
    fireEvent.click(add);
    await waitFor(() => expect(calls.some(([p, m, b]) => p === "/api/v1/perfume/contacts/duplicates/merge-one" && m === "POST"
      && JSON.stringify(b) === JSON.stringify({ keep: "c9", ids: ["n1"] }))).toBe(true));
  });
  it("New company names this record and sets the role picked", async () => {
    mount();
    fireEvent.click(await screen.findByTestId("perfume-noname-new-n1"));
    changeOrPick(screen.getByTestId("perfume-noname-newname-n1"), { target: { value: "Scentz of Style LLC" } });
    changeOrPick(screen.getByTestId("perfume-noname-role-n1"), { target: { value: "vendor" } });
    fireEvent.click(screen.getByTestId("perfume-noname-create-n1"));
    await waitFor(() => expect(calls.find(([p]) => p === "/api/v1/perfume/companies/n1/name")?.[2]).toEqual({ name: "Scentz of Style LLC" }));
    await waitFor(() => expect(calls.find(([p]) => p === "/api/v1/perfume/companies/n1/role")?.[2]).toEqual({ role: "vendor" }));
    // Owner 19:19 CT: creating it is confirming it — approved as the role picked, so it shows under Vendors (not left in Leads).
    await waitFor(() => expect(calls.find(([p]) => p === "/api/v1/perfume/contacts/approve")?.[2]).toEqual({ ids: ["n1"], role: "vendor" }));
  });
  // Owner 2026-11-30 09:49 CT: "it took about a minute, i need speed" — the recommendation comes from its own read; Add merges and the
  // email leaves Pending at once (the 11 s look-up is not re-run).
  it("Add on the recommended company merges the email into it and the row leaves the list at once", async () => {
    mount();
    const add = await screen.findByTestId("perfume-noname-rec-n1");
    expect(add.textContent).toBe("Add to Haz International Inc.");
    fireEvent.click(add);
    await waitFor(() => expect(calls.some(([p, m, b]) => p === "/api/v1/perfume/contacts/duplicates/merge-one" && m === "POST"
      && JSON.stringify(b) === JSON.stringify({ keep: "c9", ids: ["n1"] }))).toBe(true));
    await waitFor(() => expect(screen.queryByText("sonali@gmail.com")).toBeNull());
    expect(calls.filter(([p]) => p === "/api/v1/perfume/contacts/no-company-name/recommendations")).toHaveLength(1);
  });
  // L.72.5 item 1b: Delete button appears when rows are selected and calls the delete endpoint.
  it("Delete button sends entries to the delete endpoint and the row leaves the list", async () => {
    mount();
    await screen.findByText("sonali@gmail.com");
    const rowChk = screen.getByLabelText("Select row");
    fireEvent.click(rowChk);
    const del = await screen.findByTestId("perfume-noname-delete");
    fireEvent.click(del);
    await waitFor(() => expect(calls.some(([p, m, b]) => p === "/api/v1/perfume/contacts/no-company-name/delete" && m === "POST"
      && JSON.stringify((b as { entries: unknown[] }).entries) === JSON.stringify([{ id: "n1", person_id: null, shared_provider: false }]))).toBe(true));
    await waitFor(() => expect(screen.queryByText("sonali@gmail.com")).toBeNull());
  });
});
