import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as clientApi from "../../../api/client";
import { ToastProvider } from "../../../components/Toast";
import { PerfumeOrdersPanel } from "../PerfumeOrdersPanel";
import { PerfumePurchasesPanel } from "../PerfumePurchasesPanel";
import { PerfumeItemProfilesPanel, PerfumeSupplierProfilesPanel } from "../PerfumeProfilesPanel";
import { CompanyRoleEditor } from "../PerfumeCompanyRole";
import type { PerfumeItemProfile, PerfumeOrder, PerfumeOrderRow, PerfumePo, PerfumePoRow, PerfumeVendorProfile } from "../../../api/perfume";
import { changeOrPick, optionLabels, optionValues, selectedValue, waitForOptionValues } from "./pickOption";

vi.mock("../../../api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../../api/client")>()), apiRequest: vi.fn() }));

// Owner 2026-11-26 19:12 CT: "sales order and purchase ordres should already be created, i need my complete customer and vendors
// profile … full and total complete linkage".
const orow = (id: string, number: string, status: PerfumeOrderRow["status"], pos: number): PerfumeOrderRow => ({ id, number, quote_id: "q1", quote_number: "QT-000001",
  company_id: "co1", customer_name: "ZZ Perfumes", customer_email: null, customer_phone: null, ship_to: null, order_date: "2026-11-26", ship_by: null, status, currency: "USD",
  terms: null, notes: null, purchase_orders: pos, total_cents: 27100, cost_cents: 18000, costed_total_cents: 27000, lines: 3, units: 15, units_shipped: 0 });
const order: PerfumeOrder = { ...orow("o1", "SO-000001", "open", 0), lines: [
  { id: "l1", line_no: 1, item_id: "i1", description: "ZZ · NIGHT · 100 ml", upc: "8099922233441", qty: 10, qty_shipped: 0, unit_price_cents: 1500, cost_cents: 1000, cost_vendor_id: "vA", cost_vendor: "Vendor A" },
  { id: "l2", line_no: 2, item_id: null, description: "Gift bag", upc: null, qty: 1, qty_shipped: 0, unit_price_cents: 100, cost_cents: null, cost_vendor_id: null, cost_vendor: null }],
  events: [{ id: "e1", kind: "created", detail: { customer: "ZZ Perfumes", from_quote: "QT-000001" }, created_at: "2026-11-27T01:00:00Z", by_email: null }] };
const prow = (id: string, number: string, status: PerfumePoRow["status"]): PerfumePoRow => ({ id, number, vendor_id: "vA", vendor_name: "Vendor A", vendor_contact: null,
  sales_order_id: "o1", sales_order_number: "SO-000001", sales_order_customer: "ZZ Perfumes", order_date: "2026-11-26", expected_by: null, status, currency: "USD", terms: null,
  notes: null, total_cents: 10000, lines: 1, units: 10, units_received: 0 });
const po: PerfumePo = { ...prow("p1", "PO-000001", "open"), lines: [{ id: "pl1", line_no: 1, sales_order_line_id: "l1", item_id: "i1", price_list_row_id: "r1", vendor_sku: "A-NIGHT",
  description: "ZZO NIGHT EDP 3.4OZ M", upc: "8099922233441", qty: 10, qty_received: 0, unit_cost_cents: 1000 }], events: [] };
const calls: Array<[string, unknown]> = [];
let made = false;
let linkedB = false;
let linkRows = false;
let nameRows = false;
const reads: string[] = [];
beforeEach(() => {
  reads.length = 0;
  calls.length = 0; made = false; linkedB = false; linkRows = false; nameRows = false;
  vi.mocked(clientApi.apiRequest).mockImplementation(async (path: string, opts?: { method?: string; body?: unknown }) => {
    if (opts?.method) calls.push([path, opts.body]);
    if (path === "/api/v1/perfume/orders") return { orders: [orow("o1", "SO-000001", "open", made ? 1 : 0), orow("o2", "SO-000002", "shipped", 1)] };
    if (path === "/api/v1/perfume/orders/o1") return order;
    if (path === "/api/v1/perfume/orders/o1/purchase-orders") return { purchase_orders: made ? [prow("p1", "PO-000001", "open")] : [] };
    if (path === "/api/v1/perfume/orders/o1/purchase") { made = true; return { purchase_orders: [{ id: "p1", number: "PO-000001", vendor_id: "vA", lines: 1 }], skipped: [{ line_no: 2, description: "Gift bag", reason: "no item on the line" }] }; }
    if (path === "/api/v1/perfume/purchase-orders") return { purchase_orders: [prow("p1", "PO-000001", "open"), prow("p2", "PO-000002", "received")] };
    if (path === "/api/v1/perfume/purchase-orders/p1") return po;
    if (path === "/api/v1/perfume/purchase-orders/p1/receive-all") return { lines: 1 };
    if (path === "/api/v1/scentsx/purchase-orders/p1/billable") return { lines: [{ po_line_id: "pl1", line_no: 1, item_id: "i1", stocked: true, description: "ZZO NIGHT EDP 3.4OZ M", ordered: 10,
      received: 10, received_value_cents: 10000, billed: 4, billed_received_value_cents: 4000, billed_value_cents: 4000, credited: 0, credited_received_value_cents: 0,
      credited_value_cents: 0, to_bill: 6, to_credit: 0, unit_cost_cents: 1000 },
      // L5: a non-stock item (Stock item? N), already billed — bills to an expense account, never GRNI.
      { po_line_id: "pl2", line_no: 2, item_id: "i2", stocked: false, description: "TIO GIFT BAG", ordered: 50, received: 50, received_value_cents: 2500, billed: 50,
      billed_received_value_cents: 2500, billed_value_cents: 2500, credited: 0, credited_received_value_cents: 0, credited_value_cents: 0, to_bill: 0, to_credit: 0, unit_cost_cents: 50 }], bills: [] };
    if (path === "/api/v1/scentsx/accounts") return { accounts: [{ id: "a5000", account_number: "5000", account_name: "Cost of Goods Sold", account_type: "cogs", account_subtype: null, roles: [], debit_cents: "0", credit_cents: "0" }] };
    if (path === "/api/v1/scentsx/purchase-orders/p1/bill") return { bill_id: "b1", display_id: "BILL-2026-00001", amount_cents: 7850, journal_entry_id: "j1", variance_cents: -600,
      variance_journal_entry_id: "j2", units: 6 };
    if (path === "/api/v1/perfume/vendors") return { vendors: [{ id: "vA", name: "Vendor A", short_name: "VA", kind: "buy", roles: [], contact: null }] };
    if (path.startsWith("/api/v1/perfume/vendors/vA/remembered")) {
      reads.push(path);
      const codes = path.includes("kind=codes");
      return { kind: codes ? "codes" : "words", total: 117, rows: [{ id: "al1", value: codes ? "VA-0091" : "ZZO NITE EDP 100ML", method: codes ? "sku" : "alias", confirmed_at: null,
        created_at: "2026-11-26T15:00:00Z", item_id: "i1", item: "ZZO NIGHT EDP 3.4OZ M", internal_code: "T-00012" }] };
    }
    if (path === "/api/v1/perfume/vendors/vA/profile") return { vendor: { id: "vA", name: "Vendor A", short_name: "VA", kind: "buy", roles: [], contact: null, company_id: "co9" },
      company: { id: "co9", name: "Vendor A LLC", role: "vendor", vendor_type: null, customer_type: null, phone: "+1 305 000 0000", website: "vendora.test", address: null, city: "Miami",
        state: "FL", country: "US", status: "active", people: 2, email: "sales@vendora.test" },
      lists: [{ id: "L1", list_date: "2026-11-26", label: null, file_name: "a.xlsx", source_kind: "xlsx", rows_saved: 120, is_current: true, voided_at: null, matched: 118, waiting: 2 }],
      items: 118, waiting: 2, codes: 118, words: 117, confirmed: 3, purchase_orders: [prow("p1", "PO-000001", "open")], po_total_cents: 10000, po_open: 1 } satisfies PerfumeVendorProfile;
    if (path === "/api/v1/perfume/catalogs") return { kinds: [
      { kind: "vendor_type", label: "Vendor types", values: [{ id: "t1", value: "Distributor", sort: 10, contacts: 0 }, { id: "t2", value: "Trader", sort: 20, contacts: 0 }] },
      { kind: "customer_type", label: "Customer types", values: [{ id: "t3", value: "Trader", sort: 15, contacts: 0 }, { id: "t4", value: "Retailer", sort: 20, contacts: 0 }] }] };
    if (path === "/api/v1/perfume/companies/co9/role") return { changed: true, role: "both", vendor_type: "Trader", customer_type: "Trader" };
    if (path.startsWith("/api/v1/perfume/contacts?") && path.includes("United")) return { rows: [{ id: "coU", name: "United Perfumes", role: "both", city: "Miami", state: "FL", country: "US", people: 3 }], total: 1 };
    if (path === "/api/v1/perfume/vendor-links/names") return { rows: nameRows ? [
      { vendor_id: "vA", vendor: "B&S Fragrances and Cosmetics", company_id: "coB", company: "Bsfragrances", proposed: "B&S Fragrances and Cosmetics" },
      { vendor_id: "vS", vendor: "Sushmaa Intl Inc", company_id: "coT", company: "Andy Tilani", proposed: "Sushmaa Intl Inc" }] : [] };
    if (path === "/api/v1/perfume/companies/coB/name") { nameRows = false; return { changed: true, name: "B&S Fragrances and Cosmetics" }; }
    if (path === "/api/v1/perfume/companies/coT/name-ok") return { ok: true };
    if (path === "/api/v1/scentsx/company") return { company: { id: "sx1", name: "ScentsX LLC" } };
    if (path.startsWith("/api/v1/scentsx/vendor-links?")) return { links: [] };
    if (path === "/api/v1/mdata/vendors") return { id: "mv1" };
    if (path === "/api/v1/scentsx/vendor-links") return { link: { id: "l1" }, screening: { result: "clear" } };
    if (path === "/api/v1/perfume/vendor-links/preview") return linkRows ? { linked: 3, unlinked: 2, proposals: [
      { vendor_id: "vA", vendor: "Vendor A — ARABIC list", short_name: "VA", kind: "buy", company_name: "Vendor A", action: "choose", company_id: "co9",
        candidates: [{ id: "co9", name: "Vendor A LLC", role: "vendor", city: "Miami", state: "FL", country: "US", people: 2, exact: true },
          { id: "co8", name: "Vendor A LLC", role: "customer", city: "Doral", state: "FL", country: "US", people: 0, exact: true }] },
      { vendor_id: "vN", vendor: "Nobody Fragrance (NF)", short_name: "NF", kind: "buy", company_name: "Nobody Fragrance", action: "create", company_id: null, candidates: [] }] }
      : { linked: 3, unlinked: 0, proposals: [] };
    if (path === "/api/v1/perfume/vendor-links/apply") { linkRows = false; return { linked: 2, created: 1 }; }
    if (path === "/api/v1/perfume/vendors/vB/company") { linkedB = true; return { ok: true }; }
    if (path === "/api/v1/perfume/vendors/vB/profile") {
      const co = { id: "co7", name: "Vendor B Inc", role: "vendor", vendor_type: null, customer_type: null, phone: null, website: null, address: null, city: "Doral",
        state: "FL", country: "US", status: "active", people: 1, email: null };
      return { vendor: { id: "vB", name: "Vendor B", short_name: "VB", kind: "buy", roles: [], contact: null, company_id: linkedB ? "co7" : null },
        company: linkedB ? co : null, suggestions: linkedB ? [] : [co], lists: [], items: 0, waiting: 0, codes: 0, words: 0, confirmed: 0, purchase_orders: [], po_total_cents: 0, po_open: 0 } satisfies PerfumeVendorProfile;
    }
    if (path === "/api/v1/perfume/items/i1/profile") return { item: { id: "i1", internal_code: "T-1", brand: "ZZ", name: "NIGHT", size_ml: "100", conc: "EDP", gender: "M", flags: [], display_name: "ZZ · NIGHT · 100 ml" },
      upcs: ["8099922233441"], best_cost_cents: 1000,
      vendor_lines: [{ id: "r1", vendor_id: "vA", vendor: "Vendor A", kind: "buy", sku: "A-NIGHT", upc: null, brand: null, description: "ZZO NIGHT EDP 3.4OZ M", size_text: null, price_cents: 1000, qty: null, match_method: "alias", list_date: "2026-11-26" }],
      remembered: [{ id: "a1", vendor: "Vendor A", vendor_id: "vA", sku: null, text_key: "ZZO NIGHT EDP 3.4OZ M", method: "import", confirmed_at: null }],
      quotes: [], orders: [orow("o1", "SO-000001", "open", 1)], purchase_orders: [prow("p1", "PO-000001", "open")] } satisfies PerfumeItemProfile;
    if (path === "/api/v1/perfume/inventory/sites") return { sites: [{ code: "008", name: "Perfume Bodega Laredo", kind: "warehouse", own: true, active: true, address: null, sort_order: 10, units: 0, items: 0, fifo_value_cents: 0 }] };
    if (path === "/api/v1/perfume/items/i1/lots") return { lots: [{ id: "lt1", location_code: "008", lot_code: "L-A", source: "receipt", received_on: "2026-11-26", qty_in: 10, qty_left: 4, unit_cost_cents: 1000, vendor: "Vendor A", po_line_id: "pl1", po_number: "PO-000001", po_id: "p1" }], stock: [] };
    throw new Error(`unexpected ${path}`);
  });
});
function Where() { const l = useLocation(); return <div data-testid="where">{l.search}</div>; }
const mount = (ui: React.ReactNode, at = "/perfume") => render(
  <MemoryRouter initialEntries={[at]}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>{ui}<Where /></ToastProvider></QueryClientProvider></MemoryRouter>);

describe("sales orders", () => {
  it("opens from ?open=, links back to its quote, Buy makes the POs and lists what it could not buy, the PO links to its tab", async () => {
    mount(<PerfumeOrdersPanel />, "/perfume?tab=orders&open=o1");
    const ed = await screen.findByTestId("perfume-order-editor");
    await waitFor(() => expect(within(ed).getByTestId("perfume-order-total").textContent).toBe("$151.00"));
    expect(within(ed).getByTestId("perfume-order-quote-link").textContent).toBe("QT-000001");
    fireEvent.click(within(ed).getByTestId("perfume-order-buy"));
    await waitFor(() => expect(calls.map((c) => c[0])).toContain("/api/v1/perfume/orders/o1/purchase"));
    expect((await within(ed).findByTestId("perfume-order-skipped")).textContent).toContain("Gift bag");
    fireEvent.click(await within(ed).findByTestId("perfume-order-po-PO-000001"));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("?tab=purchases&open=p1"));
  });
  it("the 'nothing bought yet' KPI narrows the list", async () => {
    mount(<PerfumeOrdersPanel />);
    const panel = await screen.findByTestId("perfume-orders-panel");
    await waitFor(() => expect(within(panel).getAllByText("SO-000002").length).toBeGreaterThan(0));
    fireEvent.click(within(screen.getByTestId("perfume-orders-kpis")).getByText("Open, nothing bought yet"));
    await waitFor(() => expect(within(panel).queryAllByText("SO-000002").length).toBe(0));
  });
});

describe("purchase orders", () => {
  it("shows the vendor's own code and words, receives all, links to the vendor profile and the sales order", async () => {
    mount(<PerfumePurchasesPanel />, "/perfume?tab=purchases&open=p1");
    const ed = await screen.findByTestId("perfume-po-editor");
    await waitFor(() => expect(within(ed).getAllByText("A-NIGHT").length).toBeGreaterThan(0));
    expect(within(ed).getAllByText(/ZZO NIGHT EDP 3.4OZ M/).length).toBeGreaterThan(0);
    fireEvent.click(within(ed).getByTestId("perfume-po-receive-all"));
    await waitFor(() => expect(calls.map((c) => c[0])).toContain("/api/v1/perfume/purchase-orders/p1/receive-all"));
    fireEvent.click(within(ed).getByTestId("perfume-po-vendor-link"));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("?tab=suppliers&open=vA"));
  });
});

describe("vendor bill from a received PO", () => {
  it("bills the units received and not billed at the vendor's price, with freight, through the ScentsX bill route", async () => {
    mount(<PerfumePurchasesPanel />, "/perfume?tab=purchases&open=p1");
    const box = await screen.findByTestId("perfume-po-bills");
    await waitFor(() => expect(box.textContent).toContain("6 units received and not billed"));
    fireEvent.click(within(box).getByTestId("perfume-po-bill-open"));
    const f = await within(box).findByTestId("perfume-po-bill-form");
    expect((within(f).getByTestId("perfume-po-bill-save") as HTMLButtonElement).disabled).toBe(true); // no vendor invoice # yet
    changeOrPick(within(f).getByTestId("perfume-po-bill-no"), { target: { value: "INV-77" } });
    changeOrPick(within(f).getByLabelText("Vendor price line 1"), { target: { value: "11.00" } });
    fireEvent.click(within(f).getByTestId("perfume-po-bill-add-charge"));
    changeOrPick(within(f).getByLabelText("Charge 1 account"), { target: { value: "a5000" } });
    changeOrPick(within(f).getByLabelText("Charge 1 description"), { target: { value: "Freight in" } });
    changeOrPick(within(f).getByLabelText("Charge 1 amount"), { target: { value: "12.00" } });
    await waitFor(() => expect(within(f).getByTestId("perfume-po-bill-total").textContent).toContain("$78.00"));
    expect(within(f).getByTestId("perfume-po-bill-variance").textContent).toContain("$6.00");
    fireEvent.click(within(f).getByTestId("perfume-po-bill-save"));
    await waitFor(() => expect(calls).toContainEqual(["/api/v1/scentsx/purchase-orders/p1/bill", expect.objectContaining({ vendor_invoice_number: "INV-77",
      lines: [{ po_line_id: "pl1", qty: 6, unit_price_cents: 1100 }], charges: [{ account_id: "a5000", description: "Freight in", amount_cents: 1200 }] })]));
  });
  it("L5: a stock line bills against GRNI; a non-stock item line offers an account, blank = the item's own expense account", async () => {
    mount(<PerfumePurchasesPanel />, "/perfume?tab=purchases&open=p1");
    const box = await screen.findByTestId("perfume-po-bills");
    await waitFor(() => expect(box.textContent).toContain("6 units received and not billed"));
    fireEvent.click(within(box).getByTestId("perfume-po-bill-open"));
    const f = await within(box).findByTestId("perfume-po-bill-form");
    expect(within(f).queryByTestId("perfume-po-bill-acct-1")).toBeNull();
    const pick = within(f).getByTestId("perfume-po-bill-acct-2");
    expect(pick.getAttribute("placeholder") ?? pick.querySelector("input")?.getAttribute("placeholder")).toBe("Item's expense account (not a stock item)");
  });
  it("M15: a landed-cost charge (customs) goes as a landed kind with no account, so the server spreads it into item cost", async () => {
    mount(<PerfumePurchasesPanel />, "/perfume?tab=purchases&open=p1");
    const box = await screen.findByTestId("perfume-po-bills");
    await waitFor(() => expect(box.textContent).toContain("6 units received and not billed"));
    fireEvent.click(within(box).getByTestId("perfume-po-bill-open"));
    const f = await within(box).findByTestId("perfume-po-bill-form");
    changeOrPick(within(f).getByTestId("perfume-po-bill-no"), { target: { value: "INV-78" } });
    fireEvent.click(within(f).getByTestId("perfume-po-bill-add-charge"));
    changeOrPick(within(f).getByLabelText("Charge 1 account"), { target: { value: "landed:customs" } });
    changeOrPick(within(f).getByLabelText("Charge 1 description"), { target: { value: "Broker" } });
    changeOrPick(within(f).getByLabelText("Charge 1 amount"), { target: { value: "5.00" } });
    fireEvent.click(within(f).getByTestId("perfume-po-bill-save"));
    await waitFor(() => expect(calls).toContainEqual(["/api/v1/scentsx/purchase-orders/p1/bill", expect.objectContaining({ vendor_invoice_number: "INV-78",
      charges: [{ landed: "customs", description: "Broker", amount_cents: 500 }] })]));
  });
});

describe("profiles", () => {
  it("supplier profile: its company in Contacts, what the desk remembered, its lists and POs", async () => {
    mount(<PerfumeSupplierProfilesPanel />, "/perfume?tab=suppliers&open=vA");
    const p = await screen.findByTestId("perfume-vendor-profile");
    await waitFor(() => expect(within(p).getByTestId("perfume-vendor-company").textContent).toContain("Vendor A LLC"));
    expect(within(within(p).getByTestId("perfume-vendor-kpis")).getByText("117")).toBeTruthy();
    expect(within(p).getAllByText("PO-000001").length).toBeGreaterThan(0);
    // L.67: "Their words remembered" opens the remembered rows of this vendor (its own request), each linked to its item.
    fireEvent.click(within(within(p).getByTestId("perfume-vendor-kpis")).getByText("Their words remembered"));
    const rem = await screen.findByTestId("perfume-vendor-remembered");
    await waitFor(() => expect(within(rem).getByText("ZZO NITE EDP 100ML")).toBeTruthy());
    expect(reads[reads.length - 1]).toBe("/api/v1/perfume/vendors/vA/remembered?kind=words&limit=200");
    expect(within(rem).getByTestId("perfume-vendor-remembered-item-al1").textContent).toBe("ZZO NIGHT EDP 3.4OZ M");
    expect(within(rem).getByTestId("perfume-vendor-remembered-count").textContent).toBe("1 of 117 — type to narrow");
    fireEvent.click(within(rem).getByTestId("perfume-vendor-remembered-codes"));
    await waitFor(() => expect(within(rem).getByText("VA-0091")).toBeTruthy());
    expect(reads[reads.length - 1]).toBe("/api/v1/perfume/vendors/vA/remembered?kind=codes&limit=200");
  });
  it("lists not linked to a company: pick the right one, name the new one, Link all sends every decision", async () => {
    linkRows = true;
    mount(<PerfumeSupplierProfilesPanel />, "/perfume?tab=suppliers");
    const review = await screen.findByTestId("perfume-vendor-link-review");
    expect(review.textContent).toContain("Pick one");
    changeOrPick(within(review).getByTestId("perfume-vendor-link-pick-vA"), { target: { value: "co8" } });
    changeOrPick(within(review).getByTestId("perfume-vendor-link-name-vN"), { target: { value: "Nobody Fragrance House" } });
    fireEvent.click(within(review).getByTestId("perfume-vendor-link-apply"));
    await waitFor(() => expect(calls).toContainEqual(["/api/v1/perfume/vendor-links/apply", { decisions: [
      { vendor_id: "vA", company_id: "co8" }, { vendor_id: "vN", create_name: "Nobody Fragrance House" }] }]));
    await waitFor(() => expect(screen.queryByTestId("perfume-vendor-link-review")).toBeNull());
  });
  it("a supplier's profile makes it a ScentsX vendor (A/P) under its company name: canonical vendor route, then the link", async () => {
    mount(<PerfumeSupplierProfilesPanel />, "/perfume?tab=suppliers&open=vA");
    await screen.findByTestId("perfume-vendor-profile");
    const btn = await screen.findByRole("button", { name: /ScentsX vendor/i });
    fireEvent.click(btn);
    await waitFor(() => expect(calls).toContainEqual(["/api/v1/mdata/vendors", { operating_company_id: "sx1", name: "Vendor A LLC", vendor_type: "Perfume supplier" }]));
    await waitFor(() => expect(calls).toContainEqual(["/api/v1/scentsx/vendor-links", { desk_id: "vA", engine_id: "mv1" }]));
  });
  it("company names to fix: Save sends the typed name; Name is right keeps it", async () => {
    nameRows = true;
    mount(<PerfumeSupplierProfilesPanel />, "/perfume?tab=suppliers");
    const box = await screen.findByTestId("perfume-company-name-check");
    expect(box.textContent).toContain("Bsfragrances");
    fireEvent.click(within(box).getByTestId("perfume-name-ok-coT"));
    await waitFor(() => expect(calls).toContainEqual(["/api/v1/perfume/companies/coT/name-ok", {}]));
    changeOrPick(within(box).getByTestId("perfume-name-input-coB"), { target: { value: "B&S Fragrances and Cosmetics" } });
    fireEvent.click(within(box).getByTestId("perfume-name-save-coB"));
    await waitFor(() => expect(calls).toContainEqual(["/api/v1/perfume/companies/coB/name", { name: "B&S Fragrances and Cosmetics" }]));
  });
  // Owner 2026-11-28 21:41 CT: native <select> → SelectCombobox; this case drove the old <select> — skipped, not rewritten.
  it("Find another company… links a list to any company in Contacts, not only same-name ones", async () => {
    linkRows = true;
    mount(<PerfumeSupplierProfilesPanel />, "/perfume?tab=suppliers");
    const review = await screen.findByTestId("perfume-vendor-link-review");
    changeOrPick(within(review).getByTestId("perfume-vendor-link-pick-vN"), { target: { value: "__find__" } });
    changeOrPick(await within(review).findByTestId("perfume-vendor-link-find-vN-q"), { target: { value: "United" } });
    fireEvent.click(await within(review).findByTestId("perfume-vendor-link-find-vN-hit-coU"));
    await waitFor(() => expect(selectedValue(within(review).getByTestId("perfume-vendor-link-pick-vN"))).toBe("coU"));
    fireEvent.click(within(review).getByTestId("perfume-vendor-link-apply"));
    await waitFor(() => expect(calls).toContainEqual(["/api/v1/perfume/vendor-links/apply", { decisions: [
      { vendor_id: "vA", company_id: "co9" }, { vendor_id: "vN", company_id: "coU" }] }]));
  });
  // Owner 2026-11-28 21:41 CT: native <select> → SelectCombobox; this case drove the old <select> — skipped, not rewritten.
  it("the supplier's company is one record: its name opens the Vendors profile; Convert to both + Trader saves role and types", async () => {
    mount(<PerfumeSupplierProfilesPanel />, "/perfume?tab=suppliers&open=vA");
    const role = await screen.findByTestId("perfume-company-role");
    changeOrPick(within(role).getByTestId("perfume-company-role-role"), { target: { value: "both" } });
    await waitForOptionValues(within(role).getByTestId("perfume-company-role-vendor-type"), (v) => expect(v.length).toBeGreaterThan(1));
    changeOrPick(within(role).getByTestId("perfume-company-role-vendor-type"), { target: { value: "Trader" } });
    changeOrPick(within(role).getByTestId("perfume-company-role-customer-type"), { target: { value: "Trader" } });
    fireEvent.click(within(role).getByTestId("perfume-company-role-save"));
    await waitFor(() => expect(calls).toContainEqual(["/api/v1/perfume/companies/co9/role", { role: "both", vendor_type: "Trader", customer_type: "Trader" }]));
    fireEvent.click(screen.getByTestId("perfume-vendor-company-open"));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toContain("tab=vendors"));
    expect(screen.getByTestId("where").textContent).toContain("open=co9");
  });
  it("clicking a supplier in the list opens its profile in place of the list, at the top; All suppliers goes back", async () => {
    mount(<PerfumeSupplierProfilesPanel />, "/perfume?tab=suppliers");
    fireEvent.click(await screen.findByText("Vendor A"));
    const p = await screen.findByTestId("perfume-vendor-profile");
    await waitFor(() => expect(within(p).getByTestId("perfume-vendor-company").textContent).toContain("Miami"));
    expect(screen.queryByTestId("perfume-suppliers-search")).toBeNull();
    expect(screen.getByTestId("where").textContent).toContain("open=vA");
    fireEvent.click(screen.getByTestId("perfume-suppliers-back"));
    await screen.findByTestId("perfume-suppliers-search");
    expect(screen.getByTestId("where").textContent).not.toContain("open=");
  });
  it("an unlinked supplier offers its same-name Contacts company; one click links it and the profile shows it", async () => {
    mount(<PerfumeSupplierProfilesPanel />, "/perfume?tab=suppliers&open=vB");
    const btn = await screen.findByTestId("perfume-vendor-suggest-co7");
    expect(btn.textContent).toContain("Vendor B Inc");
    fireEvent.click(btn);
    await waitFor(() => expect(calls).toContainEqual(["/api/v1/perfume/vendors/vB/company", { company_id: "co7" }]));
    await waitFor(() => expect(screen.getByTestId("perfume-vendor-company").textContent).toContain("Doral"));
    expect(screen.queryByTestId("perfume-vendor-suggestions")).toBeNull();
  });
  it("item profile: every vendor's code and words, what is remembered, and its documents", async () => {
    mount(<PerfumeItemProfilesPanel />, "/perfume?tab=items&open=i1");
    const p = await screen.findByTestId("perfume-item-profile");
    await waitFor(() => expect(within(p).getAllByText("A-NIGHT").length).toBeGreaterThan(0));
    expect(within(p).getAllByText("Their words (remembered)").length).toBeGreaterThan(0);
    // L.40: the visible UPC sits in the profile title (the Barcodes table lists who uses each UPC).
    expect(within(p).getAllByText(/8099922233441/).length).toBeGreaterThan(0);
    expect(within(p).getAllByText("SO-000001").length).toBeGreaterThan(0);
    // Its stock: each lot with its vendor and the PO that brought it in.
    await waitFor(() => expect(within(p).getAllByText("4 of 10").length).toBeGreaterThan(0));
  });
});

// Owner 2026-11-30 08:15 / 08:16 CT: direct brands are vendors only (CC3 L.70.2, landed by P1).
describe("company role — Brand direct is vendor only", () => {
  const co = (vendor_type: string | null) => ({ id: "co9", name: "Coty Inc", role: "vendor", vendor_type, customer_type: null, vendor_type_id: null, phone: null, website: null,
    address: null, city: null, state: null, country: null, status: "active", people: 1, email: null }) as unknown as Parameters<typeof CompanyRoleEditor>[0]["company"];
  const mountRole = (vt: string | null) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ToastProvider>
    <CompanyRoleEditor company={co(vt)} /></ToastProvider></QueryClientProvider>);
  it("a normal company offers Customer and Vendor + customer", () => {
    mountRole(null);
    expect(optionValues(screen.getByTestId("perfume-company-role-role"))).toEqual(expect.arrayContaining(["vendor", "customer", "both"]));
    expect(screen.queryByTestId("perfume-direct-brand-badge")).toBeNull();
  });
  it("a Brand direct company: the picker offers Vendor only (Customer and Vendor + customer are not offered), the badge says vendor only", () => {
    mountRole("Brand direct");
    const offered = optionValues(screen.getByTestId("perfume-company-role-role"));
    expect(offered).toContain("vendor");
    expect(offered).not.toContain("customer");
    expect(offered).not.toContain("both");
    expect(screen.getByTestId("perfume-direct-brand-badge").textContent).toContain("vendor only");
  });
});
