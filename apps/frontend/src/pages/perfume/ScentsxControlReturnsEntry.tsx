/**
 * CONTROL-format returns entry — L.62.2 (owner 2026-11-29 14:59 CT).
 * Mimics CONTROL c-1-30-24 RETURNS in the house design system (not DOS blue):
 *   Header → Ticket No. field → invoice summary → line grid with Qty Return → submit.
 * Uses existing returns engine: GET /api/v1/scentsx/invoices/:id/returnable + POST /api/v1/scentsx/returns.
 */
import { useState, useId } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { lookupScentsxInvoice, getScentsxReturnable, createScentsxReturn, type ScentsxReturnReason } from "../../api/scentsx";
import { money, usDate, DASH, ctl } from "./perfumeDocParts";
import { SelectCombobox } from "../../components/Combobox";
import { tr } from "./perfumeI18n";
import { ParityTable, type ParityColumn } from "../../components/parity/ParityTable";

const REASONS: Array<{ value: ScentsxReturnReason; label: string }> = [
  { value: "damaged", label: "Damaged" },
  { value: "wrong_item", label: "Wrong item" },
  { value: "not_ordered", label: "Not ordered" },
  { value: "overshipped", label: "Overshipped" },
  { value: "customer_changed_mind", label: "Customer changed mind" },
  { value: "billing_error", label: "Billing error" },
  { value: "other", label: "Other" },
];

type LineState = { so_line_id: string; qty_return: number; restock: boolean };

function HeaderBar({ title }: { title: string }) {
  const now = new Date();
  const dateStr = now.toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "2-digit", day: "2-digit", year: "2-digit" });
  const timeStr = now.toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
  return (
    <div className="rounded-t-[3px] bg-[#1B2333] px-3 py-2 text-xs font-mono text-white" data-testid="ctrl-header">
      <div className="flex items-center justify-between">
        <span className="font-semibold">{tr("scentsx.company", "TIO PERFUMES LLC.")}</span>
        <span>{tr("scentsx.ctrl.date_label", "Date :")} {dateStr} {" "} {tr("scentsx.ctrl.time_label", "Time :")} {timeStr}</span>
      </div>
      <div className="mt-1 text-center font-semibold uppercase tracking-widest">{title}</div>
    </div>
  );
}

export function ScentsxControlReturnsEntry({ onDone }: { onDone?: () => void }) {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const ticketInputId = useId();
  const notesInputId = useId();

  const [ticketSearch, setTicketSearch] = useState("");
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [reason, setReason] = useState<ScentsxReturnReason>("other");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Record<string, LineState>>({});
  const [submitted, setSubmitted] = useState<{ return_no: string; merchandise_cents: number; tax_cents: number } | null>(null);

  const lookup = useQuery({
    queryKey: ["scentsx", "invoice-lookup", ticketSearch],
    queryFn: () => lookupScentsxInvoice(ticketSearch),
    enabled: ticketSearch.trim().length >= 2,
    staleTime: 10_000,
  });

  const returnable = useQuery({
    queryKey: ["scentsx", "returnable", selectedInvoiceId],
    queryFn: () => getScentsxReturnable(selectedInvoiceId!),
    enabled: !!selectedInvoiceId,
  });

  const create = useMutation({
    mutationFn: () => {
      if (!selectedInvoiceId || !returnable.data) throw new Error("No invoice");
      const returnLines = returnable.data.lines
        .filter((l) => (lines[l.so_line_id]?.qty_return ?? 0) > 0)
        .map((l) => ({ so_line_id: l.so_line_id, qty: lines[l.so_line_id]!.qty_return, restock: lines[l.so_line_id]!.restock ?? true }));
      if (!returnLines.length) throw new Error("No lines to return");
      return createScentsxReturn({ invoice_id: selectedInvoiceId, reason, notes: notes || null, lines: returnLines });
    },
    onSuccess: (r) => {
      setSubmitted(r);
      void qc.invalidateQueries({ queryKey: ["scentsx", "returns-list"] });
      void qc.invalidateQueries({ queryKey: ["scentsx", "returnable", selectedInvoiceId] });
      pushToast(`${r.return_no} posted — merchandise ${money(r.merchandise_cents)}, tax ${money(r.tax_cents)}`, "success");
      onDone?.();
    },
    onError: (e) => pushToast(userFacingApiError(e, "Return not posted"), "error"),
  });

  const setQty = (soLineId: string, qty: number) =>
    setLines((prev) => ({ ...prev, [soLineId]: { so_line_id: soLineId, qty_return: qty, restock: prev[soLineId]?.restock ?? true } }));
  const setRestock = (soLineId: string, v: boolean) =>
    setLines((prev) => ({ ...prev, [soLineId]: { so_line_id: soLineId, qty_return: prev[soLineId]?.qty_return ?? 0, restock: v } }));

  const inv = returnable.data?.invoice;
  const returnableLines = returnable.data?.lines ?? [];
  const totalMerch = returnableLines.reduce((s, l) => s + (lines[l.so_line_id]?.qty_return ?? 0) * l.unit_price_cents, 0);
  const anyReturn = Object.values(lines).some((l) => l.qty_return > 0);

  if (submitted) {
    return (
      <div className="rounded-[3px] border border-[#E5E7EB] bg-white" data-testid="ctrl-returns-done">
        <HeaderBar title={tr("scentsx.ctrl.returns.title", "RETURNS")} />
        <div className="space-y-3 p-4">
          <div className="text-xs font-semibold text-[#16A34A]">{tr("scentsx.ctrl.returns.posted", "Return posted:")} {submitted.return_no}</div>
          <div className="text-xs text-[#5B6B82]">{tr("scentsx.ctrl.returns.merch_credited", "Merchandise credited:")} {money(submitted.merchandise_cents)} · {tr("scentsx.ctrl.returns.tax_credited", "Tax credited:")} {money(submitted.tax_cents)}</div>
          <Button type="button" variant="primary" className="h-[34px] px-4 text-xs" onClick={() => { setSubmitted(null); setSelectedInvoiceId(null); setTicketSearch(""); setLines({}); }}>{tr("scentsx.ctrl.returns.new_return", "New return")}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-[3px] border border-[#E5E7EB] bg-white" data-testid="ctrl-returns-entry">
      <HeaderBar title={tr("scentsx.ctrl.returns.title", "RETURNS")} />
      <div className="space-y-4 p-4">

        {/* Ticket No. field (CONTROL c-1-30-24 first field) */}
        <div className="space-y-1">
          <label htmlFor={ticketInputId} className="block text-xs font-medium text-[#1F2A44]">{tr("scentsx.ctrl.returns.ticket_no", "Ticket No.")}</label>
          <div className="flex items-center gap-2">
            <input
              id={ticketInputId}
              type="text"
              className={`${ctl} w-[180px] font-mono uppercase`}
              placeholder={tr("scentsx.ctrl.returns.ticket_placeholder", "INV-2026-…")}
              value={ticketSearch}
              onChange={(e) => { setTicketSearch(e.target.value); setSelectedInvoiceId(null); setLines({}); }}
              data-testid="ctrl-returns-ticket-input"
              autoFocus
            />
            {selectedInvoiceId ? <span className="text-xs text-[#16A34A] font-semibold">{tr("scentsx.ctrl.returns.loaded", "✓ Loaded")}</span> : null}
          </div>
          {/* Lookup results */}
          {!selectedInvoiceId && (lookup.data?.invoices?.length ?? 0) > 0 ? (
            <ul className="mt-1 max-h-48 w-[400px] overflow-auto rounded-[3px] border border-[#C6D1DC] bg-white shadow text-xs" data-testid="ctrl-returns-lookup-results">
              {lookup.data!.invoices.map((inv) => (
                <li key={inv.id}>
                  <button
                    type="button"
                    className="block w-full px-3 py-1.5 text-left hover:bg-[#EEF2F6]"
                    onClick={() => { setSelectedInvoiceId(inv.id); setTicketSearch(inv.number ?? ""); setLines({}); }}
                    data-testid={`ctrl-returns-pick-${inv.id}`}
                  >
                    <span className="font-mono font-semibold">{inv.number}</span>
                    <span className="ml-3 text-[#5B6B82]">{inv.customer ?? "Walk-in"}</span>
                    <span className="ml-3">{inv.date ? usDate(inv.date) : DASH}</span>
                    <span className="ml-3 font-semibold">{money(inv.total_cents)}</span>
                    {inv.tax_cents > 0 ? <span className="ml-2 text-[#5B6B82]">{tr("scentsx.ctrl.returns.tax_label", "tax")} {money(inv.tax_cents)}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        {/* Invoice header (CONTROL: Date, Sub-Total, Tax, Total) */}
        {inv ? (
          <div className="grid grid-cols-2 gap-x-6 gap-y-1 border-t border-[#E5E7EB] pt-3 text-xs md:grid-cols-4" data-testid="ctrl-returns-inv-header">
            <div><dt className="text-[#5B6B82]">{tr("scentsx.ctrl.returns.hdr_date", "Date")}</dt><dd className="font-mono font-semibold">{usDate(inv.issue_date)}</dd></div>
            <div><dt className="text-[#5B6B82]">{tr("scentsx.ctrl.returns.hdr_customer", "Customer")}</dt><dd className="font-semibold">{inv.customer ?? "Walk-in"}</dd></div>
            <div><dt className="text-[#5B6B82]">{tr("scentsx.ctrl.returns.hdr_status", "Status")}</dt><dd className="font-semibold capitalize">{inv.status}</dd></div>
            <div><dt className="text-[#5B6B82]">{tr("scentsx.ctrl.returns.hdr_total", "Total")}</dt><dd className="font-mono font-semibold">{money(inv.total_cents)}</dd></div>
          </div>
        ) : null}

        {/* Item lines (CONTROL: Item Code, Desc, Unit Price, Qty, Qty Return, New Qty, Reposition) */}
        {selectedInvoiceId && returnable.isLoading ? <div className="text-xs text-[#5B6B82]">{tr("scentsx.ctrl.returns.loading_lines", "Loading invoice lines…")}</div> : null}
        {returnable.isError ? <div className="text-xs text-[#B91C1C]">{tr("scentsx.ctrl.returns.lines_error", "Could not load lines:")} {(returnable.error as Error)?.message}</div> : null}
        {returnableLines.length > 0 ? (() => {
          type RL = NonNullable<typeof returnableLines>[number];
          const cols: ParityColumn<RL>[] = [
            { key: "description", label: tr("scentsx.ctrl.returns.th_desc", "Description"), sortable: false, allowWrap: true, render: (r) => r.description },
            { key: "unit_price_cents", label: tr("scentsx.ctrl.returns.th_unit_price", "Unit Price"), sortable: false, cellClass: "text-right tabular-nums", render: (r) => money(r.unit_price_cents) },
            { key: "billed", label: tr("scentsx.ctrl.returns.th_billed", "Billed"), sortable: false, cellClass: "text-right tabular-nums", render: (r) => r.billed },
            { key: "returned", label: tr("scentsx.ctrl.returns.th_returned", "Returned"), sortable: false, cellClass: "text-right tabular-nums text-[#5B6B82]", render: (r) => r.returned },
            { key: "qty_return", label: tr("scentsx.ctrl.returns.th_qty_return", "Qty Return"), sortable: false, cellClass: "text-center", overflowVisible: true, render: (r) => {
              const qr = lines[r.so_line_id]?.qty_return ?? 0;
              return r.can_return > 0 ? (
                <input type="number" min="0" max={r.can_return} step="1"
                  aria-label={tr("scentsx.ctrl.returns.qty_return_aria", "Qty to return")}
                  className="w-14 rounded-sm border border-[#C6D1DC] px-1 py-0.5 text-right tabular-nums text-xs focus:border-[#1B2333] focus:outline-none"
                  value={qr === 0 ? "" : qr}
                  onChange={(e) => { const v = Math.min(r.can_return, Math.max(0, Number(e.target.value) || 0)); setQty(r.so_line_id, v); }}
                  data-testid={`ctrl-returns-qty-${r.line_no}`}
                />
              ) : <span className="text-[#9CA3AF]">0</span>;
            }},
            { key: "new_qty", label: tr("scentsx.ctrl.returns.th_new_qty", "New Qty"), sortable: false, cellClass: "text-right tabular-nums", render: (r) => {
              const qr = lines[r.so_line_id]?.qty_return ?? 0;
              const newQty = r.billed - r.returned - qr;
              return newQty >= 0 ? newQty : DASH;
            }},
            { key: "tot_return", label: tr("scentsx.ctrl.returns.th_tot_return", "Tot. Return"), sortable: false, cellClass: "text-right tabular-nums font-semibold", render: (r) => {
              const qr = lines[r.so_line_id]?.qty_return ?? 0;
              return qr > 0 ? money(qr * r.unit_price_cents) : DASH;
            }},
            { key: "reposition", label: tr("scentsx.ctrl.returns.th_reposition", "Reposition"), sortable: false, cellClass: "text-center", render: (r) => r.item_id ? (
              <input type="checkbox" checked={lines[r.so_line_id]?.restock ?? true}
                onChange={(e) => setRestock(r.so_line_id, e.target.checked)}
                data-testid={`ctrl-returns-restock-${r.line_no}`} className="rounded" />
            ) : <span className="text-[#9CA3AF]">—</span> },
          ];
          return (
            <div className="border-t border-[#E5E7EB] pt-3" data-testid="ctrl-returns-lines">
              <ParityTable<RL> selectable
                rows={returnableLines}
                rowKey={(r) => r.so_line_id}
                columns={cols}
                storageKey="ctrl-returns-lines-v1"
                emptyText={tr("scentsx.ctrl.returns.no_lines", "No returnable lines.")}
                data-testid="ctrl-returns-line-table"
              />
            </div>
          );
        })() : null}

        {/* Totals (CONTROL: Sub-Total, Tax Return, Total) */}
        {anyReturn ? (
          <div className="border-t border-[#E5E7EB] pt-3 text-xs" data-testid="ctrl-returns-totals">
            <div className="grid grid-cols-2 gap-1 text-right max-w-[220px] ml-auto">
              <span className="text-left text-[#5B6B82]">{tr("scentsx.ctrl.returns.merch", "Merchandise")}</span><span className="font-mono font-semibold">{money(totalMerch)}</span>
              <span className="text-left text-[#5B6B82]">{tr("scentsx.ctrl.returns.subtotal", "Sub-Total")}</span><span className="font-mono">{money(totalMerch)}</span>
            </div>
          </div>
        ) : null}

        {/* Reason + notes */}
        {selectedInvoiceId ? (
          <div className="flex flex-wrap gap-3 border-t border-[#E5E7EB] pt-3">
            <label className="text-xs">
              <span className="block text-[#5B6B82] mb-0.5">{tr("scentsx.ctrl.returns.reason_label", "Reason")}</span>
              <SelectCombobox className={`${ctl} block w-[200px]`} value={reason} onChange={(e) => setReason(e.target.value as ScentsxReturnReason)} data-testid="ctrl-returns-reason">
                {REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </SelectCombobox>
            </label>
            <label htmlFor={notesInputId} className="text-xs flex-1">
              <span className="block text-[#5B6B82] mb-0.5">{tr("scentsx.ctrl.returns.notes_label", "Notes (optional)")}</span>
              <input
                id={notesInputId}
                type="text"
                className={`${ctl} block w-full`}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={tr("scentsx.ctrl.returns.notes_placeholder", "Optional note")}
                data-testid="ctrl-returns-notes"
              />
            </label>
          </div>
        ) : null}

        {/* Submit */}
        {selectedInvoiceId ? (
          <div className="flex items-center gap-3 border-t border-[#E5E7EB] pt-3">
            <Button type="button" variant="primary" className="h-[34px] px-4 text-xs" disabled={!anyReturn || create.isPending}
              onClick={() => create.mutate()} data-testid="ctrl-returns-submit">
              {create.isPending ? tr("common.posting", "Posting…") : tr("scentsx.ctrl.returns.submit", "Post return")}
            </Button>
            {create.isError ? <span className="text-xs text-[#B91C1C]">{userFacingApiError(create.error, "Error")}</span> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
