/**
 * Sales tax (accounting/sales-tax routes + ScentsX liability read) — ROUND L.31 M11. Agencies, returns (prepare / file / mark paid with
 * the bill that paid them), and ScentsX's liability for a period (2100 from the books + taxable / exempt sales by month).
 */
import { apiRequest } from "./client";
import type { ScentsxGlLine } from "./scentsx";

export type SalesTaxAgency = { id: string; operating_company_id: string; name: string; jurisdiction: string | null; agency_vendor_id: string | null; created_at: string };
export type SalesTaxReturn = { id: string; agency_id: string; agency_name: string; period_start: string; period_end: string; taxable_sales_cents: number | string;
  non_taxable_sales_cents: number | string; tax_collected_cents: number | string; tax_owed_cents: number | string; status: "open" | "filed" | "paid";
  filed_at: string | null; paid_bill_id: string | null; paid_bill_number: string | null; created_at: string };
export type SalesTaxMonth = { month: string; invoices: number; exempt_invoices: number; taxable_sales_cents: number; exempt_sales_cents: number; tax_cents: number; export_refunds: number; tax_refunded_cents: number; net_tax_cents: number };
export type SalesTaxLiability = {
  operating_company_id: string; from: string; to: string; account: { account_id: string; account_number: string | null; account_name: string };
  liability: { opening_cents: number; collected_cents: number; paid_cents: number; closing_cents: number; lines: ScentsxGlLine[] };
  sales: { months: SalesTaxMonth[]; taxable_sales_cents: number; exempt_sales_cents: number; tax_on_invoices_cents: number;
    /** Shipper-export refunds (tax given back on exported goods) and the tax due after them. */
    tax_refunded_cents: number; net_tax_cents: number };
};
const co = (id: string) => `operating_company_id=${encodeURIComponent(id)}`;

export const getScentsxSalesTaxLiability = (from: string, to: string) =>
  apiRequest<SalesTaxLiability>(`/api/v1/scentsx/sales-tax/liability?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
export const listSalesTaxAgencies = (companyId: string) => apiRequest<{ agencies: SalesTaxAgency[] }>(`/api/v1/accounting/sales-tax/agencies?${co(companyId)}`);
export const createSalesTaxAgency = (companyId: string, b: { name: string; jurisdiction?: string; agency_vendor_id: string }) =>
  apiRequest<{ agency: SalesTaxAgency }>("/api/v1/accounting/sales-tax/agencies", { method: "POST", body: { operating_company_id: companyId, ...b } });
/** The newest 100 returns; `total` = every return on file, so the screen can say when it shows fewer. */
export const listSalesTaxReturns = (companyId: string) => apiRequest<{ returns: SalesTaxReturn[]; total?: number }>(`/api/v1/accounting/sales-tax/returns?${co(companyId)}&limit=100`);
export const prepareSalesTaxReturn = (companyId: string, b: { agency_id: string; period_start: string; period_end: string }) =>
  apiRequest<{ sales_tax_return: SalesTaxReturn }>("/api/v1/accounting/sales-tax/returns/prepare", { method: "POST", body: { operating_company_id: companyId, ...b } });
export const fileSalesTaxReturn = (companyId: string, id: string) =>
  apiRequest<{ sales_tax_return: SalesTaxReturn }>(`/api/v1/accounting/sales-tax/returns/${encodeURIComponent(id)}/file`, { method: "POST", body: { operating_company_id: companyId } });
export const markSalesTaxReturnPaid = (companyId: string, id: string, paidBillId: string) =>
  apiRequest<{ sales_tax_return: SalesTaxReturn }>(`/api/v1/accounting/sales-tax/returns/${encodeURIComponent(id)}/mark-paid`, { method: "POST", body: { operating_company_id: companyId, paid_bill_id: paidBillId } });

/** Sales tax by selling store (scentsx/sales-tax-reports.service.ts) — Texas files local tax by location, California by district. */
export type SalesTaxStoreRow = {
  location_code: string | null; store: string; state: string | null; jurisdiction: string | null; rate_pct: number | null; duty_free: boolean;
  invoices: number; taxable_sales_cents: number; exempt_sales_cents: number; tax_cents: number;
  export_refunds: number; tax_refunded_cents: number; net_tax_cents: number;
};
export type SalesTaxByStore = { from: string; to: string; stores: SalesTaxStoreRow[];
  total: { invoices: number; taxable_sales_cents: number; exempt_sales_cents: number; tax_cents: number; export_refunds: number; tax_refunded_cents: number; net_tax_cents: number } };
const range = (from: string, to: string) => `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
export const getScentsxSalesTaxByStore = (from: string, to: string) => apiRequest<SalesTaxByStore>(`/api/v1/scentsx/sales-tax/by-store?${range(from, to)}`);
export const scentsxSalesTaxByStoreXlsxPath = (from: string, to: string) => `/api/v1/scentsx/sales-tax/by-store/export.xlsx?${range(from, to)}`;

/** Shipper-export tax refunds register (credit memos "SHIPPER-EXPORT:<invoice>"). */
export type ShipperExportRow = {
  credit_memo_id: string; credit_memo: string | null; refund_date: string; invoice_id: string | null; invoice: string | null; invoice_date: string | null;
  customer_id: string | null; customer: string | null; location_code: string | null; tax_refunded_cents: number;
  given_back: "applied_to_invoice" | "paid_back"; refund_id: string | null; refund: string | null; method: string | null; reference: string | null; bank: string | null;
  proof_kind: string | null; proof_document: string | null; crossed_on: string | null; port: string | null; proof_file_id: string | null;
  voided: boolean; void_reason: string | null;
};
export type ShipperExportRegister = { from: string; to: string; rows: ShipperExportRow[];
  total: { refunds: number; tax_refunded_cents: number; applied_cents: number; paid_back_cents: number; without_proof: number; voided: number } };
export const getScentsxShipperExports = (from: string, to: string) => apiRequest<ShipperExportRegister>(`/api/v1/scentsx/shipper-exports?${range(from, to)}`);
export const scentsxShipperExportsXlsxPath = (from: string, to: string) => `/api/v1/scentsx/shipper-exports/export.xlsx?${range(from, to)}`;
export const scentsxShipperManifestPdfPath = (creditMemoId: string) => `/api/v1/scentsx/shipper-exports/${encodeURIComponent(creditMemoId)}/manifest.pdf`;
