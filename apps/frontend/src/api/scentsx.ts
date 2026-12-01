import { apiRequest, resolveApiUrl } from "./client";

/** SCENTSX — ScentsX LLC (TIO Perfumes) as its own company in the accounting engine. Amounts are integer cents. */
export type ScentsxCompany = {
  id: string; code: string; legal_name: string; short_name: string | null; company_type: string; tax_id: string | null;
  accounts: number; roles: number; periods: number; customers_linked: number; vendors_linked: number;
  fiscal_year_end: string | null; formed_on: string | null;
};
export type ScentsxAccount = {
  id: string; account_number: string | null; account_name: string; account_type: string; account_subtype: string | null;
  roles: string[]; debit_cents: string; credit_cents: string;
  /** QuickBooks "Is sub-account of" — the parent account (1201–1216 under 1200 Inventory, 5001–5016 under 5000 COGS). */
  parent_account_id?: string | null;
};
export const getScentsxCompany = () => apiRequest<{ company: ScentsxCompany }>("/api/v1/scentsx/company");
export const updateScentsxCompanyFacts = (data: { fiscal_year_end?: string | null; formed_on?: string | null }) =>
  apiRequest<{ company: ScentsxCompany }>("/api/v1/scentsx/company/facts", { method: "PATCH", body: data });
export const listScentsxAccounts = () => apiRequest<{ accounts: ScentsxAccount[] }>("/api/v1/scentsx/accounts");
export type ScentsxSweep = { scanned: number; posted: number; skipped: number; failed: Array<{ id: string; error: string }> };
export const getScentsxPendingMoves = () => apiRequest<{ pending: number }>("/api/v1/scentsx/stock-moves/pending");
export const postScentsxPendingMoves = () => apiRequest<{ result: ScentsxSweep }>("/api/v1/scentsx/stock-moves/post-pending", { method: "POST", body: {} });
export type ScentsxLink = { id: string; desk_id: string; engine_id: string; engine_name: string; created_at: string; voided_at: string | null; void_reason: string | null };
export const listScentsxCustomerLinks = (deskId: string) => apiRequest<{ links: ScentsxLink[] }>(`/api/v1/scentsx/customer-links?desk_id=${encodeURIComponent(deskId)}`);
export const linkScentsxCustomer = (deskId: string, engineId: string) =>
  apiRequest<{ link: { id: string } }>("/api/v1/scentsx/customer-links", { method: "POST", body: { desk_id: deskId, engine_id: engineId } });
export type EligibleScentsxContact = { id: string; name: string; email: string; phone: string | null };
export const getEligibleScentsxCustomers = (limit = 500) => apiRequest<{ total: number; contacts: EligibleScentsxContact[] }>(`/api/v1/scentsx/customer-links/eligible?limit=${limit}`);
/** The canonical customer create (mdata.customers) for ScentsX's company — the same route every customer goes through. */
export const createScentsxCustomer = (companyId: string, input: { name: string; email: string; phone?: string | null }) =>
  apiRequest<{ id: string }>("/api/v1/mdata/customers", { method: "POST", body: { operating_company_id: companyId, legal_name: input.name, email: input.email, phone: input.phone ?? undefined, customer_type: "direct" } });
export type ScentsxRegisterLine = {
  posting_id: string; journal_entry_id: string; entry_date: string; memo: string | null; debit_or_credit: "debit" | "credit";
  amount_cents: string; source_transaction_type: string | null; source_transaction_id: string | null;
};
/** ROUND L.31 M16 — General Ledger: every account's opening balance, posted lines in the period with a running balance, and closing. */
export type ScentsxGlLine = { posting_id: string; journal_entry_id: string; entry_date: string; memo: string | null; source_transaction_type: string | null;
  source_transaction_id: string | null; debit_cents: number; credit_cents: number; balance_cents: number };
export type ScentsxGlAccount = { account_id: string; account_number: string | null; account_name: string; account_type: string; normal_side: "debit" | "credit";
  opening_cents: number; debit_cents: number; credit_cents: number; closing_cents: number; lines: ScentsxGlLine[] };
export const getScentsxGeneralLedger = (from: string, to: string) =>
  apiRequest<{ from: string; to: string; capped: boolean; max_lines: number; totals: { debit_cents: number; credit_cents: number }; accounts: ScentsxGlAccount[] }>(
    `/api/v1/scentsx/general-ledger?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
export const getScentsxAccountRegister = (accountId: string) =>
  apiRequest<{ lines: ScentsxRegisterLine[] }>(`/api/v1/scentsx/accounts/${encodeURIComponent(accountId)}/register`);
export type ScentsxBillableLine = { so_line_id: string; line_no: number; description: string; upc: string | null; shipped: number; billed: number; to_bill: number; unit_price_cents: number };
export type ScentsxDocLink = { id: string; invoice_id: string | null; invoice_number: string | null; invoice_total_cents: string | null; invoice_status: string | null; created_at: string };
export type ScentsxExportProof = { id: string; proof_kind: string; document_number: string | null; crossed_on: string | null; port: string | null; file_id: string; created_at: string };
export type ScentsxPartyStatus = { blocked: boolean; reason: "never_screened" | "list_changed" | "possible_match" | "confirmed_match" | null; screening_id: string | null };
export const getScentsxSalesOrderBilling = (salesOrderId: string) =>
  apiRequest<{ lines: ScentsxBillableLine[]; invoices: ScentsxDocLink[]; export_proofs: ScentsxExportProof[]; export_proof_on_file: boolean; resale_certificate_on_file: boolean; sanctions: ScentsxPartyStatus | null }>(`/api/v1/scentsx/sales-orders/${encodeURIComponent(salesOrderId)}/billing`);
export const invoiceScentsxSalesOrder = (salesOrderId: string, channel: "wholesale" | "retail" | "export") =>
  apiRequest<{ invoice: { invoice_id: string; display_id: string; lines: number; units: number; tax_cents?: number; tax_reason?: string } }>(`/api/v1/scentsx/sales-orders/${encodeURIComponent(salesOrderId)}/invoice`, { method: "POST", body: { channel } });
export type ScentsxCredit = {
  contact_company_id: string; customer_id: string | null; account_type: string | null; credit_limit_cents: number | null; terms_days: number | null;
  on_hold: boolean; hold_reason: string | null; open_ar_cents: number; past_due_cents: number; oldest_past_due_days: number | null;
  draft_invoice_cents: number; shipped_not_billed_cents: number; open_order_cents: number; exposure_cents: number; available_cents: number | null; over_limit: boolean;
  kyc_status: ScentsxKycStatus; kyc_missing: string[]; kyc_warnings: string[]; pagare_held_usd_cents: number; pagare_held_mxn_cents: number; pagares_held: number;
};
export const getScentsxCredit = (contactCompanyId: string) =>
  apiRequest<{ credit: ScentsxCredit }>(`/api/v1/scentsx/customers/${encodeURIComponent(contactCompanyId)}/credit`);
// SCENTSX B9 — cash log + Form 8300
export type ScentsxPaymentForm = "currency_usd" | "currency_foreign" | "cashiers_check" | "money_order" | "bank_draft" | "travelers_check" | "personal_check" | "wire" | "card";
export type ScentsxCashPayer = { id: string; payer_kind: "individual" | "business"; legal_name: string; contact_company_id: string | null; customer_id: string | null; identity_complete: boolean };
export type Scentsx8300Case = { id: string; case_no: string; reason: string; status: string; total_cash_cents: string; due_on: string; filed_at: string | null; bsa_confirmation: string | null; payer_statement_sent_on: string | null; payer_id: string; payer_name: string; overdue: boolean; payer_country: string | null; cmir_required: boolean; cmir_declaration_no: string | null; cmir_declaration_id: string | null };
export type ScentsxCashReceipt = { id: string; receipt_no: string; received_at: string; payment_form: ScentsxPaymentForm; amount_cents: string; counts_as_cash: boolean; voided_at: string | null; void_reason: string | null; payment_id: string | null; invoice_id: string | null; sales_order_id: string | null; case_no: string | null; payer_name: string; payer_id: string };
export type ScentsxStructuringAlert = { id: string; receipt_count: number; window_total_cents: string; created_at: string; reviewed_at: string | null; review_note: string | null; payer_name: string; receipt_no: string };
export type ScentsxUnloggedCash = { id: string; display_id: string | null; payment_date: string; amount_cents: string; customer_id: string | null };
export type ScentsxComplianceDesk = {
  settings: { cash_report_threshold_cents: number; filing_days: number; related_window_hours: number; aggregation_window_days: number; structuring_floor_cents: number; structuring_window_days: number; structuring_min_count: number };
  cases: Scentsx8300Case[]; alerts: ScentsxStructuringAlert[]; receipts: ScentsxCashReceipt[]; unlogged_cash_payments: ScentsxUnloggedCash[]; payers: ScentsxCashPayer[];
};
export type ScentsxPayerInput = {
  payer_kind: "individual" | "business"; legal_name: string; contact_company_id?: string | null; customer_id?: string | null;
  address_line?: string | null; city?: string | null; state_region?: string | null; postal_code?: string | null; country?: string | null;
  date_of_birth?: string | null; occupation?: string | null; tin_kind?: "ssn" | "itin" | "ein" | "foreign_none" | null; tin_last4?: string | null;
  id_type?: "drivers_license" | "passport" | "alien_registration" | "ine_mexico" | "other_government" | null; id_issuer?: string | null;
  id_number_last4?: string | null; id_copy_file_id?: string | null;
};
export type ScentsxReceiptInput = {
  payer_id: string; received_at: string; payment_form: ScentsxPaymentForm; amount_cents: number; payment_id?: string | null; invoice_id?: string | null;
  sales_order_id?: string | null; foreign_currency_code?: string | null; instrument_issuer?: string | null; instrument_serial?: string | null;
  consumer_durable_retail?: boolean; known_avoidance?: boolean; notes?: string | null;
};
export type ScentsxReceiptResult = { receipt_id: string; receipt_no: string; counts_as_cash: boolean; related_unreported_cents: number; case: { id: string; case_no: string; due_on: string; total_cash_cents: number } | null; structuring_alert_id: string | null };
export type ScentsxComplianceHomeRow = { party_id: string; name: string; kind: "customer" | "vendor"; kyc_status: "none" | "incomplete" | "complete"; missing: string[]; warnings: string[] };
export type ScentsxComplianceHome = {
  kpis: { customers_linked: number; vendors_linked: number; kyc_complete: number; kyc_incomplete: number; kyc_none: number; missing_aml: number; docs_expiring: number; open_8300_cases: number; days_to_closest_8300_due: number | null; fincen105_pending: number; sanctions_possible_matches: number };
  missing_by_doc_type: Array<{ doc_type: string; count: number }>;
  parties_with_missing: ScentsxComplianceHomeRow[];
};
export const getScentsxComplianceHome = () => apiRequest<ScentsxComplianceHome>("/api/v1/scentsx/compliance/home");
export const getScentsxCompliance = () => apiRequest<ScentsxComplianceDesk>("/api/v1/scentsx/compliance");
export const createScentsxCashPayer = (input: ScentsxPayerInput) =>
  apiRequest<{ payer: { id: string; identity_complete: boolean; missing: string[] } }>("/api/v1/scentsx/compliance/payers", { method: "POST", body: input });
export const updateScentsxCashPayer = (id: string, input: Partial<ScentsxPayerInput>) =>
  apiRequest<{ payer: { id: string; identity_complete: boolean; missing: string[] } }>(`/api/v1/scentsx/compliance/payers/${encodeURIComponent(id)}`, { method: "PATCH", body: input });
export const recordScentsxCashReceipt = (input: ScentsxReceiptInput) =>
  apiRequest<{ receipt: ScentsxReceiptResult }>("/api/v1/scentsx/compliance/receipts", { method: "POST", body: input });
export const voidScentsxCashReceipt = (id: string, reason: string) =>
  apiRequest<{ voided: boolean }>(`/api/v1/scentsx/compliance/receipts/${encodeURIComponent(id)}/void`, { method: "POST", body: { reason } });
export const markScentsxReceiptSuspicious = (id: string, reason: string) =>
  apiRequest<{ case: { id: string; case_no: string; due_on: string } }>(`/api/v1/scentsx/compliance/receipts/${encodeURIComponent(id)}/suspicious`, { method: "POST", body: { reason } });
export const markScentsx8300Filed = (id: string, bsa_confirmation: string, filed_copy_file_id?: string | null) =>
  apiRequest<{ filed: boolean }>(`/api/v1/scentsx/compliance/cases/${encodeURIComponent(id)}/filed`, { method: "POST", body: { bsa_confirmation, filed_copy_file_id } });
// SCENTSX B14 — a Mexico payer's signed FinCEN 105 declaration on a Form 8300 case.
export type ScentsxCmirInput = { crossed_on: string; port_of_entry: string; amount_declared_cents: number; currency: "USD" | "MXN"; signed_on: string; signed_declaration_file_id: string; fincen105_copy_file_id?: string | null; notes?: string | null };
export const addScentsxCmirDeclaration = (caseId: string, input: ScentsxCmirInput) =>
  apiRequest<{ id: string; declaration_no: string }>(`/api/v1/scentsx/compliance/cases/${encodeURIComponent(caseId)}/fincen105`, { method: "POST", body: input });
export const voidScentsxCmirDeclaration = (id: string, reason: string) =>
  apiRequest<{ voided: boolean }>(`/api/v1/scentsx/compliance/fincen105/${encodeURIComponent(id)}/void`, { method: "POST", body: { reason } });
export const markScentsx8300StatementSent = (id: string, sent_on: string) =>
  apiRequest<{ ok: boolean }>(`/api/v1/scentsx/compliance/cases/${encodeURIComponent(id)}/statement-sent`, { method: "POST", body: { sent_on } });
export const reviewScentsxStructuringAlert = (id: string, note: string) =>
  apiRequest<{ ok: boolean }>(`/api/v1/scentsx/compliance/alerts/${encodeURIComponent(id)}/review`, { method: "POST", body: { note } });
// SCENTSX B9b — OFAC screening, resale certificates, export proof
export type ScentsxSanctionsHit = { ent_num: number; name: string; program: string | null; sdn_type: string | null; score: number };
export type ScentsxScreening = { id: string; party_kind: string; screened_name: string; best_score: number; hits?: ScentsxSanctionsHit[]; result?: string; created_at: string; cleared_at?: string | null; clear_reason?: string | null; confirmed_match_at?: string | null };
export type ScentsxSanctionsDesk = { list: { id: string; source: string; source_url: string; published_on: string | null; sdn_rows: number; alt_rows: number; loaded_at: string } | null; open_matches: ScentsxScreening[]; recent: ScentsxScreening[] };
export const getScentsxSanctions = () => apiRequest<ScentsxSanctionsDesk>("/api/v1/scentsx/compliance/sanctions");
export const loadScentsxSanctionsList = () =>
  apiRequest<{ load: { load_id: string; new_load: boolean; names: number }; rescreen: { screened: number; possible_matches: number } }>("/api/v1/scentsx/compliance/sanctions/load", { method: "POST", body: {} });
export const clearScentsxScreening = (id: string, reason: string) => apiRequest<{ cleared: boolean }>(`/api/v1/scentsx/compliance/sanctions/${encodeURIComponent(id)}/clear`, { method: "POST", body: { reason } });
export const confirmScentsxMatch = (id: string) => apiRequest<{ confirmed: boolean }>(`/api/v1/scentsx/compliance/sanctions/${encodeURIComponent(id)}/confirm`, { method: "POST", body: {} });
export const addScentsxExportProof = (input: { sales_order_id: string; proof_kind: "broker_export_certification" | "foreign_import_papers" | "bill_of_lading_outside_us"; document_number?: string | null; crossed_on?: string | null; port?: string | null; file_id: string }) =>
  apiRequest<{ proof: { id: string } }>("/api/v1/scentsx/compliance/export-proofs", { method: "POST", body: input });
export const addScentsxResaleCertificate = (input: { contact_company_id: string; customer_id?: string | null; form_code?: "01-339" | "out_of_state" | "mexico_export_buyer"; purchaser_tax_number?: string | null; signed_on: string; file_id: string }) =>
  apiRequest<{ certificate: { id: string } }>("/api/v1/scentsx/compliance/resale-certificates", { method: "POST", body: input });
export const screenScentsxParty = (kind: "contact_company" | "customer" | "vendor" | "cash_payer", id: string) =>
  apiRequest<{ screening: { screening_id: string; result: string; best_score: number; hits: number } }>("/api/v1/scentsx/compliance/sanctions/screen", { method: "POST", body: { kind, id } });
export const getScentsxCustomerCompliance = (contactCompanyId: string) =>
  apiRequest<{ resale_certificate_on_file: boolean; sanctions: ScentsxPartyStatus | null; customer_id: string | null }>(`/api/v1/scentsx/customers/${encodeURIComponent(contactCompanyId)}/compliance`);
export type ScentsxTieOut = { as_of: string; account_id: string | null; subledger_cents: number; gl_cents: number; waiting_cents: number; waiting_moves: number; difference_cents: number; ties: boolean; zero_cost_moves: number };
export const getScentsxInventoryTieOut = () => apiRequest<{ tie_out: ScentsxTieOut }>("/api/v1/scentsx/inventory/tie-out");

export type ScentsxSubledgerTieRow = { key: string; label: string; account_id: string | null; account_number: string | null; account_name: string; gl_cents: number; subledger_cents: number; difference_cents: number; ties: boolean };
export type ScentsxSubledgerTieOut = { as_of: string; rows: ScentsxSubledgerTieRow[]; all_tie: boolean };
export const getScentsxSubledgerTieOut = () => apiRequest<{ tie_out: ScentsxSubledgerTieOut }>("/api/v1/scentsx/books/subledger-tieout");

// SCENTSX B12 — KYC profile, W-9 / W-8, pagarés
export type ScentsxKycStatus = "none" | "incomplete" | "complete";
export type ScentsxKycKind = "customer" | "vendor";
export type ScentsxKycProfile = {
  id: string; contact_company_id: string | null; perfume_vendor_id: string | null; residency: "us" | "mexico" | "other"; entity_kind: "individual" | "business";
  legal_name: string; dba_name: string | null; ein: string | null; ssn_itin_last4: string | null; sales_tax_permit_state: string | null; sales_tax_permit_number: string | null;
  sales_tax_permit_file_id: string | null; rfc: string | null; curp: string | null; regimen_fiscal: string | null; constancia_fiscal_file_id: string | null; ine_file_id: string | null;
  passport_number: string | null; passport_country: string | null; passport_expires_on: string | null; passport_file_id: string | null;
  visa_kind: "b1_b2" | "border_crossing_card" | "other" | null; visa_number: string | null; visa_expires_on: string | null; visa_file_id: string | null;
  contact_person: string | null; phone: string | null; email: string | null; address_line: string | null; city: string | null; state_region: string | null;
  postal_code: string | null; country: string | null; proof_of_address_file_id: string | null; notes: string | null; reviewed_at: string | null;
};
export type ScentsxTaxForm = { id: string; form_kind: "W-9" | "W-8BEN" | "W-8BEN-E" | "W-8ECI"; signed_on: string; expires_on: string | null; file_id: string; voided_at: string | null };
export type ScentsxPagare = { id: string; pagare_no: string; amount_cents: number; currency: "USD" | "MXN"; issued_on: string; due_on: string | null; status: string; suscriptor_name: string; aval_name: string | null; place_of_payment: string; signed_file_id: string };
// L.54 AML declarations
export type ScentsxAmlDecl = { id: string; contact_company_id: string | null; perfume_vendor_id: string | null; signed_by_name: string; signed_by_title: string | null; signed_on: string; expires_on: string; file_id: string; voided_at: string | null; voided_reason: string | null };
export type ScentsxAmlInput = { contact_company_id?: string | null; perfume_vendor_id?: string | null; signed_by_name: string; signed_by_title?: string | null; signed_on: string; expires_on?: string | null; file_id: string };
export const getScentsxAmlDeclarations = () => apiRequest<{ declarations: Array<ScentsxAmlDecl & { name: string; kind: string }> }>("/api/v1/scentsx/compliance/aml");
export const addScentsxAmlDeclaration = (input: ScentsxAmlInput) => apiRequest<{ id: string; expires_on: string }>("/api/v1/scentsx/compliance/aml", { method: "POST", body: input });
export const voidScentsxAmlDeclaration = (id: string, reason: string) => apiRequest<{ id: string; voided: boolean }>(`/api/v1/scentsx/compliance/aml/${encodeURIComponent(id)}/void`, { method: "POST", body: { reason } });

export type ScentsxPartyKyc = { profile: ScentsxKycProfile | null; tax_forms: ScentsxTaxForm[]; pagares: ScentsxPagare[]; aml_declarations: ScentsxAmlDecl[]; status: ScentsxKycStatus; missing: string[]; warnings: string[]; engine_id: string | null };
export type ScentsxKycDesk = {
  parties: Array<{ kind: ScentsxKycKind; party_id: string; name: string; engine_id: string; reviewed_at: string | null; status: ScentsxKycStatus; missing: string[]; warnings: string[] }>;
  counts: { complete: number; incomplete: number; none: number; expiring: number };
  pagares_held: Array<{ id: string; pagare_no: string; contact_company_id: string; customer_name: string; amount_cents: number; currency: string; issued_on: string; due_on: string | null }>;
};
const kycPath = (kind: ScentsxKycKind, id: string) => `/api/v1/scentsx/compliance/kyc/${kind}/${encodeURIComponent(id)}`;
export const getScentsxKycDesk = () => apiRequest<ScentsxKycDesk>("/api/v1/scentsx/compliance/kyc");
export const getScentsxPartyKyc = (kind: ScentsxKycKind, id: string) => apiRequest<ScentsxPartyKyc>(kycPath(kind, id));
export const saveScentsxPartyKyc = (kind: ScentsxKycKind, id: string, body: Partial<ScentsxKycProfile>) =>
  apiRequest<ScentsxPartyKyc>(kycPath(kind, id), { method: "PUT", body });
export const markScentsxKycReviewed = (kind: ScentsxKycKind, id: string) => apiRequest<ScentsxPartyKyc>(`${kycPath(kind, id)}/reviewed`, { method: "POST", body: {} });
export const addScentsxTaxForm = (kind: ScentsxKycKind, id: string, body: { form_kind: ScentsxTaxForm["form_kind"]; signed_on: string; file_id: string; expires_on?: string | null }) =>
  apiRequest<ScentsxPartyKyc>(`${kycPath(kind, id)}/tax-forms`, { method: "POST", body });
export const voidScentsxTaxForm = (formId: string, reason: string) =>
  apiRequest<{ voided: boolean }>(`/api/v1/scentsx/compliance/tax-forms/${encodeURIComponent(formId)}/void`, { method: "POST", body: { reason } });
export const addScentsxPagare = (body: { contact_company_id: string; amount_cents: number; currency: "USD" | "MXN"; issued_on: string; due_on?: string | null; place_of_payment: string; suscriptor_name: string; aval_name?: string | null; moratorio_rate_pct?: number | null; signed_file_id: string }) =>
  apiRequest<{ id: string; pagare_no: string }>("/api/v1/scentsx/compliance/pagares", { method: "POST", body });
export const closeScentsxPagare = (id: string, action: "return" | "void", note: string) =>
  apiRequest<{ id: string; status: string }>(`/api/v1/scentsx/compliance/pagares/${encodeURIComponent(id)}/${action}`, { method: "POST", body: { note } });

// SCENTSX B13 — Sales by Customer / Sales by Item (issued invoices, income lines)
export type ScentsxSalesRow = { key: string; name: string; last_sale_date: string | null; invoices: number; units: number; sales_cents: number; cost_cents: number | null; margin_cents: number | null; pct_of_sales: number };
export type ScentsxSalesReport = { from: string; to: string; by: "customer" | "item" | "brand"; currency: string | null; rows: ScentsxSalesRow[]; total: { invoices: number; units: number; sales_cents: number; cost_cents: number | null; margin_cents: number | null } };
export const getScentsxSalesReport = (by: "customer" | "item" | "brand", from: string, to: string, currency?: "USD" | "MXN") =>
  apiRequest<{ report: ScentsxSalesReport }>(`/api/v1/scentsx/reports/sales?by=${by}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${currency ? `&currency=${currency}` : ""}`);

// SCENTSX B13 — a TIO Perfumes vendor becomes ScentsX's vendor (A/P): canonical vendor create + scentsx.vendor_links
export const listScentsxVendorLinks = (deskId: string) => apiRequest<{ links: ScentsxLink[] }>(`/api/v1/scentsx/vendor-links?desk_id=${encodeURIComponent(deskId)}`);
export const linkScentsxVendor = (deskId: string, engineId: string) =>
  apiRequest<{ link: { id: string }; screening: { result: string } | null }>("/api/v1/scentsx/vendor-links", { method: "POST", body: { desk_id: deskId, engine_id: engineId } });
/** The canonical vendor create (mdata.vendors) for ScentsX's company — the same route every vendor goes through. */
export const createScentsxVendor = (companyId: string, name: string) =>
  apiRequest<{ id?: string; vendor?: { id: string } }>("/api/v1/mdata/vendors", { method: "POST", body: { operating_company_id: companyId, name, vendor_type: "Perfume supplier" } });
// SCENTSX item → Inventory / COGS accounts (migration 202617050100).
export type ScentsxItemAccountMap = {
  categories: Array<{ value: string; items: number }>;
  mappings: Array<{ id: string; scope: "category" | "item"; category: string | null; item_id: string | null; item: string | null; inventory_account_id: string | null;
    cogs_account_id: string | null; inventory_account: string | null; cogs_account: string | null; created_at: string }>;
  history: Array<{ id: string; scope: string; category: string | null; item: string | null; inventory_account: string | null; cogs_account: string | null; created_at: string;
    archived_at: string | null; created_by: string | null; archived_by: string | null }>;
  defaults: { inventory_asset?: string | null; cogs_goods?: string | null };
};
export const getScentsxItemAccounts = () => apiRequest<ScentsxItemAccountMap>("/api/v1/scentsx/item-accounts");
export const setScentsxCategoryAccounts = (category: string, b: { inventory_account_id: string | null; cogs_account_id: string | null }) =>
  apiRequest<{ changed: boolean }>("/api/v1/scentsx/item-accounts/category", { method: "PUT", body: { category, ...b } });
export const setScentsxItemAccounts = (itemId: string, b: { inventory_account_id: string | null; cogs_account_id: string | null }) =>
  apiRequest<{ changed: boolean }>(`/api/v1/scentsx/item-accounts/item/${encodeURIComponent(itemId)}`, { method: "PUT", body: b });
export const getScentsxItemPostingAccounts = (itemId: string) =>
  apiRequest<{ inventory_account_id: string | null; cogs_account_id: string | null; source: "item" | "category" | "role" }>(`/api/v1/scentsx/item-accounts/item/${encodeURIComponent(itemId)}`);

/* ---- Receivables (owner 2026-11-27 13:50 CT — CONTROL's Aging Balance Report / Customer Account Status / Invoice History) ---- */
/** credits = unapplied credit memos + unapplied payments (shown negative); total = buckets − credits = the A/R control account. */
export type ScentsxBuckets = { current: number; b1: number; b2: number; b3: number; credits?: number; total: number };
export type ScentsxAgingDays = { d1: number; d2: number; d3: number };
export type ScentsxAgingRow = ScentsxBuckets & { customer_id: string; customer: string; perfume_company_id: string | null; invoices: number; oldest_days: number };
export type ScentsxInvoicePayment = { payment_id: string; payment_no: string | null; date: string | null; method: string | null; reference: string | null; amount_cents: number;
  counted: boolean; voided: boolean; unapplied: boolean };
export type ScentsxArInvoice = { id: string; number: string | null; status: string; issue_date: string; due_date: string | null; days: number; total_cents: number;
  paid_cents: number; open_cents: number; bucket: "current" | "b1" | "b2" | "b3" | null; so_id: string | null; so_number: string | null; payments: ScentsxInvoicePayment[] };
export type ScentsxArPayment = { id: string; number: string | null; date: string; method: string; reference: string | null; amount_cents: number; applied_cents: number;
  unapplied_cents: number; voided_at: string | null; void_reason: string | null };
export type ScentsxCustomerAccount = { as_of: string; days: ScentsxAgingDays; operating_company_id: string;
  customer: { id: string; name: string; perfume_company_id: string | null; terms_days: number | null; credit_limit_cents: number | null };
  buckets: ScentsxBuckets; open_invoices: ScentsxArInvoice[]; invoices: ScentsxArInvoice[]; payments: ScentsxArPayment[] };
const agingQs = (asOf: string | undefined, d: ScentsxAgingDays) => new URLSearchParams({ ...(asOf ? { as_of: asOf } : {}), d1: String(d.d1), d2: String(d.d2), d3: String(d.d3) }).toString();
export const getScentsxAging = (asOf: string | undefined, d: ScentsxAgingDays) =>
  apiRequest<{ as_of: string; days: ScentsxAgingDays; totals: ScentsxBuckets; customers: ScentsxAgingRow[] }>(`/api/v1/scentsx/receivables/aging?${agingQs(asOf, d)}`);
export const getScentsxCustomerAccount = (customerId: string, asOf: string | undefined, d: ScentsxAgingDays) =>
  apiRequest<ScentsxCustomerAccount>(`/api/v1/scentsx/receivables/customers/${encodeURIComponent(customerId)}?${agingQs(asOf, d)}`);

/* ---- Sales returns (migration 202617080100 — CONTROL Returns) ---- */
export type ScentsxReturnReason = "damaged" | "wrong_item" | "not_ordered" | "overshipped" | "customer_changed_mind" | "billing_error" | "other";
export type ScentsxReturnable = {
  invoice: { id: string; number: string | null; status: string; customer_id: string; customer: string | null; issue_date: string; total_cents: number };
  lines: Array<{ so_line_id: string; line_no: number; item_id: string | null; description: string; unit_price_cents: number; billed: number; returned: number; can_return: number }>;
  returns: Array<{ id: string; return_no: string; return_date: string; reason: string; merchandise_cents: number; tax_cents: number; credit_memo_ids: string[] }>;
};
export type ScentsxReturnRow = { id: string; return_no: string; return_date: string; reason: string; merchandise_cents: number; tax_cents: number; invoice_id: string; invoice_no: string | null;
  customer_id: string; customer: string | null; units: number; restocked: number; credit_memo_ids: string[] };
export const getScentsxReturnable = (invoiceId: string) => apiRequest<ScentsxReturnable>(`/api/v1/scentsx/invoices/${encodeURIComponent(invoiceId)}/returnable`);
export const listScentsxReturns = () => apiRequest<{ returns: ScentsxReturnRow[] }>("/api/v1/scentsx/returns");
export const createScentsxReturn = (b: { invoice_id: string; return_date?: string; reason: ScentsxReturnReason; notes?: string | null;
  lines: Array<{ so_line_id: string; qty: number; restock: boolean; location_code?: string | null }> }) =>
  apiRequest<{ id: string; return_no: string; merchandise_cents: number; tax_cents: number; credit_memo_ids: string[] }>("/api/v1/scentsx/returns", { method: "POST", body: b });

/* ---- Invoice lookup + Shipper Export (L.62.2) ---- */
export type ScentsxInvoiceLookup = { id: string; number: string | null; customer: string | null; date: string; total_cents: number; tax_cents: number; status: string };
export const lookupScentsxInvoice = (number: string) =>
  apiRequest<{ invoices: ScentsxInvoiceLookup[] }>(`/api/v1/scentsx/invoices/lookup?number=${encodeURIComponent(number)}`);
export const listScentsxBankAccounts = () => apiRequest<{ banks: ScentsxBank[] }>("/api/v1/scentsx/bank-accounts");
export const shipperExportInvoice = (invoiceId: string, b: {
  bank_account_id: string; method: "check" | "ach" | "wire" | "card" | "cash"; reference?: string | null;
  file_id?: string | null; proof_kind?: string; document_number?: string | null; crossed_on?: string | null; port?: string | null; notes?: string | null;
}) => apiRequest<{ credit_memo_id: string; refund_id: string | null; applied_to_invoice: boolean; export_proof_id: string | null; tax_refunded_cents: number }>(
  `/api/v1/scentsx/invoices/${encodeURIComponent(invoiceId)}/shipper-export`, { method: "POST", body: b });

/** Purchase bills (migration 202617120100): a received perfume PO billed through the one bill writer + poster (GRNI -> A/P). */
export type ScentsxBillablePoLine = { po_line_id: string; line_no: number; item_id: string | null;
  /** Goods went into stock (false: no item, or Stock item? N) — only stocked lines bill against GRNI. */
  stocked: boolean; description: string; ordered: number; received: number;
  received_value_cents: number; billed: number; billed_received_value_cents: number; billed_value_cents: number; credited: number; credited_received_value_cents: number;
  credited_value_cents: number; to_bill: number; to_credit: number; unit_cost_cents: number };
export type ScentsxPoBill = { id: string; display_id: string | null; bill_number: string | null; bill_date: string; due_date: string | null; status: string;
  amount_cents: number; voided: boolean; units: number | null };
export const getScentsxPoBillable = (poId: string) =>
  apiRequest<{ lines: ScentsxBillablePoLine[]; bills: ScentsxPoBill[] }>(`/api/v1/scentsx/purchase-orders/${encodeURIComponent(poId)}/billable`);
export const billScentsxPurchaseOrder = (poId: string, b: { vendor_invoice_number: string; bill_date: string; due_date?: string | null; memo?: string | null;
  lines: Array<{ po_line_id: string; qty: number; unit_price_cents?: number; account_id?: string }>;
  charges: Array<{ account_id?: string; description: string; amount_cents: number; landed?: "freight_in" | "customs" }> }) =>
  apiRequest<{ bill_id: string; display_id: string | null; amount_cents: number; journal_entry_id: string | null; variance_cents: number;
    variance_journal_entry_id: string | null; units: number;
    landed?: { allocated_cents: number; capitalized_cents: number; expensed_cents: number; journal_entry_id: string | null } }>(`/api/v1/scentsx/purchase-orders/${encodeURIComponent(poId)}/bill`, { method: "POST", body: b });

/* ------------------------------------------------------------------ Sales inquiry (LEAD ROUND L.20 item 3, CONTROL parity) */
export type ScentsxInquiryFilter = { from: string; to: string; item_id?: string; customer_id?: string; invoice_id?: string };
const inquiryQs = (f: ScentsxInquiryFilter) =>
  Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
export type ScentsxSaleLine = { invoice_line_id: string; invoice_id: string; invoice: string | null; issue_date: string; customer_id: string | null; customer: string;
  item_id: string | null; item: string | null; description: string | null; qty: number; unit_price_cents: number; amount_cents: number };
export const getScentsxSalesLines = (f: ScentsxInquiryFilter) =>
  apiRequest<{ from: string; to: string; rows: ScentsxSaleLine[]; total: { lines: number; invoices: number; qty: number; amount_cents: number }; truncated: boolean }>(`/api/v1/scentsx/inquiry/sales-lines?${inquiryQs(f)}`);
export type ScentsxSaleInvoice = { invoice_id: string; invoice: string | null; issue_date: string; customer_id: string | null; customer: string; status: string;
  lines: number; units: number; sales_cents: number; tax_cents: number; total_cents: number };
export const getScentsxSalesInvoices = (f: ScentsxInquiryFilter) =>
  apiRequest<{ from: string; to: string; rows: ScentsxSaleInvoice[]; total: { invoices: number; units: number; sales_cents: number; tax_cents: number; total_cents: number }; truncated: boolean }>(`/api/v1/scentsx/inquiry/sales-invoices?${inquiryQs(f)}`);
export const getScentsxInquiryCustomers = () => apiRequest<{ customers: Array<{ customer_id: string; customer: string; invoices: number }> }>("/api/v1/scentsx/inquiry/customers");
export const scentsxInquiryXlsxPath = (kind: "sales-lines" | "sales-invoices", f: ScentsxInquiryFilter) => `/api/v1/scentsx/inquiry/${kind}/export.xlsx?${inquiryQs(f)}`;
export type ScentsxPaymentRow = { payment_id: string; number: string | null; date: string; method: string; reference: string | null; customer_id: string | null; customer: string; amount_cents: number; applied_cents: number; unapplied_cents: number };
export const getScentsxPaymentsList = (from: string, to: string) =>
  apiRequest<{ from: string; to: string; rows: ScentsxPaymentRow[]; total: { payments: number; amount_cents: number; applied_cents: number }; truncated: boolean }>(`/api/v1/scentsx/inquiry/payments?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);

/** Payables — A/P aging by vendor + vendor account (read only; bills are paid / voided through /api/v1/accounting/bills/:id/pay | void). */
/** credits = unapplied vendor credits (shown negative); total = open bills − credits = the A/P control account. */
export type ScentsxApBuckets = { current: number; d1_30: number; d31_60: number; d61_90: number; d90_plus: number; credits?: number; total: number };
export type ScentsxApAgingRow = ScentsxApBuckets & { vendor_id: string | null; vendor: string; perfume_vendor_id: string | null; bills: number; oldest_past_due: number };
export type ScentsxApOpenBill = { id: string; display_id: string | null; bill_number: string | null; vendor_id: string | null; bill_date: string; due_date: string;
  past_due: number; amount_cents: number; settled_cents: number; open_cents: number; bucket: keyof Omit<ScentsxApBuckets, "total" | "credits">; purchase_order_id: string | null; po_number: string | null };
export type ScentsxApBill = { id: string; display_id: string | null; bill_number: string | null; bill_date: string; due_date: string; status: string; amount_cents: number;
  voided: boolean; po_number: string | null; purchase_order_id: string | null };
export type ScentsxApPayment = { id: string; date: string; method: string; check_number: string | null; reference_number: string | null; amount_cents: number;
  bill_id: string; bill: string | null; paid_from: string | null; voided: boolean };
export type ScentsxBank = { id: string; name: string; account_type: string; account_number: string | null };
export type ScentsxVendorAccount = { as_of: string; operating_company_id: string; vendor: { id: string; name: string; perfume_vendor_id: string | null; perfume_vendor: string | null };
  buckets: ScentsxApBuckets; open_bills: ScentsxApOpenBill[]; bills: ScentsxApBill[]; payments: ScentsxApPayment[]; credits: ScentsxApCredit[]; bank_accounts: ScentsxBank[];
  /** ROUND L.31 M6 — supplier deposits on 1310 for this vendor: paid, used on bills, still available. */
  deposits?: { account_id: string | null; paid_cents: number; used_cents: number; available_cents: number } };
export type ScentsxApCredit = { id: string; display_id: string; issue_date: string; status: string; notes: string | null; amount_cents: number; applied_cents: number; unapplied_cents: number; journal_entry_id?: string | null };
export const getScentsxPayablesAging = (asOf: string) =>
  apiRequest<{ as_of: string; operating_company_id: string; totals: ScentsxApBuckets; vendors: ScentsxApAgingRow[] }>(`/api/v1/scentsx/payables/aging?as_of=${encodeURIComponent(asOf)}`);
export const getScentsxVendorAccount = (vendorId: string, asOf: string) =>
  apiRequest<ScentsxVendorAccount>(`/api/v1/scentsx/payables/vendors/${encodeURIComponent(vendorId)}?as_of=${encodeURIComponent(asOf)}`);
export const creditScentsxVendorReturn = (poId: string, b: { credit_date: string; notes?: string | null; lines: Array<{ po_line_id: string; qty: number }> }) =>
  apiRequest<{ vendor_credit_id: string; display_id: string; amount_cents: number; variance_cents: number; units: number }>(`/api/v1/scentsx/purchase-orders/${encodeURIComponent(poId)}/vendor-credit`, { method: "POST", body: b });

/* M21 Items → books: each item's ScentsX accounts + its Products & Services row; bulk "Make ScentsX item". */
export type ScentsxItemBooksFilter = { q?: string; category?: string; conc?: string; linked?: "yes" | "no" };
export type ScentsxItemBookRow = { id: string; display_name: string; category: string | null; conc: string | null; accounts_from: "item" | "category" | "role";
  inventory_account: string | null; cogs_account: string | null; catalog_item_id: string | null; catalog_item_name: string | null };
export type ScentsxItemBooks = { total: number; linked: number; account_drift?: number; limit: number; offset: number; income_accounts: Array<{ number: string; name: string }>; rows: ScentsxItemBookRow[] };
const qs = (o: Record<string, string | number | undefined>) => Object.entries(o).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join("&");
export const getScentsxItemBooks = (f: ScentsxItemBooksFilter & { limit?: number; offset?: number }) =>
  apiRequest<ScentsxItemBooks>(`/api/v1/scentsx/item-books?${qs(f as Record<string, string | number | undefined>)}`);
export type ScentsxMakeItemsResult = { created: number; already_linked: number; not_stock_items: number; remaining: number | null; made: Array<{ perfume_item_id: string; catalog_item_id: string; item_name: string }> };
export const makeScentsxItems = (b: { item_ids: string[] } | { filter: ScentsxItemBooksFilter; max?: number }) =>
  apiRequest<ScentsxMakeItemsResult>("/api/v1/scentsx/item-books/make-items", { method: "POST", body: b });
/** Brings up to 500 ScentsX products whose expense account no longer matches the item's COGS account in line (audit row each). */
export const syncScentsxItemAccounts = (max = 500) =>
  apiRequest<{ updated: number; remaining: number }>("/api/v1/scentsx/item-books/sync-accounts", { method: "POST", body: { max } });

// ROUND L.31 M8 — the day's posted transactions (read only, from the books) + end-of-shift drawer count (over / short via the JE writer).
export type ScentsxDailyEntry = { journal_entry_id: string; source_transaction_type: string | null; source_transaction_id: string | null; memo: string | null; amount_cents: number };
export type ScentsxDailyReport = { date: string; entries: ScentsxDailyEntry[]; by_type: Array<{ type: string; count: number; amount_cents: number }>;
  totals: { entries: number; sales_cents: number; cash_in_cents: number; cash_out_cents: number } };
export const getScentsxDailyReport = (date: string) => apiRequest<ScentsxDailyReport>(`/api/v1/scentsx/daily-report?date=${encodeURIComponent(date)}`);
export type ScentsxDrawerCount = { date: string; register: { bank_account_id: string; name: string }; counted_cents: number; book_cents: number; variance_cents: number;
  direction: "over" | "short" | "exact"; journal_entry_id: string | null };
export const postScentsxDrawerCount = (b: { date: string; counted_cents: number; bank_account_id?: string; memo?: string }) =>
  apiRequest<ScentsxDrawerCount>("/api/v1/scentsx/drawer-count", { method: "POST", body: b });

// L.60.1 — Budgets (QBO Advanced parity)
export type ScentsxBudgetHeader = { id: string; fiscal_year: number; name: string; description: string | null; voided_at: string | null; created_at: string };
export type ScentsxBudgetLine = { id: string; budget_id: string; account_id: string; account_number: string; account_name: string; account_type: string; month: number; amount_cents: number; note: string | null };
export type ScentsxBudget = { header: ScentsxBudgetHeader; lines: ScentsxBudgetLine[] };
export type ScentsxBudgetVsActualRow = { account_id: string; account_number: string; account_name: string; account_type: string; budget_by_month: number[]; actual_by_month: number[]; variance_by_month: number[]; budget_ytd: number; actual_ytd: number; variance_ytd: number; variance_pct: number | null };
export type ScentsxBudgetVsActual = { budget_id: string; fiscal_year: number; name: string; as_of: string; rows: ScentsxBudgetVsActualRow[] };
export const listScentsxBudgets = () => apiRequest<{ budgets: ScentsxBudgetHeader[] }>("/api/v1/scentsx/budgets");
export const createScentsxBudget = (b: { fiscal_year: number; name: string; description?: string | null }) =>
  apiRequest<{ id: string }>("/api/v1/scentsx/budgets", { method: "POST", body: b });
export const getScentsxBudget = (id: string) => apiRequest<{ budget: ScentsxBudget }>(`/api/v1/scentsx/budgets/${id}`);
export const setScentsxBudgetLines = (id: string, lines: { account_id: string; month: number; amount_cents: number; note?: string | null }[]) =>
  apiRequest<{ ok: boolean }>(`/api/v1/scentsx/budgets/${id}/lines`, { method: "POST", body: { lines } });
export const voidScentsxBudget = (id: string, reason: string) =>
  apiRequest<{ ok: boolean }>(`/api/v1/scentsx/budgets/${id}/void`, { method: "POST", body: { reason } });
export const copyScentsxBudgetFromActuals = (id: string, source_year?: number) =>
  apiRequest<{ copied: number }>(`/api/v1/scentsx/budgets/${id}/copy-from-actuals`, { method: "POST", body: source_year !== undefined ? { source_year } : {} });
export const spreadScentsxBudgetEvenly = (id: string, account_id: string, annual_cents: number) =>
  apiRequest<{ ok: boolean }>(`/api/v1/scentsx/budgets/${id}/spread-evenly`, { method: "POST", body: { account_id, annual_cents } });
export const getScentsxBudgetVsActual = (id: string) => apiRequest<{ report: ScentsxBudgetVsActual }>(`/api/v1/scentsx/budgets/${id}/vs-actual`);
export type ScentsxBudgetYtdKpi = { budget_id: string; fiscal_year: number; budget_name: string; budget_ytd_cents: number; actual_ytd_cents: number; variance_ytd_cents: number; variance_pct: number | null };
export const getScentsxBudgetYtdKpi = () => apiRequest<{ kpi: ScentsxBudgetYtdKpi | null }>("/api/v1/scentsx/budgets/ytd-kpi");
/** Budget vs Actual workbook: fetched from the API host with the session cookie, then saved (a bare href would hit the app host). */
export async function downloadScentsxBudgetVsActualXlsx(id: string) {
  const res = await fetch(resolveApiUrl(`/api/v1/scentsx/budgets/${encodeURIComponent(id)}/vs-actual.xlsx`), { credentials: "include" });
  if (!res.ok) throw new Error(`Export failed (${res.status})`);
  const blob = await res.blob();
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "ScentsX Budget vs Actual.xlsx";
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
  document.body.appendChild(a); a.click();
  window.setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60_000);
}

/** Add Texas sales tax (8.25% of the subtotal) to a ScentsX invoice not yet posted; refused with a resale certificate on file. */
export const addScentsxTexasSalesTax = (invoiceId: string) =>
  apiRequest<{ invoice_id: string; tax_cents: number; rate: string; subtotal_cents: number }>(`/api/v1/scentsx/invoices/${encodeURIComponent(invoiceId)}/add-texas-sales-tax`, { method: "POST", body: {} });

/** L.62.0 — receive inventory from the vendor's invoice, no PO: stock in at the invoice cost + the bill (A/P) with the vendor's number. */
export const receiveScentsxVendorInvoice = (b: {
  vendor_id: string; vendor_invoice_number: string; invoice_date: string; due_date?: string | null; location_code: string; memo?: string | null;
  lines: Array<{ item_id: string; qty: number; unit_cost_cents: number; lot_code?: string | null }>;
  charges: Array<{ description: string; amount_cents: number; landed?: "freight_in" | "customs"; account_id?: string }>;
}) => apiRequest<{ purchase_order_id: string; purchase_number: string; units: number; lines: number; bill: { bill_id: string; display_id: string | null; amount_cents: number } }>(
  "/api/v1/scentsx/receive-vendor-invoice", { method: "POST", body: b });

/** L.67.1 — create a purchase order with lines atomically. Backend resolves costs; returns needs_approval when total ≥ approval threshold. */
export const createPerfumePurchaseOrder = (b: { vendor_id: string; location_code?: string | null; order_date: string; expected_by?: string | null; notes?: string | null; lines?: Array<{ item_id: string; qty: number; unit_cost_cents: number }> }) =>
  apiRequest<{ id: string; number: string; needs_approval: boolean }>("/api/v1/perfume/purchase-orders", { method: "POST", body: b });

/** L.66.6 — add one line to an existing PO. */
export const addPerfumePurchaseLine = (poId: string, b: { item_id: string; qty: number; unit_cost_cents: number }) =>
  apiRequest<{ id: string }>(`/api/v1/perfume/purchase-orders/${encodeURIComponent(poId)}/lines`, { method: "POST", body: b });

/** L.67.1 — prefill cost for a PO line before saving. Priority: inventory last cost → vendor list price. */
export const getPerfumePOLineCost = (item_id: string, vendor_id: string) =>
  apiRequest<{ unit_cost_cents: number | null; source: string | null }>(`/api/v1/perfume/purchase-orders/line-cost?item_id=${encodeURIComponent(item_id)}&vendor_id=${encodeURIComponent(vendor_id)}`);

/** L.62.1 — POS store sale line. */
export interface StoreSaleLine { item_id: string; qty: number; unit_price_cents: number; price_override_reason?: string }

/** L.62.1 — result returned from POST /api/v1/scentsx/store-sale. */
export interface StoreSaleResult {
  order_id: string; order_number: string;
  invoice_id: string; invoice_display_id: string;
  total_cents: number; tax_cents: number; tax_reason: string; change_cents: number;
}

/** L.62.1 — post a POS store sale (order → ship → invoice(retail) → payment). Walk-in if no contact_company_id. */
export const postStoreSale = (b: {
  lines: StoreSaleLine[];
  location_code?: string | null;
  for_export?: boolean | null;
  payment: { method: "cash" | "card" | "zelle" | "check" | "other"; bank_account_id: string; amount_cents: number; reference?: string | null };
  contact_company_id?: string | null;
  walk_in_name?: string | null;
}) => apiRequest<{ ok: true; result: StoreSaleResult }>("/api/v1/scentsx/store-sale", { method: "POST", body: b });

/** The store price of an item (customer's price level, else the Retail level — never the supplier cost). null = no cost on file. */
export const getStoreSalePrice = (itemId: string, qty: number, companyId?: string | null) =>
  apiRequest<{ price: { cents: number; level: string; tax_exempt: boolean } | null }>(
    `/api/v1/scentsx/store-sale/price?item_id=${encodeURIComponent(itemId)}&qty=${qty}${companyId ? `&company_id=${encodeURIComponent(companyId)}` : ""}`);
/** The sales tax the invoice will charge at this store for this customer (the same taxDecision the invoice engine runs). */
export interface StoreSaleTax { taxable: boolean; reason: string; rate_bps: number; jurisdiction: string | null; location_code: string | null;
  /** Duty-free store (Hidalgo, Laredo): the sale must name For export / Stays in the USA before it rings up. */
  duty_free: boolean; needs_export_choice: boolean }
export const getStoreSaleTax = (locationCode: string, companyId?: string | null, forExport?: boolean | null) =>
  apiRequest<{ tax: StoreSaleTax }>(
    `/api/v1/scentsx/store-sale/tax?location_code=${encodeURIComponent(locationCode)}${companyId ? `&company_id=${encodeURIComponent(companyId)}` : ""}${forExport == null ? "" : `&for_export=${forExport}`}`);
/** Direct invoice (owner 2026-11-30 11:11 CT): no sales order on screen — the server runs order → ship (stock out + COGS) → invoice →
 *  post in one transaction, the invoice left open on A/R. */
export type DirectInvoiceInput = { contact_company_id: string; location_code: string; channel: "wholesale" | "retail"; for_export?: boolean | null;
  payment_terms_id?: string | null; memo?: string | null; lines: Array<{ item_id: string; qty: number; unit_price_cents: number; price_override_reason?: string }> };
export type DirectInvoiceResult = { invoice_id: string; invoice_display_id: string | null; order_id: string; order_number: string; total_cents: number; tax_cents: number; tax_reason: string };
export const createScentsxDirectInvoice = (b: DirectInvoiceInput) =>
  apiRequest<{ invoice: DirectInvoiceResult }>("/api/v1/scentsx/invoices/direct", { method: "POST", body: b });
/** L.64.1 — type aliases so StoreSalePanel can reference the LEAD-defined shapes. */
export type StoreSalePriceResult = { price: { cents: number; level: string; tax_exempt: boolean } | null };
export type StoreSaleTaxResult = StoreSaleTax;

/* ---------------------------------------------------------------- Bills (owner 2026-11-29 22:52 CT) — scentsx/bills.service.ts */
export type ScentsxBillStatusFilter = "all" | "open" | "overdue" | "paid" | "voided";
export type ScentsxBillRow = {
  id: string; display_id: string | null; bill_number: string | null; vendor_id: string | null; vendor: string | null; perfume_vendor_id: string | null;
  bill_date: string; due_date: string; days_past_due: number; amount_cents: number; paid_cents: number; open_cents: number;
  status: "open" | "partial" | "paid" | "voided"; overdue: boolean; purchase_order_id: string | null; po_number: string | null; memo: string | null;
};
export type ScentsxBillList = { rows: ScentsxBillRow[]; truncated: boolean;
  counts: { all: number; open: number; overdue: number; paid: number; voided: number };
  totals: { amount_cents: number; open_cents: number; overdue_cents: number } };
export type ScentsxBillDetail = {
  bill: ScentsxBillRow & { voided_reason: string | null };
  lines: Array<{ id: string; line_sequence: number; description: string | null; account_id: string | null; account_number: string | null; account_name: string | null;
    amount_cents: number; quantity: number | null; rate_cents: number | null; item_id: string | null }>;
  payments: Array<{ id: string; date: string; method: string | null; check_number: string | null; reference_number: string | null; amount_cents: number;
    bank_account_id: string | null; paid_from: string | null; voided: boolean; void_reason: string | null }>;
  credits: Array<{ id: string; vendor_credit_id: string; display_id: string | null; applied_cents: number; applied_at: string }>;
  journal: Array<{ id: string; entry_date: string; memo: string | null; status: string; kind: "bill" | "payment";
    lines: Array<{ journal_entry_id: string; line_sequence: number; account_id: string | null; account_number: string | null; account_name: string | null; debit_cents: number; credit_cents: number; description: string | null }> }>;
};
export const listScentsxBills = (f: { status?: ScentsxBillStatusFilter; vendor_ids?: string[]; from?: string; to?: string; search?: string }) => {
  const q = new URLSearchParams();
  if (f.status) q.set("status", f.status);
  if (f.vendor_ids?.length) q.set("vendor_ids", f.vendor_ids.join(","));
  if (f.from) q.set("from", f.from);
  if (f.to) q.set("to", f.to);
  if (f.search?.trim()) q.set("search", f.search.trim());
  return apiRequest<ScentsxBillList>(`/api/v1/scentsx/bills?${q.toString()}`);
};
export const getScentsxBill = (id: string) => apiRequest<ScentsxBillDetail>(`/api/v1/scentsx/bills/${encodeURIComponent(id)}`);
export const listScentsxBillVendors = () => apiRequest<{ vendors: Array<{ id: string; name: string; perfume_vendor_id: string | null }> }>("/api/v1/scentsx/bill-vendors");
export const listScentsxBillAccounts = () =>
  apiRequest<{ accounts: Array<{ id: string; account_number: string | null; account_name: string; account_type: string | null }> }>("/api/v1/scentsx/bill-accounts");

/* ---------------------------------------------------------------- A/R Invoices (L.70.1) — scentsx/invoices.service.ts */
export type ScentsxInvoiceStatusFilter = "all" | "open" | "overdue" | "paid" | "voided";
export type ScentsxInvoiceRow = {
  id: string; display_id: string | null; customer_id: string | null; customer: string | null; perfume_company_id: string | null;
  issue_date: string; due_date: string | null; days_overdue: number; total_cents: number; paid_cents: number; open_cents: number;
  status: "open" | "partial" | "paid" | "voided"; overdue: boolean; so_id: string | null; so_number: string | null; memo: string | null;
};
export type ScentsxInvoiceList = { rows: ScentsxInvoiceRow[]; truncated: boolean;
  counts: { all: number; open: number; overdue: number; paid: number; voided: number };
  totals: { total_cents: number; open_cents: number; overdue_cents: number } };
export type ScentsxInvoiceDetail = {
  invoice: ScentsxInvoiceRow & { void_reason: string | null };
  lines: Array<{ id: string; display_order: number; description: string | null; account_id: string | null;
    income_account_number: string | null; income_account_name: string | null;
    amount_cents: number; quantity: number | null; unit_amount_cents: number | null; item_id: string | null }>;
  payments: Array<{ id: string; payment_display_id: string | null; payment_date: string | null; method: string | null;
    reference: string | null; amount_cents: number; deposited_to_account_name: string | null; voided: boolean }>;
  credits: Array<{ id: string; credit_memo_id: string; display_id: string | null; applied_cents: number; applied_at: string }>;
  journal: Array<{ id: string; entry_date: string; memo: string | null; status: string; kind: "invoice" | "payment";
    lines: Array<{ journal_entry_id: string; line_sequence: number; account_id: string | null; account_number: string | null; account_name: string | null; debit_cents: number; credit_cents: number; description: string | null }> }>;
};
export const listScentsxInvoices = (f: { status?: ScentsxInvoiceStatusFilter; customer_ids?: string[]; from?: string; to?: string; search?: string }) => {
  const q = new URLSearchParams();
  if (f.status) q.set("status", f.status);
  (f.customer_ids ?? []).forEach((id) => q.append("customer_ids[]", id));
  if (f.from) q.set("from", f.from);
  if (f.to) q.set("to", f.to);
  if (f.search?.trim()) q.set("search", f.search.trim());
  return apiRequest<ScentsxInvoiceList>(`/api/v1/scentsx/invoices?${q.toString()}`);
};
export const getScentsxInvoiceDetail = (id: string) => apiRequest<ScentsxInvoiceDetail>(`/api/v1/scentsx/invoices/${encodeURIComponent(id)}`);
export const listScentsxInvoiceCustomers = () => apiRequest<{ customers: Array<{ id: string; name: string; perfume_company_id: string | null }> }>("/api/v1/scentsx/invoice-customers");

// L.68.2: payment methods catalog CRUD (catalogs.payment_methods, ScentsX-scoped via /api/v1/perfume/payment-methods).
export type PaymentMethodCatalogRow = { id: string; code: string; display_name: string; sort_order: number; is_active: boolean; voided_at: string | null };
export const listPerfumePaymentMethods = () => apiRequest<{ methods: PaymentMethodCatalogRow[] }>("/api/v1/perfume/payment-methods");
export const addPerfumePaymentMethod = (b: { name: string; sort_order?: number }) =>
  apiRequest<{ id: string }>("/api/v1/perfume/payment-methods", { method: "POST", body: b });
export const updatePerfumePaymentMethod = (id: string, b: { name?: string; sort_order?: number; is_active?: boolean }) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/payment-methods/${id}`, { method: "PATCH", body: b });
export const archivePerfumePaymentMethod = (id: string) =>
  apiRequest<{ ok: true }>(`/api/v1/perfume/payment-methods/${id}/archive`, { method: "POST" });
export const reorderPerfumePaymentMethods = (items: Array<{ id: string; sort_order: number }>) =>
  apiRequest<{ ok: true }>("/api/v1/perfume/payment-methods/reorder", { method: "PATCH", body: { items } });

/** One ScentsX journal entry (scentsx/journal-entries.service.ts): lines, void / reversal state, source documents → perfume pages. */
export type ScentsxJournalEntryPage = {
  entry: { id: string; entry_date: string; memo: string | null; status: string; source: string | null; created_at: string; created_by: string | null;
    voided: boolean; void_reason: string | null; reversed_by_je_id: string | null; reverses_je_id: string | null; debit_cents: number; credit_cents: number; balanced: boolean };
  lines: Array<{ line_sequence: number; account_id: string | null; account_number: string | null; account_name: string | null; debit_cents: number; credit_cents: number;
    description: string | null; source_transaction_type: string | null; source_transaction_id: string | null }>;
  sources: Array<{ type: string; id: string; label: string; path: string | null }>;
};
export const getScentsxJournalEntry = (id: string) => apiRequest<ScentsxJournalEntryPage>(`/api/v1/scentsx/journal-entries/${encodeURIComponent(id)}`);
