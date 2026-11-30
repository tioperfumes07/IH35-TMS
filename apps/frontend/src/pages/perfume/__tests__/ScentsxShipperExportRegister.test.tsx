import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { ScentsxShipperExportPanel } from "../ScentsxShipperExportPanel";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));
const opened: string[] = [];
vi.mock("../../../lib/openPrintableDocument", () => ({ openPrintableDocument: (u: string) => { opened.push(u); } }));

// Owner 2026-11-29 22:24 CT: the shipper export REPORT — every tax refund, how it was given back, the export proof, the manifest.
beforeEach(() => {
  opened.length = 0;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string) => {
    if (path === "/api/v1/scentsx/company") return { company: { id: "sx1", code: "SCENTSX", legal_name: "ScentsX LLC" } };
    if (path.startsWith("/api/v1/scentsx/bank-accounts")) return { banks: [] };
    if (path.startsWith("/api/v1/scentsx/shipper-exports?")) return { from: "2026-01-01", to: "2026-11-29", rows: [
      { credit_memo_id: "cm1", credit_memo: "CM-2026-00012", refund_date: "2026-11-29", invoice_id: "inv1", invoice: "INV-2026-00040", invoice_date: "2026-11-29",
        customer_id: "cu1", customer: "Walk-in Exporter", location_code: "011", tax_refunded_cents: 825, given_back: "paid_back", refund_id: "rf1", refund: "RF-2026-00003",
        method: "cash", reference: null, bank: "Operating Checking", proof_kind: null, proof_document: null, crossed_on: null, port: null, proof_file_id: null, voided: false, void_reason: null },
      { credit_memo_id: "cm2", credit_memo: "CM-2026-00013", refund_date: "2026-11-28", invoice_id: "inv2", invoice: "INV-2026-00039", invoice_date: "2026-11-27",
        customer_id: "cu2", customer: "Mexico Buyer", location_code: "005", tax_refunded_cents: 619, given_back: "applied_to_invoice", refund_id: null, refund: null,
        method: null, reference: null, bank: null, proof_kind: "broker_export_certification", proof_document: "BRK-778", crossed_on: "2026-11-27", port: "Laredo",
        proof_file_id: "f1", voided: false, void_reason: null }],
      total: { refunds: 2, tax_refunded_cents: 1444, applied_cents: 619, paid_back_cents: 825, without_proof: 1, voided: 0 } };
    throw new Error(`unexpected ${path}`);
  });
});
const mount = () => render(<MemoryRouter><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider><ScentsxShipperExportPanel /></ToastProvider></QueryClientProvider></MemoryRouter>);

describe("Shipper export register", () => {
  it("lists every refund with how it was given back and its proof; refund → manifest, invoice → the books' invoice", async () => {
    mount();
    expect(await screen.findByTestId("shipper-export-panel")).toBeTruthy(); // the refund entry stays on top
    const reg = await screen.findByTestId("shipper-export-register");
    expect(await within(reg).findByText("CM-2026-00012")).toBeTruthy();
    expect(within(reg).getByText("Paid back · cash · Operating Checking")).toBeTruthy();
    expect(within(reg).getByText("Applied to the invoice")).toBeTruthy();
    expect(within(reg).getByText("Broker certification · BRK-778 · 11/27/2026 · Laredo")).toBeTruthy();
    expect(within(reg).getByText("Not on file")).toBeTruthy();
    expect((await screen.findByTestId("shipper-export-register-total")).textContent).toMatch(/2 refunds · tax given back \$14\.44 .*1 without export proof on file/);
    fireEvent.click(screen.getByTestId("shipper-register-manifest-cm1"));
    expect(opened).toEqual(["/api/v1/scentsx/shipper-exports/cm1/manifest.html"]);
    await waitFor(() => expect((screen.getByTestId("shipper-register-invoice-cm1") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("shipper-register-invoice-cm1"));
    expect(opened[1]).toBe("/api/v1/accounting/invoices/inv1.html?operating_company_id=sx1");
  });
});
