import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { PerfumeJournalPanel } from "../PerfumeJournalPanel";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 22:52 CT "the linkage": a JE link in the perfume app opens the entry INSIDE perfume — lines, balance, source → its perfume page.
function Where() { const l = useLocation(); return <div data-testid="where">{`${l.pathname}${l.search}`}</div>; }
describe("ScentsX journal entry page", () => {
  it("?tab=journal&open=<id> shows the balanced lines, accounts link to the register, source links to the bill page", async () => {
    vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string) => {
      if (path === "/api/v1/scentsx/journal-entries/je1") return {
        entry: { id: "je1", entry_date: "2026-11-30", memo: "Bill BILL-2026-00041", status: "posted", source: null, created_at: "2026-11-30 08:10:00", created_by: "Jorge Munoz",
          voided: false, void_reason: null, reversed_by_je_id: null, reverses_je_id: null, debit_cents: 10000, credit_cents: 10000, balanced: true },
        lines: [{ line_sequence: 1, account_id: "a1200", account_number: "1200", account_name: "Inventory", debit_cents: 10000, credit_cents: 0, description: null, source_transaction_type: "bill", source_transaction_id: "b1" },
          { line_sequence: 2, account_id: "a2000", account_number: "2000", account_name: "Accounts Payable", debit_cents: 0, credit_cents: 10000, description: null, source_transaction_type: "bill", source_transaction_id: "b1" }],
        sources: [{ type: "bill", id: "b1", label: "Bill BILL-2026-00041", path: "/perfume?tab=bills&open=b1" }] };
      throw new Error(`unexpected ${path}`);
    });
    render(<MemoryRouter initialEntries={["/perfume?tab=journal&open=je1"]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Routes><Route path="/perfume" element={<><PerfumeJournalPanel /><Where /></>} /></Routes></QueryClientProvider></MemoryRouter>);
    expect((await screen.findByTestId("perfume-je-balance")).textContent).toBe("Balanced · $100.00");
    expect(screen.getByText("Jorge Munoz", { exact: false })).toBeTruthy();
    const inv = screen.getAllByRole("link").find((a) => a.getAttribute("href")?.startsWith("/perfume?tab=gl&account_id=a1200"));
    expect(inv).toBeTruthy(); // the account opens its register in the perfume GL
    fireEvent.click(screen.getByTestId("perfume-je-source-0"));
    expect(screen.getByTestId("where").textContent).toBe("/perfume?tab=bills&open=b1");
  });
});
