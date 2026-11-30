/**
 * TIO Perfumes · Vendors › Bills (owner 2026-11-29 22:52 CT: "The priorities need to be all the bills screens engines tabs … left hand side
 * text … combo box filters the creators wizards the linkage"). QuickBooks Vendors › Bills for ScentsX, inside the perfume workspace:
 *   · Bills list — every bill (Open / Overdue / Paid / Voided tiles filter it), vendor + status comboboxes, dates, search; text left-aligned.
 *   · Bill page — header, lines and their accounts, PO, payments (bank, method, check), vendor credits applied and the transaction journal
 *     (every debit / credit that posted it); Pay, Void, back to the list.
 *   · Enter bill — the creator for bills without a PO (freight, customs broker, rent, utilities): vendor combobox + "New vendor", lines coded
 *     to ScentsX accounts, terms → due date.
 *   · Pay bills — pick open bills across vendors and pay them in one run (one check per vendor, or ACH / wire per bill).
 * Every write goes through the ONE bill engine (POST /api/v1/accounting/bills, /bills/:id/pay, /bills/:id/void, /api/v1/checks/pay-bills).
 */
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Modal } from "../../components/Modal";
import { ParityTable } from "../../components/parity/ParityTable";
import { KpiCard } from "../../components/layout/KpiCard";
import { MoneyInput } from "../../components/forms/MoneyInput";
import { DatePicker } from "../../components/forms/DatePicker";
import { ListErrorState } from "../../components/ListErrorState";
import { SelectCombobox } from "../../components/Combobox";
import { MultiSelectDropdown } from "../../components/forms/MultiSelectDropdown";
import { useToast } from "../../components/Toast";
import { EntityLink } from "../../components/shared/EntityLink";
import { userFacingApiError } from "../../lib/api-error-message";
import { formatUsdCents } from "../../lib/money";
import { formatAccountDisplayLabel } from "../../lib/show-account-numbers";
import { createVendorBill, payVendorBill, voidVendorBill, type BillPaymentMethod } from "../../api/accounting";
import { payCheckBills } from "../../api/checks";
import { createVendorCredit } from "../../api/vendor-credits";
import {
  createScentsxVendor, getScentsxBill, getScentsxCompany, listScentsxBankAccounts, listScentsxBillAccounts, listScentsxBills, listScentsxBillVendors,
  type ScentsxBillRow, type ScentsxBillStatusFilter,
} from "../../api/scentsx";
import { ctl, DASH, DocLink, usDate, useOpenDoc } from "./perfumeDocParts";
import { tr } from "./perfumeI18n";

const money = (c: number) => formatUsdCents(c);
const todayCT = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const addDays = (d: string, n: number) => new Date(new Date(`${d}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const STATUS_LABEL: Record<ScentsxBillRow["status"], string> = { open: "Open", partial: "Partly paid", paid: "Paid", voided: "Voided" };
const TERMS = [{ v: "0", l: "Due on receipt" }, { v: "15", l: "Net 15" }, { v: "30", l: "Net 30" }, { v: "45", l: "Net 45" }, { v: "60", l: "Net 60" }];

function useScentsxCompanyId() {
  const co = useQuery({ queryKey: ["scentsx", "company"], queryFn: getScentsxCompany, staleTime: 300_000 });
  return { id: co.data?.company.id ?? "", query: co };
}

export function PerfumeBillsPanel() {
  const { openId, open } = useOpenDoc();
  const [creating, setCreating] = useState(false);
  const [paying, setPaying] = useState(false);
  const [crediting, setCrediting] = useState(false);
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["scentsx", "bills"] });
  return (
    <div className="space-y-3" data-testid="perfume-bills-panel">
      {openId ? <BillPage key={openId} id={openId} onBack={() => open("bills", "")} onChanged={refresh} />
        : <BillsList onEnter={() => setCreating(true)} onPay={() => setPaying(true)} onCredit={() => setCrediting(true)} onOpen={(id) => open("bills", id)} />}
      {creating ? <EnterBill onClose={() => setCreating(false)} onSaved={(id) => { setCreating(false); void refresh(); open("bills", id); }} /> : null}
      {paying ? <PayBills onClose={() => setPaying(false)} onDone={() => { setPaying(false); void refresh(); }} /> : null}
      {crediting ? <EnterVendorCredit onClose={() => setCrediting(false)} onSaved={(vendorId) => { setCrediting(false); void refresh(); open("payables", vendorId); }} /> : null}
    </div>
  );
}

function BillsList({ onEnter, onPay, onCredit, onOpen }: { onEnter: () => void; onPay: () => void; onCredit: () => void; onOpen: (id: string) => void }) {
  const [status, setStatus] = useState<ScentsxBillStatusFilter>("all");
  const [params] = useSearchParams();
  // Deep link: ?vendor=<book vendor id[,…]> or ?perfume_vendor=<perfume vendor id> (Vendor ranking, vendor cards) opens the list on those vendors.
  const [vendorIds, setVendorIds] = useState<string[]>(() => (params.get("vendor") ?? "").split(",").filter(Boolean));
  const linkedPerfumeVendor = params.get("perfume_vendor");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const vendors = useQuery({ queryKey: ["scentsx", "bill-vendors"], queryFn: listScentsxBillVendors, staleTime: 60_000 });
  useEffect(() => {
    if (!linkedPerfumeVendor || !vendors.data) return;
    const ids = vendors.data.vendors.filter((v) => v.perfume_vendor_id === linkedPerfumeVendor).map((v) => v.id);
    if (ids.length) setVendorIds(ids);
  }, [linkedPerfumeVendor, vendors.data]);
  const bills = useQuery({ queryKey: ["scentsx", "bills", status, vendorIds, from, to, search], queryFn: () => listScentsxBills({ status, vendor_ids: vendorIds, from: from || undefined, to: to || undefined, search }) });
  const k = bills.data?.counts;
  const t = bills.data?.totals;
  return (
    <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3" aria-label={tr("perfume.bills.title", "Bills")}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="text-card-title mr-2">{tr("perfume.bills.title", "Bills")}</div>
        <Button type="button" className="h-[32px] px-3 text-xs" onClick={onEnter} data-testid="perfume-bills-enter">{tr("perfume.bills.enter", "+ Enter bill")}</Button>
        <Button type="button" variant="secondary" className="h-[32px] px-3 text-xs" onClick={onPay} data-testid="perfume-bills-pay">{tr("perfume.bills.pay", "Pay bills")}</Button>
        <Button type="button" variant="secondary" className="h-[32px] px-3 text-xs" onClick={onCredit} data-testid="perfume-bills-credit">{tr("perfume.bills.credit", "+ Vendor credit")}</Button>
      </div>
      <div className="grid grid-cols-2 gap-[10px] md:grid-cols-5">
        <KpiCard label={tr("perfume.bills.k_all", "All bills")} number={String(k?.all ?? 0)} onClick={() => setStatus("all")} />
        <KpiCard label={tr("perfume.bills.k_open", "Open")} number={String(k?.open ?? 0)} onClick={() => setStatus("open")} />
        <KpiCard label={tr("perfume.bills.k_overdue", "Overdue")} number={String(k?.overdue ?? 0)} onClick={() => setStatus("overdue")} />
        <KpiCard label={tr("perfume.bills.k_paid", "Paid")} number={String(k?.paid ?? 0)} onClick={() => setStatus("paid")} />
        <KpiCard label={tr("perfume.bills.k_voided", "Voided")} number={String(k?.voided ?? 0)} onClick={() => setStatus("voided")} />
      </div>
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <label className="text-left">{tr("perfume.bills.status", "Status")}
          <SelectCombobox className={`${ctl} block w-[150px]`} value={status} onChange={(e) => setStatus(e.target.value as ScentsxBillStatusFilter)} aria-label="Status" data-testid="perfume-bills-status">
            <option value="all">All bills</option><option value="open">Open</option><option value="overdue">Overdue</option><option value="paid">Paid</option><option value="voided">Voided</option>
          </SelectCombobox>
        </label>
        <MultiSelectDropdown label={tr("perfume.bills.vendor", "Vendor")} allLabel={tr("perfume.bills.all_vendors", "All vendors")} searchable data-testid="perfume-bills-vendor"
          options={(vendors.data?.vendors ?? []).map((v) => ({ value: v.id, label: v.name }))} selected={vendorIds} onChange={setVendorIds} />
        <label className="text-left">{tr("perfume.bills.from", "From")} <DatePicker aria-label="Bills from" value={from} onChange={(v) => setFrom(v || "")} /></label>
        <label className="text-left">{tr("perfume.bills.to", "To")} <DatePicker aria-label="Bills to" value={to} onChange={(v) => setTo(v || "")} /></label>
        <label className="text-left">{tr("perfume.bills.search", "Search")}
          <input className={`${ctl} block w-[200px]`} aria-label="Search bills" placeholder="Bill no., vendor invoice, memo" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="perfume-bills-search" />
        </label>
      </div>
      {t ? <div className="text-xs text-left" data-testid="perfume-bills-totals">{`${bills.data!.rows.length} bills · amount ${money(t.amount_cents)} · open ${money(t.open_cents)} · overdue ${money(t.overdue_cents)}`}</div> : null}
      {bills.isError ? <ListErrorState title={tr("perfume.bills.error", "Couldn't load the bills")} status={0} message={(bills.error as Error)?.message} onRetry={() => void bills.refetch()} /> : (
        <ParityTable<ScentsxBillRow> selectable rows={bills.data?.rows ?? []} rowKey={(r) => r.id} loading={bills.isLoading} storageKey="perfume-bills-v1"
          exportFilename="ScentsX bills" exportExcel emptyText="No bills match — ScentsX opened at $0; enter a bill or bill a purchase order."
          onRowClick={(r) => onOpen(r.id)}
          columns={[
            { className: "text-left", cellClass: "text-left font-semibold", key: "display_id", sortable: true, label: "Bill", render: (r) => (
              <button type="button" className="font-semibold text-[#14314F] underline" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }} data-testid={`perfume-bill-open-${r.id}`}>{r.display_id ?? "Bill"}</button>), exportValue: (r) => r.display_id ?? "" },
            { className: "text-left", cellClass: "text-left", key: "bill_number", sortable: true, label: "Vendor invoice", render: (r) => r.bill_number ?? DASH, exportValue: (r) => r.bill_number ?? "" },
            { className: "text-left", cellClass: "text-left", key: "vendor", sortable: true, label: "Vendor", render: (r) => (r.vendor_id ? <DocLink tab="payables" id={r.vendor_id}>{r.vendor ?? "Vendor"}</DocLink> : (r.vendor ?? DASH)), exportValue: (r) => r.vendor ?? "" },
            { key: "bill_date", sortable: true, label: "Date", cellClass: "text-right tabular-nums", render: (r) => usDate(r.bill_date), exportValue: (r) => r.bill_date },
            { key: "due_date", sortable: true, label: "Due", cellClass: "text-right tabular-nums", render: (r) => <span className={r.overdue ? "font-semibold text-[#B91C1C]" : ""}>{usDate(r.due_date)}</span>, exportValue: (r) => r.due_date },
            { className: "text-left", cellClass: "text-left", key: "po_number", sortable: true, label: "PO", render: (r) => (r.purchase_order_id ? <DocLink tab="purchases" id={r.purchase_order_id}>{r.po_number ?? "PO"}</DocLink> : DASH), exportValue: (r) => r.po_number ?? "" },
            { key: "amount_cents", sortable: true, label: "Amount", kind: "number", cellClass: "text-right tabular-nums", render: (r) => money(r.amount_cents), exportValue: (r) => r.amount_cents / 100 },
            { key: "paid_cents", sortable: true, label: "Paid", kind: "number", cellClass: "text-right tabular-nums", render: (r) => money(r.paid_cents), exportValue: (r) => r.paid_cents / 100 },
            { key: "open_cents", sortable: true, label: "Open", kind: "number", cellClass: "text-right tabular-nums font-semibold", render: (r) => money(r.open_cents), exportValue: (r) => r.open_cents / 100 },
            { className: "text-left", cellClass: "text-left", key: "status", sortable: true, label: "Status", render: (r) => (r.overdue ? `${STATUS_LABEL[r.status]} · ${r.days_past_due} days late` : STATUS_LABEL[r.status]), exportValue: (r) => r.status },
          ]}
        />
      )}
    </section>
  );
}

function BillPage({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged: () => void }) {
  const { pushToast } = useToast();
  const co = useScentsxCompanyId();
  const d = useQuery({ queryKey: ["scentsx", "bills", "one", id], queryFn: () => getScentsxBill(id) });
  const [pay, setPay] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  if (d.isError) return <ListErrorState title={tr("perfume.bills.one_error", "Couldn't load the bill")} status={0} message={(d.error as Error)?.message} onRetry={() => void d.refetch()} />;
  if (!d.data) return <div className="text-xs text-left">{tr("common.loading", "Loading…")}</div>;
  const { bill: b, lines, payments, credits, journal } = d.data;
  const doVoid = async () => {
    setBusy(true);
    try { await voidVendorBill(id, co.id, reason.trim()); pushToast(`Bill ${b.display_id ?? ""} voided — its journal entry was reversed`, "success"); setVoiding(false); await d.refetch(); onChanged(); }
    catch (e) { pushToast(userFacingApiError(e, "Not voided"), "error"); } finally { setBusy(false); }
  };
  return (
    <section className="space-y-3 rounded-[3px] border border-[#D8E0E8] bg-white p-3 text-left" data-testid="perfume-bill-page">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" className="h-[30px] px-2 text-xs" onClick={onBack} data-testid="perfume-bill-back">← {tr("perfume.bills.back", "Bills")}</Button>
        <div className="text-card-title">{`Bill ${b.display_id ?? ""}`}</div>
        <span className="text-xs">{STATUS_LABEL[b.status]}{b.overdue ? ` · ${b.days_past_due} days late` : ""}</span>
        <span className="flex-1" />
        {b.open_cents > 0 ? <Button type="button" className="h-[30px] px-3 text-xs" disabled={!co.id} onClick={() => setPay(true)} data-testid="perfume-bill-pay">{`${tr("perfume.bills.pay_one", "Pay")} ${money(b.open_cents)}`}</Button> : null}
        {b.status !== "voided" ? <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" disabled={!co.id} onClick={() => setVoiding(true)} data-testid="perfume-bill-void">{tr("perfume.bills.void", "Void")}</Button> : null}
      </div>
      {b.status === "voided" ? <div className="rounded-[3px] bg-[#FEF2F2] p-2 text-xs text-[#B91C1C]" data-testid="perfume-bill-voided">{`Voided${b.voided_reason ? ` — ${b.voided_reason}` : ""}`}</div> : null}
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs md:grid-cols-4" data-testid="perfume-bill-header">
        <div><div className="text-[#5B6B82]">Vendor</div><div className="font-semibold">{b.vendor_id ? <DocLink tab="payables" id={b.vendor_id} testId="perfume-bill-vendor">{b.vendor ?? "Vendor"}</DocLink> : (b.vendor ?? DASH)}</div>
          {b.perfume_vendor_id ? <div><DocLink tab="suppliers" id={b.perfume_vendor_id}>Supplier profile</DocLink></div> : null}</div>
        <div><div className="text-[#5B6B82]">Vendor invoice</div><div>{b.bill_number ?? DASH}</div></div>
        <div><div className="text-[#5B6B82]">Bill date · Due</div><div>{`${usDate(b.bill_date)} · ${usDate(b.due_date)}`}</div></div>
        <div><div className="text-[#5B6B82]">Purchase order</div><div>{b.purchase_order_id ? <DocLink tab="purchases" id={b.purchase_order_id} testId="perfume-bill-po">{b.po_number ?? "PO"}</DocLink> : "No PO"}</div></div>
        <div><div className="text-[#5B6B82]">Amount</div><div className="font-semibold tabular-nums">{money(b.amount_cents)}</div></div>
        <div><div className="text-[#5B6B82]">Paid</div><div className="tabular-nums">{money(b.paid_cents)}</div></div>
        <div><div className="text-[#5B6B82]">Open</div><div className="font-semibold tabular-nums">{money(b.open_cents)}</div></div>
        <div><div className="text-[#5B6B82]">Memo</div><div>{b.memo ?? DASH}</div></div>
      </div>
      <ParityTable selectable rows={lines} rowKey={(l) => l.id} storageKey="perfume-bill-lines-v1" cardTitle title="Lines" emptyText="No lines."
        columns={[
          { className: "text-left", cellClass: "text-left", key: "account_name", label: "Account", render: (l) => (l.account_id
            ? <EntityLink kind="perfume_account" id={l.account_id} label={formatAccountDisplayLabel({ account_number: l.account_number, account_name: l.account_name ?? "" })} />
            : DASH), exportValue: (l) => l.account_name ?? "" },
          { className: "text-left", cellClass: "text-left", key: "description", label: "Description", render: (l) => l.description ?? DASH, exportValue: (l) => l.description ?? "" },
          { key: "amount_cents", label: "Amount", kind: "number", cellClass: "text-right tabular-nums", render: (l) => money(l.amount_cents), exportValue: (l) => l.amount_cents / 100 },
        ]} />
      <ParityTable selectable rows={payments} rowKey={(p) => p.id} storageKey="perfume-bill-payments-v1" cardTitle title="Payments" emptyText="No payments yet."
        columns={[
          { key: "date", label: "Date", cellClass: "text-right tabular-nums", render: (p) => usDate(p.date), exportValue: (p) => p.date },
          { className: "text-left", cellClass: "text-left", key: "paid_from", label: "Paid from", render: (p) => p.paid_from ?? DASH, exportValue: (p) => p.paid_from ?? "" },
          { className: "text-left", cellClass: "text-left", key: "method", label: "Method", render: (p) => `${p.method ?? ""}${p.check_number ? ` · check ${p.check_number}` : ""}${p.reference_number ? ` · ${p.reference_number}` : ""}`, exportValue: (p) => p.method ?? "" },
          { key: "amount_cents", label: "Amount", kind: "number", cellClass: "text-right tabular-nums", render: (p) => money(p.amount_cents), exportValue: (p) => p.amount_cents / 100 },
          { className: "text-left", cellClass: "text-left", key: "voided", label: "Status", render: (p) => (p.voided ? `Voided${p.void_reason ? ` · ${p.void_reason}` : ""}` : "Posted"), exportValue: (p) => (p.voided ? "Voided" : "Posted") },
        ]} />
      {credits.length ? <div className="text-xs" data-testid="perfume-bill-credits">{`Vendor credits applied: ${credits.map((c) => `${c.display_id ?? "credit"} ${money(c.applied_cents)} (${usDate(c.applied_at)})`).join(" · ")}`}</div> : null}
      <div className="space-y-1" data-testid="perfume-bill-journal">
        <div className="text-section-header">{tr("perfume.bills.journal", "Transaction journal")}</div>
        {journal.length === 0 ? <div className="text-xs">Not posted to the books yet.</div> : journal.map((j) => (
          <ParityTable selectable key={j.id} rows={j.lines} rowKey={(l) => `${j.id}-${l.line_sequence}`} storageKey="perfume-bill-journal-v1" cardTitle
            title={`${j.kind === "payment" ? "Payment" : "Bill"} · ${usDate(j.entry_date)} · ${j.memo ?? ""} · ${j.status}`}
            columns={[
              { className: "text-left", cellClass: "text-left", key: "account_name", label: "Account", render: (l) => (
                <EntityLink kind="perfume_account" id={l.account_id ?? ""} label={formatAccountDisplayLabel({ account_number: l.account_number, account_name: l.account_name ?? "" })} />),
                exportValue: (l) => l.account_name ?? "" },
              { className: "text-left", cellClass: "text-left", key: "description", label: "Description", render: (l) => l.description ?? "", exportValue: (l) => l.description ?? "" },
              { key: "debit_cents", label: "Debit", kind: "number", cellClass: "text-right tabular-nums", render: (l) => (l.debit_cents ? money(l.debit_cents) : ""), exportValue: (l) => l.debit_cents / 100 },
              { key: "credit_cents", label: "Credit", kind: "number", cellClass: "text-right tabular-nums", render: (l) => (l.credit_cents ? money(l.credit_cents) : ""), exportValue: (l) => l.credit_cents / 100 },
            ]} />))}
      </div>
      {pay ? <PayOne billId={id} companyId={co.id} openCents={b.open_cents} onClose={() => setPay(false)} onDone={async () => { setPay(false); await d.refetch(); onChanged(); }} /> : null}
      {voiding ? (
        <Modal open onClose={() => setVoiding(false)} title={`Void bill ${b.display_id ?? ""}`} size="md" variant="drawer" data-testid="perfume-bill-void-modal">
          <div className="space-y-3 text-xs text-left">
            <p>Voiding reverses the bill's journal entry. A bill with payments must have its payments voided first.</p>
            <label className="block">Reason *<input className={`${ctl} block w-full`} aria-label="Void reason" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="perfume-bill-void-reason" /></label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" className="h-[32px] px-3 text-xs" onClick={() => setVoiding(false)}>Cancel</Button>
              <Button type="button" className="h-[32px] px-3 text-xs" disabled={busy || reason.trim().length < 3} onClick={() => void doVoid()} data-testid="perfume-bill-void-save">Void bill</Button>
            </div>
          </div>
        </Modal>) : null}
    </section>
  );
}

function BankAndMethod({ bankId, setBankId, method, setMethod, refNo, setRefNo, methods }: {
  bankId: string; setBankId: (v: string) => void; method: BillPaymentMethod; setMethod: (m: BillPaymentMethod) => void; refNo: string; setRefNo: (v: string) => void; methods: BillPaymentMethod[];
}) {
  const banks = useQuery({ queryKey: ["scentsx", "bank-accounts"], queryFn: listScentsxBankAccounts, staleTime: 60_000 });
  return (
    <div className="flex flex-wrap gap-2 text-left">
      <label className="block">Pay from *
        <SelectCombobox className={`${ctl} block w-[240px]`} value={bankId} onChange={(e) => setBankId(e.target.value)} aria-label="Pay from" data-testid="perfume-bills-bank">
          <option value="">Select the bank…</option>
          {(banks.data?.banks ?? []).map((b) => <option key={b.id} value={b.id}>{formatAccountDisplayLabel({ account_number: b.account_number, account_name: b.name })}</option>)}
        </SelectCombobox>
      </label>
      <label className="block">Method
        <SelectCombobox className={`${ctl} block w-[130px]`} value={method} onChange={(e) => setMethod(e.target.value as BillPaymentMethod)} aria-label="Method" data-testid="perfume-bills-method">
          {methods.map((m) => <option key={m} value={m}>{m === "ach" ? "ACH" : m[0]!.toUpperCase() + m.slice(1)}</option>)}
        </SelectCombobox>
      </label>
      <label className="block">{method === "check" ? "Check no. *" : "Reference"}
        <input className={`${ctl} block w-[140px]`} aria-label={method === "check" ? "Check no." : "Reference"} value={refNo} onChange={(e) => setRefNo(e.target.value)} data-testid="perfume-bills-ref" />
      </label>
    </div>
  );
}

function PayOne({ billId, companyId, openCents, onClose, onDone }: { billId: string; companyId: string; openCents: number; onClose: () => void; onDone: () => Promise<void> }) {
  const { pushToast } = useToast();
  const [bankId, setBankId] = useState("");
  const [method, setMethod] = useState<BillPaymentMethod>("check");
  const [refNo, setRefNo] = useState("");
  const [cents, setCents] = useState<number | null>(openCents);
  const [date, setDate] = useState(todayCT());
  const [busy, setBusy] = useState(false);
  const ok = Boolean(bankId) && (cents ?? 0) > 0 && (cents ?? 0) <= openCents && (method !== "check" || Boolean(refNo.trim()));
  const go = async () => {
    setBusy(true);
    try {
      await payVendorBill(billId, companyId, { payment_date: date, amount_cents: cents!, payment_method: method, from_bank_account_id: bankId,
        ...(method === "check" ? { check_number: refNo.trim() } : refNo.trim() ? { reference_number: refNo.trim() } : {}) });
      pushToast(`Paid ${money(cents!)}`, "success"); await onDone();
    } catch (e) { pushToast(userFacingApiError(e, "Not paid"), "error"); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Pay bill" size="md" variant="drawer" drawerWidth="wide" data-testid="perfume-bill-pay-modal">
      <div className="space-y-3 text-xs text-left">
        <label className="block">Amount * (open {money(openCents)})<MoneyInput className="block w-[160px]" ariaLabel="Payment amount" valueCents={cents} onChangeCents={setCents} /></label>
        <label className="block">Date<DatePicker aria-label="Payment date" value={date} onChange={(v) => setDate(v || todayCT())} /></label>
        <BankAndMethod bankId={bankId} setBankId={setBankId} method={method} setMethod={setMethod} refNo={refNo} setRefNo={setRefNo} methods={["check", "ach", "wire", "cash"]} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" className="h-[32px] px-3 text-xs" onClick={onClose}>Cancel</Button>
          <Button type="button" className="h-[32px] px-3 text-xs" disabled={busy || !ok} onClick={() => void go()} data-testid="perfume-bill-pay-save">{`Pay ${ok ? money(cents!) : ""}`}</Button>
        </div>
      </div>
    </Modal>
  );
}

type DraftLine = { key: number; account_id: string; description: string; cents: number | null };
let seq = 1;

function EnterBill({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const { pushToast } = useToast();
  const co = useScentsxCompanyId();
  const vendors = useQuery({ queryKey: ["scentsx", "bill-vendors"], queryFn: listScentsxBillVendors, staleTime: 60_000 });
  const accounts = useQuery({ queryKey: ["scentsx", "bill-accounts"], queryFn: listScentsxBillAccounts, staleTime: 300_000 });
  const [vendorId, setVendorId] = useState("");
  const [newVendor, setNewVendor] = useState<string | null>(null);
  const [billNo, setBillNo] = useState("");
  const [billDate, setBillDate] = useState(todayCT());
  const [terms, setTerms] = useState("30");
  const [memo, setMemo] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([{ key: seq++, account_id: "", description: "", cents: null }]);
  const [busy, setBusy] = useState(false);
  const total = lines.reduce((t, l) => t + (l.cents ?? 0), 0);
  const dueDate = addDays(billDate, Number(terms));
  const linesOk = lines.length > 0 && lines.every((l) => l.account_id && (l.cents ?? 0) > 0);
  const ok = Boolean(co.id) && Boolean(vendorId) && Boolean(billNo.trim()) && linesOk;
  const setLine = (key: number, patch: Partial<DraftLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addVendor = async () => {
    if (!newVendor?.trim()) return;
    setBusy(true);
    try {
      const v = await createScentsxVendor(co.id, newVendor.trim());
      const id = v.id ?? v.vendor?.id;
      if (!id) throw new Error("The vendor was created but its id did not come back");
      await vendors.refetch(); setVendorId(id); setNewVendor(null); pushToast(`Vendor ${newVendor.trim()} added`, "success");
    } catch (e) { pushToast(userFacingApiError(e, "Vendor not added"), "error"); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    try {
      const r = await createVendorBill(co.id, { vendor_id: vendorId, bill_number: billNo.trim(), bill_date: billDate, due_date: dueDate, amount_cents: total,
        memo: memo.trim() || undefined, lines: lines.map((l) => ({ account_id: l.account_id, amount_cents: l.cents!, description: l.description.trim() || undefined })) });
      pushToast(`Bill entered · ${money(total)}`, "success"); onSaved(r.bill.id);
    } catch (e) { pushToast(userFacingApiError(e, "Bill not saved"), "error"); } finally { setBusy(false); }
  };
  const acctOptions = useMemo(() => (accounts.data?.accounts ?? []).map((a) => <option key={a.id} value={a.id}>{formatAccountDisplayLabel({ account_number: a.account_number, account_name: a.account_name })}</option>), [accounts.data]);
  return (
    <Modal open onClose={onClose} title="Enter bill" size="lg" variant="drawer" drawerWidth="wide" data-testid="perfume-enter-bill">
      <div className="space-y-3 text-xs text-left">
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">Vendor *
            <SelectCombobox className={`${ctl} block w-[280px]`} value={vendorId} onChange={(e) => setVendorId(e.target.value)} aria-label="Vendor" data-testid="perfume-enter-bill-vendor">
              <option value="">Select the vendor…</option>
              {(vendors.data?.vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </SelectCombobox>
          </label>
          {newVendor === null ? <Button type="button" variant="secondary" className="h-[30px] px-2 text-xs" onClick={() => setNewVendor("")} data-testid="perfume-enter-bill-new-vendor">+ New vendor</Button> : (
            <span className="flex items-end gap-1">
              <label className="block">New vendor name<input className={`${ctl} block w-[200px]`} aria-label="New vendor name" value={newVendor} onChange={(e) => setNewVendor(e.target.value)} data-testid="perfume-enter-bill-new-vendor-name" /></label>
              <Button type="button" className="h-[30px] px-2 text-xs" disabled={busy || !newVendor.trim()} onClick={() => void addVendor()} data-testid="perfume-enter-bill-new-vendor-save">Add</Button>
            </span>)}
        </div>
        <div className="flex flex-wrap gap-2">
          <label className="block">Vendor invoice no. *<input className={`${ctl} block w-[160px]`} aria-label="Vendor invoice no." value={billNo} onChange={(e) => setBillNo(e.target.value)} data-testid="perfume-enter-bill-no" /></label>
          <label className="block">Bill date<DatePicker aria-label="Bill date" value={billDate} onChange={(v) => setBillDate(v || todayCT())} /></label>
          <label className="block">Terms
            <SelectCombobox className={`${ctl} block w-[150px]`} value={terms} onChange={(e) => setTerms(e.target.value)} aria-label="Terms" data-testid="perfume-enter-bill-terms">
              {TERMS.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
            </SelectCombobox>
          </label>
          <div className="block"><div>Due</div><div className="pt-2 font-semibold" data-testid="perfume-enter-bill-due">{usDate(dueDate)}</div></div>
        </div>
        <div className="grid grid-cols-[320px_1fr_140px_24px] items-end gap-2" role="group" aria-label="Bill lines" data-testid="perfume-enter-bill-lines">
          <div className="font-semibold">Account *</div><div className="font-semibold">Description</div><div className="text-right font-semibold">Amount *</div><div />
          {lines.map((l, i) => (
            <div key={l.key} className="contents">
              <SelectCombobox className={`${ctl} block w-[310px]`} value={l.account_id} onChange={(e) => setLine(l.key, { account_id: e.target.value })} aria-label={`Account line ${i + 1}`} data-testid={`perfume-enter-bill-account-${i}`}>
                <option value="">Select the account…</option>{acctOptions}</SelectCombobox>
              <input className={`${ctl} block w-full`} aria-label={`Description line ${i + 1}`} value={l.description} onChange={(e) => setLine(l.key, { description: e.target.value })} data-testid={`perfume-enter-bill-desc-${i}`} />
              <MoneyInput className="ml-auto block w-[130px]" ariaLabel={`Amount line ${i + 1}`} valueCents={l.cents} onChangeCents={(v) => setLine(l.key, { cents: v })} />
              <button type="button" aria-label={`Remove line ${i + 1}`} className="px-1 text-[#9CA3AF] hover:text-[#B91C1C]" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>×</button>
            </div>))}
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" className="h-[28px] px-2 text-xs" onClick={() => setLines((ls) => [...ls, { key: seq++, account_id: "", description: "", cents: null }])} data-testid="perfume-enter-bill-add-line">+ Line</Button>
          <span className="flex-1" />
          <span className="font-semibold" data-testid="perfume-enter-bill-total">{`Total ${money(total)}`}</span>
        </div>
        <label className="block">Memo<input className={`${ctl} block w-full`} aria-label="Memo" value={memo} onChange={(e) => setMemo(e.target.value)} /></label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" className="h-[32px] px-3 text-xs" onClick={onClose}>Cancel</Button>
          <Button type="button" className="h-[32px] px-3 text-xs" disabled={busy || !ok} onClick={() => void save()} data-testid="perfume-enter-bill-save">{`Save bill ${ok ? money(total) : ""}`}</Button>
        </div>
      </div>
    </Modal>
  );
}

function PayBills({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { pushToast } = useToast();
  const co = useScentsxCompanyId();
  const open = useQuery({ queryKey: ["scentsx", "bills", "pay-run"], queryFn: () => listScentsxBills({ status: "open" }) });
  const [picked, setPicked] = useState<Record<string, number>>({});
  const [bankId, setBankId] = useState("");
  const [method, setMethod] = useState<BillPaymentMethod>("check");
  const [refNo, setRefNo] = useState("");
  const [date, setDate] = useState(todayCT());
  const [busy, setBusy] = useState(false);
  const rows = open.data?.rows ?? [];
  const chosen = rows.filter((r) => (picked[r.id] ?? 0) > 0);
  const total = chosen.reduce((t, r) => t + picked[r.id]!, 0);
  const byVendor = new Map<string, ScentsxBillRow[]>();
  for (const r of chosen) byVendor.set(r.vendor_id ?? "", [...(byVendor.get(r.vendor_id ?? "") ?? []), r]);
  const missingVendor = chosen.some((r) => !r.vendor_id);
  const ok = Boolean(co.id) && Boolean(bankId) && chosen.length > 0 && !missingVendor && (method !== "check" || /^\d+$/.test(refNo.trim()));
  const go = async () => {
    setBusy(true);
    let done = 0;
    try {
      if (method === "check") {
        // One check per vendor, numbered from the first check no. (QuickBooks Pay Bills → Print checks).
        let n = Number(refNo.trim());
        for (const [vendor, bills] of byVendor) {
          await payCheckBills({ operating_company_id: co.id, payee_kind: "vendor", payee_id: vendor, bank_account_id: bankId, check_date: date, check_number: String(n++),
            applications: bills.map((b) => ({ bill_id: b.id, amount_cents: picked[b.id]! })) });
          done += bills.length;
        }
      } else {
        for (const b of chosen) {
          await payVendorBill(b.id, co.id, { payment_date: date, amount_cents: picked[b.id]!, payment_method: method, from_bank_account_id: bankId, ...(refNo.trim() ? { reference_number: refNo.trim() } : {}) });
          done += 1;
        }
      }
      pushToast(`Paid ${done} bill${done === 1 ? "" : "s"} · ${money(total)}`, "success"); onDone();
    } catch (e) {
      pushToast(userFacingApiError(e, done ? `${done} bill(s) paid, then a payment was refused` : "Not paid"), "error");
      if (done) onDone();
    } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Pay bills" size="lg" variant="drawer" drawerWidth="wide" data-testid="perfume-pay-bills">
      <div className="space-y-3 text-xs text-left">
        {open.isError ? <ListErrorState title="Couldn't load the open bills" status={0} message={(open.error as Error)?.message} onRetry={() => void open.refetch()} /> : (
          <div className="grid grid-cols-[24px_1.2fr_1.5fr_100px_110px_130px] items-center gap-x-2 gap-y-1" role="group" aria-label="Open bills" data-testid="perfume-pay-bills-list">
            <div /><div className="font-semibold">Bill</div><div className="font-semibold">Vendor</div><div className="text-right font-semibold">Due</div><div className="text-right font-semibold">Open</div><div className="text-right font-semibold">Pay</div>
            {rows.length === 0 ? <div className="col-span-6">No open bills.</div> : rows.map((r) => (
              <div key={r.id} className="contents">
                <input type="checkbox" aria-label={`Pay bill ${r.display_id ?? r.bill_number ?? ""}`} checked={(picked[r.id] ?? 0) > 0}
                  onChange={(e) => setPicked((p) => ({ ...p, [r.id]: e.target.checked ? r.open_cents : 0 }))} data-testid={`perfume-pay-bills-pick-${r.id}`} />
                <div><DocLink tab="bills" id={r.id}>{r.display_id ?? "Bill"}</DocLink>{r.bill_number ? ` · ${r.bill_number}` : ""}</div>
                <div>{r.vendor_id ? <DocLink tab="payables" id={r.vendor_id}>{r.vendor ?? "Vendor"}</DocLink> : (r.vendor ?? DASH)}</div>
                <div className={`text-right tabular-nums ${r.overdue ? "font-semibold text-[#B91C1C]" : ""}`}>{usDate(r.due_date)}</div>
                <div className="text-right tabular-nums">{money(r.open_cents)}</div>
                <MoneyInput className="ml-auto block w-[120px]" ariaLabel={`Pay amount ${r.display_id ?? r.bill_number ?? ""}`} valueCents={picked[r.id] ?? null}
                  onChangeCents={(v) => setPicked((p) => ({ ...p, [r.id]: Math.min(Math.max(v ?? 0, 0), r.open_cents) }))} />
              </div>))}
          </div>)}
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">Payment date<DatePicker aria-label="Pay bills date" value={date} onChange={(v) => setDate(v || todayCT())} /></label>
          <BankAndMethod bankId={bankId} setBankId={setBankId} method={method} setMethod={setMethod} refNo={refNo} setRefNo={setRefNo} methods={["check", "ach", "wire"]} />
        </div>
        {missingVendor ? <div className="font-semibold text-[#B91C1C]">A picked bill has no vendor on the books — open it and fix the vendor first.</div> : null}
        <div className="flex items-center justify-end gap-2">
          <span className="font-semibold" data-testid="perfume-pay-bills-total">{`${chosen.length} bills · ${byVendor.size} vendor${byVendor.size === 1 ? "" : "s"} · ${money(total)}${method === "check" ? ` · ${byVendor.size} check${byVendor.size === 1 ? "" : "s"}` : ""}`}</span>
          <Button type="button" variant="secondary" className="h-[32px] px-3 text-xs" onClick={onClose}>Cancel</Button>
          <Button type="button" className="h-[32px] px-3 text-xs" disabled={busy || !ok} onClick={() => void go()} data-testid="perfume-pay-bills-save">{`Pay ${ok ? money(total) : ""}`}</Button>
        </div>
      </div>
    </Modal>
  );
}

/** QuickBooks Vendors › Vendor credit: a credit from a vendor (return, price adjustment, overcharge) coded to one account; applied to a bill
 *  from the vendor's Payables account (the one vendor-credit apply engine). Posts Dr A/P / Cr the account through POST /accounting/vendor-credits. */
function EnterVendorCredit({ onClose, onSaved }: { onClose: () => void; onSaved: (vendorId: string) => void }) {
  const { pushToast } = useToast();
  const co = useScentsxCompanyId();
  const vendors = useQuery({ queryKey: ["scentsx", "bill-vendors"], queryFn: listScentsxBillVendors, staleTime: 60_000 });
  const accounts = useQuery({ queryKey: ["scentsx", "bill-accounts"], queryFn: listScentsxBillAccounts, staleTime: 300_000 });
  const [vendorId, setVendorId] = useState("");
  const [date, setDate] = useState(todayCT());
  const [accountId, setAccountId] = useState("");
  const [cents, setCents] = useState<number | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const ok = Boolean(co.id) && Boolean(vendorId) && Boolean(accountId) && (cents ?? 0) > 0 && notes.trim().length >= 3;
  const save = async () => {
    setBusy(true);
    try {
      await createVendorCredit(co.id, { vendor_id: vendorId, issue_date: date, amount_cents: cents!, coa_account_id: accountId, notes: notes.trim() });
      pushToast(`Vendor credit ${money(cents!)} saved — apply it to a bill from the vendor's account`, "success"); onSaved(vendorId);
    } catch (e) { pushToast(userFacingApiError(e, "Vendor credit not saved"), "error"); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={tr("perfume.vcredit.title", "Vendor credit")} size="md" variant="drawer" drawerWidth="wide" data-testid="perfume-vendor-credit">
      <div className="space-y-3 text-xs text-left">
        <label className="block">{tr("perfume.vcredit.vendor", "Vendor *")}
          <SelectCombobox className={`${ctl} block w-[300px]`} value={vendorId} onChange={(e) => setVendorId(e.target.value)} aria-label={tr("perfume.vcredit.vendor_aria", "Vendor")} data-testid="perfume-vendor-credit-vendor">
            <option value="">{tr("perfume.vcredit.pick_vendor", "Select the vendor…")}</option>
            {(vendors.data?.vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </SelectCombobox>
        </label>
        <div className="flex flex-wrap gap-2">
          <label className="block">{tr("perfume.vcredit.date", "Date")}<DatePicker aria-label={tr("perfume.vcredit.date_aria", "Credit date")} value={date} onChange={(v) => setDate(v || todayCT())} /></label>
          <label className="block">{tr("perfume.vcredit.amount", "Amount *")}<MoneyInput className="block w-[150px]" ariaLabel="Credit amount" valueCents={cents} onChangeCents={setCents} /></label>
        </div>
        <label className="block">{tr("perfume.vcredit.account", "Account credited * (the return / adjustment)")}
          <SelectCombobox className={`${ctl} block w-[320px]`} value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label={tr("perfume.vcredit.account_aria", "Account credited")} data-testid="perfume-vendor-credit-account">
            <option value="">{tr("perfume.vcredit.pick_account", "Select the account…")}</option>
            {(accounts.data?.accounts ?? []).map((a) => <option key={a.id} value={a.id}>{formatAccountDisplayLabel({ account_number: a.account_number, account_name: a.account_name })}</option>)}
          </SelectCombobox>
        </label>
        <label className="block">{tr("perfume.vcredit.reason", "What it is for * (their credit memo no., return, price adjustment)")}
          <input className={`${ctl} block w-full`} aria-label={tr("perfume.vcredit.reason_aria", "Credit reason")} value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="perfume-vendor-credit-notes" />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" className="h-[32px] px-3 text-xs" onClick={onClose}>{tr("perfume.vcredit.cancel", "Cancel")}</Button>
          <Button type="button" className="h-[32px] px-3 text-xs" disabled={busy || !ok} onClick={() => void save()} data-testid="perfume-vendor-credit-save">{`Save credit ${ok ? money(cents!) : ""}`}</Button>
        </div>
      </div>
    </Modal>
  );
}
