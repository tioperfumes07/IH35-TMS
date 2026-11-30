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

export function ScentsxShipperExportPanel() {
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
          <div className="rounded-[3px] border border-[#D1FAE5] bg-[#ECFDF5] p-3 text-xs" data-testid="shipper-export-summary">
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
          <Button type="button" variant="primary" className="h-[34px] px-4 text-xs" onClick={() => { setDone(null); setSelected(null); setTicketSearch(""); setBankId(""); setReference(""); }}>
            {tr("scentsx.shipper.new_export", "New export")}
          </Button>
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
          <div className="rounded-[3px] border border-[#E5E7EB] bg-[#F7F8FA] p-3" data-testid="shipper-export-inv-summary">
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
          <div className="border border-[#E5E7EB] rounded-[3px] bg-[#F7F8FA] p-3 text-xs" data-testid="shipper-export-totals">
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
