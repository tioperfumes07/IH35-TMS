/**
 * Shipper Export panel — L.62.2 (owner 2026-11-29 14:59 CT).
 * Walk-in customer exports purchased goods (USMCA exempt from TX sales tax).
 * Flow: look up invoice → show tax amount → pick bank/method → post credit memo + refund.
 * Uses existing credit memo + refund engines. No new tables (CC-2 migration ban).
 */
import { useState, useId } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { lookupScentsxInvoice, listScentsxBankAccounts, shipperExportInvoice, type ScentsxInvoiceLookup, type ScentsxBank } from "../../api/scentsx";
import { money, usDate, DASH, ctl } from "./perfumeDocParts";
import { SelectCombobox } from "../../components/Combobox";
import { tr } from "./perfumeI18n";
import { ParityTable } from "../../components/parity/ParityTable";
import { DatePicker } from "../../components/forms/DatePicker";
import { ListErrorState } from "../../components/ListErrorState";
import { downloadPerfumeFile } from "../../api/perfume";
import { getScentsxCompany } from "../../api/scentsx";
import { getScentsxShipperExports, scentsxShipperExportsXlsxPath, scentsxShipperManifestPdfPath, type ShipperExportRow } from "../../api/sales-tax";
import { openPrintableDocument } from "../../lib/openPrintableDocument";
import { useOpenDoc } from "./perfumeDocParts";

const METHODS = [
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "check", label: "Check" },
  { value: "ach", label: "ACH" },
  { value: "wire", label: "Wire" },
];

type Method = "check" | "ach" | "wire" | "card" | "cash";

function HeaderBar() {
  const now = new Date();
  const dateStr = now.toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "2-digit", day: "2-digit", year: "2-digit" });
  const timeStr = now.toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return (
    <div className="rounded-t-[3px] bg-[#1B2333] px-3 py-2 text-xs font-mono text-white" data-testid="shipper-header">
      <div className="flex items-center justify-between">
        <span className="font-semibold">{tr("scentsx.company", "TIO PERFUMES LLC.")}</span>
        <span>{tr("scentsx.ctrl.date_label", "Date :")} {dateStr} {" "} {tr("scentsx.ctrl.time_label", "Time :")} {timeStr}</span>
      </div>
      <div className="mt-1 text-center font-semibold uppercase tracking-widest">{tr("scentsx.shipper.header_title", "SHIPPER EXPORT — TAX REFUND")}</div>
    </div>
  );
}

function ShipperExportEntry({ onPosted }: { onPosted: () => void }) {
  const { pushToast } = useToast();
  const ticketInputId = useId();
  const bankInputId = useId();
  const refInputId = useId();

  const [ticketSearch, setTicketSearch] = useState("");
  const [selected, setSelected] = useState<ScentsxInvoiceLookup | null>(null);
  const [bankId, setBankId] = useState("");
  const [method, setMethod] = useState<Method>("cash");
  const [reference, setReference] = useState("");
  const [done, setDone] = useState<{ credit_memo_id: string; refund_id: string | null; applied_to_invoice: boolean; tax_refunded_cents: number } | null>(null);

  const lookup = useQuery({
    queryKey: ["scentsx", "invoice-lookup", ticketSearch],
    queryFn: () => lookupScentsxInvoice(ticketSearch),
    enabled: ticketSearch.trim().length >= 2,
    staleTime: 10_000,
  });

  const banks = useQuery({
    queryKey: ["scentsx", "bank-accounts"],
    queryFn: listScentsxBankAccounts,
    staleTime: 60_000,
  });

  const submit = useMutation({
    mutationFn: () => {
      if (!selected || !bankId) throw new Error("Invoice and bank account required.");
      return shipperExportInvoice(selected.id, { bank_account_id: bankId, method, reference: reference || null });
    },
    onSuccess: (r) => {
      setDone(r);
      onPosted();
      pushToast(`Shipper export posted — tax refunded ${money(r.tax_refunded_cents)}`, "success");
    },
    onError: (e) => pushToast(userFacingApiError(e, "Export not posted"), "error"),
  });

  if (done) {
    return (
      <div className="rounded-[3px] border border-[#E5E7EB] bg-white" data-testid="shipper-export-done">
        <HeaderBar />
        <div className="space-y-3 p-4">
          <div className="text-xs font-semibold text-[#16A34A]" data-testid="shipper-export-success">{tr("scentsx.shipper.posted", "Shipper export posted")}</div>
          <div className="bg-[#ECFDF5] p-3 text-xs" data-testid="shipper-export-summary">
            <div className="grid grid-cols-2 gap-1">
              <span className="text-[#5B6B82]">{done.applied_to_invoice ? tr("scentsx.shipper.tax_credited", "Tax credited to the open invoice") : tr("scentsx.shipper.tax_refunded", "Tax refunded")}</span>
              <span className="font-mono font-semibold text-[#16A34A]" data-testid="shipper-export-tax-amount">{money(done.tax_refunded_cents)}</span>
              <span className="text-[#5B6B82]">{tr("scentsx.shipper.invoice_label", "Invoice")}</span>
              <span className="font-semibold">{selected?.number ?? DASH}</span>
              <span className="text-[#5B6B82]">{tr("scentsx.shipper.customer_label", "Customer")}</span>
              <span>{selected?.customer ?? "Walk-in"}</span>
            </div>
            <p className="mt-2 text-[#5B6B82]">{tr("scentsx.shipper.acct_2100_note", "Account 2100 (Sales Tax Payable) returned to zero for this invoice.")}</p>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" className="h-[34px] px-4 text-xs" data-testid="shipper-export-print-manifest"
              onClick={() => void downloadPerfumeFile(scentsxShipperManifestPdfPath(done.credit_memo_id), "Shipper export manifest.pdf").catch((e) => pushToast(userFacingApiError(e, "Manifest not made"), "error"))}>
              {tr("scentsx.shipper.print_manifest", "Print manifest for the customer")}
            </Button>
            <Button type="button" variant="primary" className="h-[34px] px-4 text-xs" onClick={() => { setDone(null); setSelected(null); setTicketSearch(""); setBankId(""); setReference(""); }}>
              {tr("scentsx.shipper.new_export", "New export")}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const bankList: ScentsxBank[] = banks.data?.banks ?? [];

  return (
    <div className="rounded-[3px] border border-[#E5E7EB] bg-white" data-testid="shipper-export-panel">
      <HeaderBar />
      <div className="space-y-4 p-4">

        {/* Ticket No. */}
        <div className="space-y-1">
          <label htmlFor={ticketInputId} className="block text-xs font-medium text-[#1F2A44]">{tr("scentsx.ctrl.returns.ticket_no", "Ticket No.")}</label>
          <div className="flex items-center gap-2">
            <input
              id={ticketInputId}
              type="text"
              className={`${ctl} w-[200px] font-mono uppercase`}
              placeholder={tr("scentsx.ctrl.returns.ticket_placeholder", "INV-2026-…")}
              value={ticketSearch}
              onChange={(e) => { setTicketSearch(e.target.value); setSelected(null); }}
              data-testid="shipper-export-ticket-input"
              autoFocus
            />
            {selected ? <span className="text-xs text-[#16A34A] font-semibold">{tr("scentsx.ctrl.returns.loaded", "✓ Loaded")}</span> : null}
          </div>
          {!selected && (lookup.data?.invoices?.length ?? 0) > 0 ? (
            <ul className="mt-1 max-h-48 w-[460px] overflow-auto rounded-[3px] border border-[#C6D1DC] bg-white shadow text-xs" data-testid="shipper-export-results">
              {lookup.data!.invoices.map((inv) => (
                <li key={inv.id}>
                  <button
                    type="button"
                    className="block w-full px-3 py-1.5 text-left hover:bg-[#EEF2F6]"
                    onClick={() => { setSelected(inv); setTicketSearch(inv.number ?? ""); }}
                    data-testid={`shipper-export-pick-${inv.id}`}
                  >
                    <span className="font-mono font-semibold">{inv.number}</span>
                    <span className="ml-3 text-[#5B6B82]">{inv.customer ?? "Walk-in"}</span>
                    <span className="ml-3">{inv.date ? usDate(inv.date) : DASH}</span>
                    <span className="ml-3 font-semibold">{money(inv.total_cents)}</span>
                    {inv.tax_cents > 0
                      ? <span className="ml-2 rounded-sm bg-[#FEF9C3] px-1 text-[#854D0E]">{tr("scentsx.ctrl.returns.tax_label", "tax")} {money(inv.tax_cents)}</span>
                      : <span className="ml-2 text-[#9CA3AF]">{tr("scentsx.shipper.no_tax", "no tax")}</span>}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {!selected && lookup.isSuccess && (lookup.data?.invoices?.length ?? 0) === 0 && ticketSearch.trim().length >= 2 ? (
            <p className="text-xs text-[#5B6B82]">{`${tr("scentsx.shipper.no_invoice_found", "No invoice found for")} "${ticketSearch}".`}</p>
          ) : null}
        </div>

        {/* Invoice summary (after selection) */}
        {selected ? (
          <div className="border-t border-[#E5E7EB] pt-3" data-testid="shipper-export-inv-summary">
            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs md:grid-cols-4">
              <div><dt className="text-[#5B6B82]">{tr("scentsx.shipper.invoice_label", "Invoice")}</dt><dd className="font-mono font-semibold">{selected.number ?? DASH}</dd></div>
              <div><dt className="text-[#5B6B82]">{tr("scentsx.shipper.customer_label", "Customer")}</dt><dd className="font-semibold">{selected.customer ?? "Walk-in"}</dd></div>
              <div><dt className="text-[#5B6B82]">{tr("scentsx.ctrl.returns.hdr_date", "Date")}</dt><dd className="font-mono">{usDate(selected.date)}</dd></div>
              <div><dt className="text-[#5B6B82]">{tr("scentsx.ctrl.returns.hdr_total", "Total")}</dt><dd className="font-mono font-semibold">{money(selected.total_cents)}</dd></div>
              <div><dt className="text-[#5B6B82]">{tr("scentsx.ctrl.returns.hdr_status", "Status")}</dt><dd className="capitalize">{selected.status}</dd></div>
              <div>
                <dt className="text-[#5B6B82]">{tr("scentsx.shipper.tax_to_refund", "Tax to refund")}</dt>
                <dd className={`font-mono font-semibold ${selected.tax_cents > 0 ? "text-[#16A34A]" : "text-[#B91C1C]"}`} data-testid="shipper-export-tax-preview">
                  {selected.tax_cents > 0 ? money(selected.tax_cents) : "No tax on this invoice"}
                </dd>
              </div>
            </div>
          </div>
        ) : null}

        {/* Bank + method */}
        {selected && selected.tax_cents > 0 ? (
          <div className="flex flex-wrap gap-3 border-t border-[#E5E7EB] pt-3">
            <div className="space-y-1">
              <label htmlFor={bankInputId} className="block text-xs font-medium text-[#1F2A44]">{tr("scentsx.shipper.refund_account_label", "Refund from account")}</label>
              {banks.isLoading ? <div className="text-xs text-[#5B6B82]">{tr("scentsx.shipper.loading_accounts", "Loading accounts…")}</div> : (
                <SelectCombobox
                  id={bankInputId}
                  className={`${ctl} w-[220px]`}
                  value={bankId}
                  onChange={(e) => setBankId(e.target.value)}
                  data-testid="shipper-export-bank-select"
                >
                  <option value="">{tr("scentsx.shipper.select_account", "— select account —")}</option>
                  {bankList.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}{b.account_number ? ` (${b.account_number})` : ""}</option>
                  ))}
                </SelectCombobox>
              )}
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium text-[#1F2A44]">{tr("common.method", "Method")}</label>
              <SelectCombobox
                className={`${ctl} w-[130px]`}
                value={method}
                onChange={(e) => setMethod(e.target.value as Method)}
                data-testid="shipper-export-method-select"
              >
                {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </SelectCombobox>
            </div>
            <div className="space-y-1">
              <label htmlFor={refInputId} className="block text-xs font-medium text-[#1F2A44]">{tr("scentsx.shipper.reference_label", "Reference (optional)")}</label>
              <input
                id={refInputId}
                type="text"
                className={`${ctl} w-[160px]`}
                placeholder={tr("scentsx.shipper.reference_placeholder", "Check no., etc.")}
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                data-testid="shipper-export-reference"
              />
            </div>
          </div>
        ) : null}

        {/* Totals box */}
        {selected && selected.tax_cents > 0 ? (
          <div className="border-t border-[#E5E7EB] pt-3 text-xs" data-testid="shipper-export-totals">
            <div className="grid grid-cols-2 gap-1 text-right max-w-[220px] ml-auto">
              <span className="text-left text-[#5B6B82]">{tr("scentsx.ctrl.returns.subtotal", "Sub-Total")}</span><span className="font-mono">{money(selected.total_cents - selected.tax_cents)}</span>
              <span className="text-left text-[#5B6B82]">{tr("scentsx.shipper.tax_row", "Tax")}</span><span className="font-mono">{money(selected.tax_cents)}</span>
              <span className="text-left text-[#5B6B82]">{tr("scentsx.shipper.total_row", "Total")}</span><span className="font-mono">{money(selected.total_cents)}</span>
              <span className="text-left font-semibold text-[#16A34A]">{tr("scentsx.shipper.cash_out", "Cash out (tax refund)")}</span>
              <span className="font-mono font-semibold text-[#16A34A]" data-testid="shipper-export-cashout">{money(selected.tax_cents)}</span>
            </div>
          </div>
        ) : null}

        {/* Submit */}
        {selected && selected.tax_cents > 0 ? (
          <div className="flex items-center gap-3 border-t border-[#E5E7EB] pt-3">
            <Button
              type="button"
              variant="primary"
              className="h-[34px] px-4 text-xs"
              disabled={!bankId || submit.isPending}
              onClick={() => submit.mutate()}
              data-testid="shipper-export-submit"
            >
              {submit.isPending ? tr("common.posting", "Posting…") : `Refund ${money(selected.tax_cents)} (tax only)`}
            </Button>
            {submit.isError ? <span className="text-xs text-[#B91C1C]">{userFacingApiError(submit.error, "Error")}</span> : null}
          </div>
        ) : null}

        {selected && selected.tax_cents <= 0 ? (
          <div className="text-xs text-[#B91C1C] border-t border-[#E5E7EB] pt-3" data-testid="shipper-export-no-tax">
            {tr("scentsx.shipper.no_tax_note", "This invoice has no sales tax — a shipper export refund is not applicable.")}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const todayCT = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const PROOF: Record<string, string> = {
  broker_export_certification: "Broker certification", foreign_import_papers: "Foreign import papers", bill_of_lading_outside_us: "Bill of lading (outside US)",
};

/** Owner 2026-11-29 22:24 CT: the shipper export REPORT — every tax refund given back, how, and its export proof. */
function ShipperExportRegisterSection({ reloadKey }: { reloadKey: number }) {
  const { pushToast } = useToast();
  const { open } = useOpenDoc();
  const [from, setFrom] = useState(`${todayCT().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(todayCT());
  const reg = useQuery({ queryKey: ["scentsx", "shipper-exports", from, to, reloadKey], queryFn: () => getScentsxShipperExports(from, to) });
  const co = useQuery({ queryKey: ["scentsx", "company"], queryFn: getScentsxCompany, staleTime: 300_000 });
  const coId = co.data?.company.id ?? "";
  const t = reg.data?.total;
  return (
    <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3" aria-label={tr("scentsx.shipper.register", "Shipper export register")} data-testid="shipper-export-register">
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <div className="text-card-title mr-2">{tr("scentsx.shipper.register", "Shipper export register")}</div>
        <label>{tr("scentsx.stx.from", "From")} <DatePicker aria-label="Register from" value={from} onChange={(v) => setFrom(v || `${todayCT().slice(0, 4)}-01-01`)} /></label>
        <label>{tr("scentsx.stx.to", "To")} <DatePicker aria-label="Register to" value={to} onChange={(v) => setTo(v || todayCT())} /></label>
        <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" data-testid="shipper-export-register-xlsx"
          onClick={() => void downloadPerfumeFile(scentsxShipperExportsXlsxPath(from, to), `ScentsX shipper exports ${from} to ${to}.xlsx`).catch((e) => pushToast(userFacingApiError(e, "Export failed"), "error"))}>
          {tr("scentsx.stx.xlsx", "Excel (with formulas)")}
        </Button>
      </div>
      {t ? (
        <div className="text-xs" data-testid="shipper-export-register-total">
          {`${t.refunds} refunds · tax given back ${money(t.tax_refunded_cents)} (applied to invoices ${money(t.applied_cents)} · paid back ${money(t.paid_back_cents)})`}
          {t.without_proof > 0 ? <span className="ml-2 font-semibold text-[#B91C1C]">{`${t.without_proof} without export proof on file`}</span> : null}
          {t.voided > 0 ? <span className="ml-2 text-[#5B6B82]">{`${t.voided} voided`}</span> : null}
        </div>
      ) : null}
      {reg.isError ? <ListErrorState title={tr("scentsx.shipper.register_error", "Couldn't load the shipper exports")} status={0} message={(reg.error as Error)?.message} onRetry={() => void reg.refetch()} /> : (
        <ParityTable<ShipperExportRow> selectable
          rows={reg.data?.rows ?? []} rowKey={(r) => r.credit_memo_id} loading={reg.isLoading} storageKey="scentsx-shipper-register-v1"
          emptyText="No shipper exports in these dates."
          columns={[
            { key: "refund_date", sortable: true, label: "Date", cellClass: "text-right tabular-nums", render: (r) => usDate(r.refund_date), exportValue: (r) => r.refund_date },
            { className: "text-left", cellClass: "text-left", key: "credit_memo", sortable: true, label: "Refund", render: (r) => (
              <button type="button" className="font-semibold text-[#14314F] underline" data-testid={`shipper-register-manifest-${r.credit_memo_id}`}
                onClick={(e) => { e.stopPropagation(); openPrintableDocument(`/api/v1/scentsx/shipper-exports/${encodeURIComponent(r.credit_memo_id)}/manifest.html`); }}>
                {r.credit_memo ?? "manifest"}
              </button>), exportValue: (r) => r.credit_memo ?? "" },
            { className: "text-left", cellClass: "text-left", key: "invoice", sortable: true, label: "Invoice", render: (r) => (r.invoice_id ? (
              <button type="button" className="font-semibold text-[#14314F] underline" data-testid={`shipper-register-invoice-${r.credit_memo_id}`}
                disabled={!coId}
                onClick={(e) => { e.stopPropagation(); openPrintableDocument(`/api/v1/accounting/invoices/${encodeURIComponent(r.invoice_id!)}.html?operating_company_id=${encodeURIComponent(coId)}`); }}>{r.invoice ?? "invoice"}</button>) : DASH), exportValue: (r) => r.invoice ?? "" },
            { className: "text-left", cellClass: "text-left", key: "customer", sortable: true, label: "Customer", render: (r) => (r.customer_id ? (
              <button type="button" className="text-left font-semibold text-[#14314F] underline" data-testid={`shipper-register-customer-${r.credit_memo_id}`}
                onClick={(e) => { e.stopPropagation(); open("receivables", r.customer_id!); }}>{r.customer ?? "customer"}</button>) : "Walk-in"), exportValue: (r) => r.customer ?? "" },
            { className: "text-left", cellClass: "text-left", key: "location_code", sortable: true, label: "Store", render: (r) => r.location_code ?? DASH, exportValue: (r) => r.location_code ?? "" },
            { key: "tax_refunded_cents", sortable: true, label: "Tax refunded", kind: "number", cellClass: "text-right tabular-nums font-semibold", render: (r) => money(r.tax_refunded_cents), exportValue: (r) => r.tax_refunded_cents / 100 },
            { className: "text-left", cellClass: "text-left", key: "given_back", sortable: true, label: "Given back", render: (r) => (r.given_back === "applied_to_invoice" ? "Applied to the invoice" : `Paid back${r.method ? ` · ${r.method}` : ""}${r.bank ? ` · ${r.bank}` : ""}${r.reference ? ` · ${r.reference}` : ""}`), exportValue: (r) => r.given_back },
            { className: "text-left", cellClass: "text-left", key: "proof_kind", sortable: true, label: "Export proof", render: (r) => (r.proof_kind
              ? `${PROOF[r.proof_kind] ?? r.proof_kind}${r.proof_document ? ` · ${r.proof_document}` : ""}${r.crossed_on ? ` · ${usDate(r.crossed_on)}` : ""}${r.port ? ` · ${r.port}` : ""}`
              : <span className="font-semibold text-[#B91C1C]">Not on file</span>), exportValue: (r) => r.proof_kind ?? "NOT ON FILE" },
            { className: "text-left", cellClass: "text-left", key: "voided", sortable: true, label: "Status", render: (r) => (r.voided ? `Voided${r.void_reason ? ` · ${r.void_reason}` : ""}` : "Posted"), exportValue: (r) => (r.voided ? "Voided" : "Posted") },
          ]}
        />
      )}
    </section>
  );
}

export function ScentsxShipperExportPanel() {
  const [reloadKey, setReloadKey] = useState(0);
  return (
    <div className="space-y-3">
      <ShipperExportEntry onPosted={() => setReloadKey((k) => k + 1)} />
      <ShipperExportRegisterSection reloadKey={reloadKey} />
    </div>
  );
}
