/**
 * TIO Perfumes · Customers › Invoices (L.70.1 — mirror of PerfumeBillsPanel for A/R).
 * List: KPI tiles filter by status; customer MultiSelectDropdown (?customer= deep link); dates; search; every link stays inside the perfume app.
 * Invoice page: header, lines + income accounts, sales order, payments received (bank / method / reference),
 * credit memos applied, transaction journal. Receive payment (existing payment engine), Void with reason, Print.
 * Receive payments run: toolbar button → customer selector → open invoices grid → one POST with N applications.
 */
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { VoidReasonModal } from "../../components/accounting/VoidReasonModal";
import { ParityTable } from "../../components/parity/ParityTable";
import { KpiCard } from "../../components/layout/KpiCard";
import { DatePicker } from "../../components/forms/DatePicker";
import { ListErrorState } from "../../components/ListErrorState";
import { SelectCombobox } from "../../components/Combobox";
import { MultiSelectDropdown } from "../../components/forms/MultiSelectDropdown";
import { useToast } from "../../components/Toast";
import { EntityLink } from "../../components/shared/EntityLink";
import { userFacingApiError } from "../../lib/api-error-message";
import { formatAccountDisplayLabel } from "../../lib/show-account-numbers";
import { openPrintableDocument } from "../../lib/openPrintableDocument";
import { voidInvoice } from "../../api/accounting";
import {
  getScentsxCompany, getScentsxCustomerAccount, getScentsxInvoiceDetail, listScentsxInvoiceCustomers, listScentsxInvoices,
  type ScentsxArInvoice, type ScentsxInvoiceRow, type ScentsxInvoiceStatusFilter,
} from "../../api/scentsx";
import { PaymentEntry } from "./PerfumeReceivablesPanel";
import { ctl, DASH, DocLink, money, usDate, useOpenDoc } from "./perfumeDocParts";
import { tr } from "./perfumeI18n";
import { PerfumeDirectInvoice } from "./PerfumeDirectInvoice";

const DEFAULT_AGING_DAYS = { d1: 30, d2: 60, d3: 90 } as const;

const STATUS_LABEL: Record<ScentsxInvoiceRow["status"], string> = { open: "Open", partial: "Partly paid", paid: "Paid", voided: "Voided" };

function useScentsxCompanyId() {
  const co = useQuery({ queryKey: ["scentsx", "company"], queryFn: getScentsxCompany, staleTime: 300_000 });
  return { id: co.data?.company.id ?? "", query: co };
}

export function PerfumeInvoicesPanel() {
  const { openId, open } = useOpenDoc();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["scentsx", "invoices"] });
  return (
    <div className="space-y-3" data-testid="perfume-invoices-panel">
      {openId
        ? <InvoicePage key={openId} id={openId} onBack={() => open("invoices", "")} onChanged={refresh} />
        : <InvoiceList onOpen={(id) => open("invoices", id)} />}
    </div>
  );
}

function InvoiceList({ onOpen }: { onOpen: (id: string) => void }) {
  const [status, setStatus] = useState<ScentsxInvoiceStatusFilter>("all");
  const [params] = useSearchParams();
  // Deep link: ?customer=<customer_id[,…]> opens the list filtered to those customers (mirrors ?vendor= in PerfumeBillsPanel).
  const [customerIds, setCustomerIds] = useState<string[]>(() => (params.get("customer") ?? "").split(",").filter(Boolean));
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [showReceive, setShowReceive] = useState(false);
  const [creating, setCreating] = useState(false);
  const customers = useQuery({ queryKey: ["scentsx", "invoice-customers"], queryFn: listScentsxInvoiceCustomers, staleTime: 60_000 });
  const invoices = useQuery({ queryKey: ["scentsx", "invoices", status, customerIds, from, to, search], queryFn: () => listScentsxInvoices({ status, customer_ids: customerIds.length ? customerIds : undefined, from: from || undefined, to: to || undefined, search }) });
  const co = useScentsxCompanyId();
  const k = invoices.data?.counts;
  const t = invoices.data?.totals;
  return (
    <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3" aria-label={tr("perfume.inv.title", "Invoices")}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-card-title mr-2">{tr("perfume.inv.title", "Invoices")}</div>
        <Button type="button" className="h-[32px] px-3 text-xs" onClick={() => setCreating(true)} disabled={!co.id} data-testid="perfume-invoices-new">{tr("perfume.inv.new", "+ Invoice")}</Button>
        <Button type="button" variant="secondary" className="h-[32px] px-3 text-xs" onClick={() => setShowReceive((v) => !v)} data-testid="perfume-invoices-receive-run">{tr("perfume.inv.receive_run", "Receive payments")}</Button>
      </div>
      {creating && co.id ? <PerfumeDirectInvoice companyId={co.id} onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); void invoices.refetch(); onOpen(id); }} /> : null}
      {showReceive && co.id ? (
        <ReceivePaymentsRun companyId={co.id} customers={customers.data?.customers ?? []}
          onDone={() => { setShowReceive(false); void invoices.refetch(); }} onCancel={() => setShowReceive(false)} />
      ) : null}
      <div className="grid grid-cols-2 gap-[10px] md:grid-cols-5">
        <KpiCard label={tr("perfume.inv.k_all", "All invoices")} number={String(k?.all ?? 0)} onClick={() => setStatus("all")} />
        <KpiCard label={tr("perfume.inv.k_open", "Open")} number={String(k?.open ?? 0)} onClick={() => setStatus("open")} />
        <KpiCard label={tr("perfume.inv.k_overdue", "Overdue")} number={String(k?.overdue ?? 0)} onClick={() => setStatus("overdue")} />
        <KpiCard label={tr("perfume.inv.k_paid", "Paid")} number={String(k?.paid ?? 0)} onClick={() => setStatus("paid")} />
        <KpiCard label={tr("perfume.inv.k_voided", "Voided")} number={String(k?.voided ?? 0)} onClick={() => setStatus("voided")} />
      </div>
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <label className="text-left">{tr("perfume.inv.status", "Status")}
          <SelectCombobox className={`${ctl} block w-[150px]`} value={status} onChange={(e) => setStatus(e.target.value as ScentsxInvoiceStatusFilter)} aria-label={tr("perfume.inv.aria_status", "Status")} data-testid="perfume-invoices-status">
            <option value="all">{tr("perfume.inv.opt_all", "All invoices")}</option><option value="open">{tr("perfume.inv.opt_open", "Open")}</option><option value="overdue">{tr("perfume.inv.opt_overdue", "Overdue")}</option><option value="paid">{tr("perfume.inv.opt_paid", "Paid")}</option><option value="voided">{tr("perfume.inv.opt_voided", "Voided")}</option>
          </SelectCombobox>
        </label>
        <MultiSelectDropdown label={tr("perfume.inv.customer", "Customer")} allLabel={tr("perfume.inv.all_customers", "All customers")} searchable data-testid="perfume-invoices-customer"
          options={(customers.data?.customers ?? []).map((c) => ({ value: c.id, label: c.name }))} selected={customerIds} onChange={setCustomerIds} />
        <label className="text-left">{tr("perfume.inv.from", "From")} <DatePicker aria-label={tr("perfume.inv.aria_from", "Invoices from")} value={from} onChange={(v) => setFrom(v || "")} /></label>
        <label className="text-left">{tr("perfume.inv.to", "To")} <DatePicker aria-label={tr("perfume.inv.aria_to", "Invoices to")} value={to} onChange={(v) => setTo(v || "")} /></label>
        <label className="text-left">{tr("perfume.inv.search", "Search")}
          <input className={`${ctl} block w-[200px]`} aria-label={tr("perfume.inv.aria_search", "Search invoices")} placeholder={tr("perfume.inv.ph_search", "Invoice no., customer, memo")} value={search} onChange={(e) => setSearch(e.target.value)} data-testid="perfume-invoices-search" />
        </label>
      </div>
      {t ? <div className="text-xs text-left" data-testid="perfume-invoices-totals">{`${invoices.data!.rows.length} invoices · total ${money(t.total_cents)} · open ${money(t.open_cents)} · overdue ${money(t.overdue_cents)}`}</div> : null}
      {invoices.isError ? <ListErrorState title={tr("perfume.inv.error", "Couldn't load the invoices")} status={0} message={(invoices.error as Error)?.message} onRetry={() => void invoices.refetch()} /> : (
        <ParityTable<ScentsxInvoiceRow> selectable rows={invoices.data?.rows ?? []} rowKey={(r) => r.id} loading={invoices.isLoading} storageKey="perfume-invoices-v1"
          exportFilename="ScentsX invoices" exportExcel emptyText="No invoices match — ScentsX opened at $0; invoices are created from sales orders or store sales."
          onRowClick={(r) => onOpen(r.id)}
          columns={[
            { className: "text-left", cellClass: "text-left font-semibold", key: "display_id", sortable: true, label: "Invoice", render: (r) => (
              <button type="button" className="font-semibold text-[#14314F] underline" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }} data-testid={`perfume-invoice-open-${r.id}`}>{r.display_id ?? "Invoice"}</button>), exportValue: (r) => r.display_id ?? "" },
            { className: "text-left", cellClass: "text-left", key: "customer", sortable: true, label: "Customer", render: (r) => (r.perfume_company_id ? <DocLink tab="receivables" id={r.customer_id ?? ""}>{r.customer ?? "Customer"}</DocLink> : (r.customer ?? DASH)), exportValue: (r) => r.customer ?? "" },
            { key: "issue_date", sortable: true, label: "Date", cellClass: "text-right tabular-nums", render: (r) => usDate(r.issue_date), exportValue: (r) => r.issue_date },
            { key: "due_date", sortable: true, label: "Due", cellClass: "text-right tabular-nums", render: (r) => <span className={r.overdue ? "font-semibold text-[#B91C1C]" : ""}>{usDate(r.due_date)}</span>, exportValue: (r) => r.due_date ?? "" },
            { className: "text-left", cellClass: "text-left", key: "so_number", sortable: true, label: "Sales order", render: (r) => (r.so_id ? <DocLink tab="orders" id={r.so_id}>{r.so_number ?? "SO"}</DocLink> : DASH), exportValue: (r) => r.so_number ?? "" },
            { key: "total_cents", sortable: true, label: "Total", kind: "number", cellClass: "text-right tabular-nums", render: (r) => money(r.total_cents), exportValue: (r) => r.total_cents / 100 },
            { key: "paid_cents", sortable: true, label: "Paid", kind: "number", cellClass: "text-right tabular-nums", render: (r) => money(r.paid_cents), exportValue: (r) => r.paid_cents / 100 },
            { key: "open_cents", sortable: true, label: "Open", kind: "number", cellClass: "text-right tabular-nums font-semibold", render: (r) => money(r.open_cents), exportValue: (r) => r.open_cents / 100 },
            { className: "text-left", cellClass: "text-left", key: "status", sortable: true, label: "Status", render: (r) => (r.overdue ? `${STATUS_LABEL[r.status]} · ${r.days_overdue} days late` : STATUS_LABEL[r.status]), exportValue: (r) => r.status },
          ]}
        />
      )}
    </section>
  );
}

/** Receive payments run: pick one customer → show their open invoices → record one payment across N invoices. */
function ReceivePaymentsRun({ companyId, customers, onDone, onCancel }:
  { companyId: string; customers: Array<{ id: string; name: string }>; onDone: () => void; onCancel: () => void }) {
  const [customerId, setCustomerId] = useState("");
  const acct = useQuery({
    queryKey: ["scentsx", "ar-customer-run", customerId],
    queryFn: () => getScentsxCustomerAccount(customerId, undefined, DEFAULT_AGING_DAYS),
    enabled: !!customerId,
  });
  return (
    <div className="rounded-[3px] border border-[#D8E0E8] bg-[#F7F8FA] p-3 space-y-2" data-testid="perfume-invoices-receive-run-panel">
      <div className="flex items-center gap-2 text-xs font-semibold text-[#1F2A44]">
        <span>{tr("perfume.inv.receive_run_title", "Receive payments")}</span>
        <button type="button" onClick={onCancel} className="ml-auto text-[#6B7280] hover:text-[#1F2A44]" aria-label={tr("perfume.inv.close_receive", "Close receive payments")} data-testid="perfume-invoices-receive-close">×</button>
      </div>
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <label className="text-left">{tr("perfume.inv.h_customer", "Customer")}
          <SelectCombobox className={`${ctl} block w-[280px]`} value={customerId} onChange={(e) => setCustomerId(e.target.value)}
            aria-label={tr("perfume.inv.h_customer", "Customer")} data-testid="perfume-invoices-receive-customer">
            <option value="">{tr("perfume.inv.pick_customer", "— pick a customer —")}</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </SelectCombobox>
        </label>
      </div>
      {acct.isLoading ? <div className="text-xs">{tr("common.loading", "Loading…")}</div> : null}
      {acct.isError ? <div className="text-xs text-[#B91C1C]">{(acct.error as Error)?.message}</div> : null}
      {acct.data && customerId ? (
        <PaymentEntry acctId={companyId} customerId={customerId} open={acct.data.open_invoices}
          onDone={async () => { onDone(); }} />
      ) : null}
    </div>
  );
}

function InvoicePage({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged: () => void }) {
  const { pushToast } = useToast();
  const co = useScentsxCompanyId();
  const d = useQuery({ queryKey: ["scentsx", "invoices", "one", id], queryFn: () => getScentsxInvoiceDetail(id) });
  const [receivePayment, setReceivePayment] = useState(false);
  const [voiding, setVoiding] = useState(false);
  if (d.isError) return <ListErrorState title={tr("perfume.inv.one_error", "Couldn't load the invoice")} status={0} message={(d.error as Error)?.message} onRetry={() => void d.refetch()} />;
  if (!d.data) return <div className="text-xs text-left">{tr("common.loading", "Loading…")}</div>;
  const { invoice: inv, lines, payments, credits, journal } = d.data;
  const doVoid = async (reason: string) => {
    try { await voidInvoice(id, co.id, reason.trim() || undefined); pushToast(`Invoice ${inv.display_id ?? ""} voided`, "success"); setVoiding(false); await d.refetch(); onChanged(); }
    catch (e) { pushToast(userFacingApiError(e, "Not voided"), "error"); }
  };
  const doPrint = () => {
    if (!co.id) return;
    openPrintableDocument(`/api/v1/accounting/invoices/${id}.html?operating_company_id=${encodeURIComponent(co.id)}`);
  };
  const openInv: ScentsxArInvoice[] = inv.open_cents > 0 ? [{
    id: inv.id, number: inv.display_id, status: inv.status, issue_date: inv.issue_date, due_date: inv.due_date ?? null,
    days: inv.days_overdue, total_cents: inv.total_cents, paid_cents: inv.paid_cents, open_cents: inv.open_cents,
    bucket: null, so_id: inv.so_id, so_number: inv.so_number, payments: [],
  }] : [];
  return (
    <section className="space-y-3 rounded-[3px] border border-[#D8E0E8] bg-white p-3 text-left" data-testid="perfume-invoice-page">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" className="h-[30px] px-2 text-xs" onClick={onBack} data-testid="perfume-invoice-back">← {tr("perfume.inv.back", "Invoices")}</Button>
        <div className="text-card-title">{`Invoice ${inv.display_id ?? ""}`}</div>
        <span className="text-xs">{STATUS_LABEL[inv.status as ScentsxInvoiceRow["status"]] ?? inv.status}{inv.overdue ? ` · ${inv.days_overdue} days late` : ""}</span>
        <span className="flex-1" />
        {inv.open_cents > 0 ? <Button type="button" className="h-[30px] px-3 text-xs" disabled={!co.id} onClick={() => setReceivePayment(true)} data-testid="perfume-invoice-receive">{`${tr("perfume.inv.receive", "Receive")} ${money(inv.open_cents)}`}</Button> : null}
        <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" disabled={!co.id} onClick={doPrint} data-testid="perfume-invoice-print">{tr("perfume.inv.print", "Print")}</Button>
        {inv.status !== "voided" ? <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" disabled={!co.id} onClick={() => setVoiding(true)} data-testid="perfume-invoice-void">{tr("perfume.inv.void", "Void")}</Button> : null}
      </div>
      {inv.status === "voided" ? <div className="rounded-[3px] bg-[#FEF2F2] p-2 text-xs text-[#B91C1C]" data-testid="perfume-invoice-voided">{`Voided${inv.void_reason ? ` — ${inv.void_reason}` : ""}`}</div> : null}
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs md:grid-cols-4" data-testid="perfume-invoice-header">
        <div><div className="text-[#5B6B82]">{tr("perfume.inv.h_customer", "Customer")}</div>
          <div className="font-semibold">{inv.customer_id ? <DocLink tab="receivables" id={inv.customer_id} testId="perfume-invoice-customer">{inv.customer ?? "Customer"}</DocLink> : (inv.customer ?? DASH)}</div></div>
        <div><div className="text-[#5B6B82]">{tr("perfume.inv.h_datedue", "Date · Due")}</div><div>{`${usDate(inv.issue_date)} · ${usDate(inv.due_date)}`}</div></div>
        <div><div className="text-[#5B6B82]">{tr("perfume.inv.h_so", "Sales order")}</div><div>{inv.so_id ? <DocLink tab="orders" id={inv.so_id} testId="perfume-invoice-so">{inv.so_number ?? "SO"}</DocLink> : "No SO"}</div></div>
        <div><div className="text-[#5B6B82]">{tr("perfume.inv.h_total", "Total")}</div><div className="font-semibold tabular-nums">{money(inv.total_cents)}</div></div>
        <div><div className="text-[#5B6B82]">{tr("perfume.inv.h_paid", "Paid")}</div><div className="tabular-nums">{money(inv.paid_cents)}</div></div>
        <div><div className="text-[#5B6B82]">{tr("perfume.inv.h_open", "Open")}</div><div className="font-semibold tabular-nums">{money(inv.open_cents)}</div></div>
        <div><div className="text-[#5B6B82]">{tr("perfume.inv.h_memo", "Memo")}</div><div>{inv.memo ?? DASH}</div></div>
      </div>
      <ParityTable selectable rows={lines} rowKey={(l) => l.id} storageKey="perfume-invoice-lines-v1" cardTitle title={tr("perfume.inv.lines", "Lines")} emptyText="No lines."
        columns={[
          { className: "text-left", cellClass: "text-left", key: "account_name", sortable: true, label: "Account", render: (l) => (l.account_id
            ? <EntityLink kind="perfume_account" id={l.account_id} label={formatAccountDisplayLabel({ account_number: l.income_account_number, account_name: l.income_account_name ?? "" })} />
            : DASH), exportValue: (l) => l.income_account_name ?? "" },
          { className: "text-left", cellClass: "text-left", key: "description", sortable: true, label: "Description", render: (l) => l.description ?? DASH, exportValue: (l) => l.description ?? "" },
          { key: "quantity", sortable: true, label: "Qty", kind: "number", cellClass: "text-right tabular-nums", render: (l) => l.quantity?.toLocaleString("en-US") ?? DASH, exportValue: (l) => l.quantity ?? 0 },
          { key: "unit_amount_cents", sortable: true, label: "Unit price", kind: "number", cellClass: "text-right tabular-nums", render: (l) => l.unit_amount_cents != null ? money(l.unit_amount_cents) : DASH, exportValue: (l) => (l.unit_amount_cents ?? 0) / 100 },
          { key: "amount_cents", sortable: true, label: "Amount", kind: "number", cellClass: "text-right tabular-nums", render: (l) => money(l.amount_cents), exportValue: (l) => l.amount_cents / 100 },
        ]} />
      <ParityTable selectable rows={payments} rowKey={(p) => p.id} storageKey="perfume-invoice-payments-v1" cardTitle title={tr("perfume.inv.payments", "Payments received")} emptyText="No payments received yet."
        columns={[
          { key: "payment_date", sortable: true, label: "Date", cellClass: "text-right tabular-nums", render: (p) => usDate(p.payment_date), exportValue: (p) => p.payment_date ?? "" },
          { className: "text-left", cellClass: "text-left", key: "deposited_to_account_name", sortable: true, label: "Bank", render: (p) => p.deposited_to_account_name ?? DASH, exportValue: (p) => p.deposited_to_account_name ?? "" },
          { className: "text-left", cellClass: "text-left", key: "method", sortable: true, label: "Method", render: (p) => `${p.method ?? ""}${p.reference ? ` · ${p.reference}` : ""}`, exportValue: (p) => p.method ?? "" },
          { key: "amount_cents", sortable: true, label: "Amount", kind: "number", cellClass: "text-right tabular-nums", render: (p) => money(p.amount_cents), exportValue: (p) => p.amount_cents / 100 },
          { className: "text-left", cellClass: "text-left", key: "voided", sortable: true, label: "Status", render: (p) => (p.voided ? "Voided" : "Posted"), exportValue: (p) => (p.voided ? "Voided" : "Posted") },
        ]} />
      {credits.length ? <div className="text-xs" data-testid="perfume-invoice-credits">{`Credit memos applied: ${credits.map((c) => `${c.display_id ?? "credit"} ${money(c.applied_cents)} (${usDate(c.applied_at)})`).join(" · ")}`}</div> : null}
      <div className="space-y-1" data-testid="perfume-invoice-journal">
        <div className="text-section-header">{tr("perfume.inv.journal", "Transaction journal")}</div>
        {journal.length === 0 ? <div className="text-xs">{tr("perfume.inv.not_posted", "Not posted to the books yet.")}</div> : journal.map((j) => (
          <ParityTable selectable key={j.id} rows={j.lines} rowKey={(l) => `${j.id}-${l.line_sequence}`} storageKey="perfume-invoice-journal-v1" cardTitle
            title={`${j.kind === "payment" ? "Payment" : "Invoice"} · ${usDate(j.entry_date)} · ${j.memo ?? ""} · ${j.status}`}
            columns={[
              { className: "text-left", cellClass: "text-left", key: "account_name", sortable: true, label: "Account", render: (l) => (
                <EntityLink kind="perfume_account" id={l.account_id ?? ""} label={formatAccountDisplayLabel({ account_number: l.account_number, account_name: l.account_name ?? "" })} />),
                exportValue: (l) => l.account_name ?? "" },
              { className: "text-left", cellClass: "text-left", key: "description", sortable: true, label: "Description", render: (l) => l.description ?? "", exportValue: (l) => l.description ?? "" },
              { key: "debit_cents", sortable: true, label: "Debit", kind: "number", cellClass: "text-right tabular-nums", render: (l) => (l.debit_cents ? money(l.debit_cents) : ""), exportValue: (l) => l.debit_cents / 100 },
              { key: "credit_cents", sortable: true, label: "Credit", kind: "number", cellClass: "text-right tabular-nums", render: (l) => (l.credit_cents ? money(l.credit_cents) : ""), exportValue: (l) => l.credit_cents / 100 },
            ]} />))}
      </div>
      {receivePayment && co.id ? (
        <PaymentEntry acctId={co.id} customerId={inv.customer_id ?? ""} open={openInv} onDone={async () => { setReceivePayment(false); await d.refetch(); onChanged(); }} />
      ) : null}
      {voiding ? (
        <VoidReasonModal open companyId={co.id} title={`Void invoice ${inv.display_id ?? ""}`} entityRef={inv.display_id ?? undefined}
          onClose={() => setVoiding(false)} onSubmit={doVoid} submitLabel={tr("perfume.inv.void", "Void invoice")} />
      ) : null}
    </section>
  );
}
