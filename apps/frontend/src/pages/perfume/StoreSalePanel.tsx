/**
 * ScentsX · Store sale — L.64.1 (owner 2026-11-29 17:14 CT).
 * One tab per own store (perfume.locations kind='store'). Store fixed by tab — no site picker.
 * Header: store name · ticket no · date/time · cashier · register.
 * Customer box: type customer NO or NAME → search → data fills. Blank = walk-in.
 * Lines grid: item code/UPC → desc, qty, unit price (from /price endpoint), line total.
 * Money column: Subtotal · Tax (from /tax endpoint, with jurisdiction+rate) · TOTAL big · Tender · Change.
 * Labels LEFT-aligned (owner law). Save → POST /api/v1/scentsx/store-sale.
 */
import { useCallback, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { ListErrorState } from "../../components/ListErrorState";
import { MoneyInput } from "../../components/forms/MoneyInput";
import { ParityTable } from "../../components/parity/ParityTable";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { EntityLink } from "../../components/shared/EntityLink";
import { formatUsdCents } from "../../lib/money";
import { getAllAccounts } from "../../api/banking";
import { getScentsxCompany, postStoreSale, getStoreSalePrice, getStoreSaleTax, type StoreSaleLine, type StoreSaleResult } from "../../api/scentsx";
import { listPerfumeSites, listPerfumeContacts, type PerfumeSite, type PerfumeContactRow } from "../../api/perfume";
import { searchPerfumeQuoteItems, type PerfumeQuoteItem } from "../../api/perfume";
import { ctl, money } from "./perfumeDocParts";
import { tr } from "./perfumeI18n";
import { SelectCombobox } from "../../components/Combobox";
import { ExportChoice } from "./perfumeDutyFree";
import { formatAccountDisplayLabel } from "../../lib/show-account-numbers";

type Method = "cash" | "card" | "zelle" | "check" | "other";
interface DraftLine { key: number; item: PerfumeQuoteItem; qty: number; unit_price_cents: number; level: string | null; tax_exempt: boolean }

const todayCT = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const timeCT = () => new Date().toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit" });

const L = {
  LOAD_ERR: "Couldn't load ScentsX",
  ITEM_SRCH: "Item search",
  QTY: "Qty",
  UNIT_PRICE: "Unit price",
  REMOVE: "Remove line",
  SUBTOTAL: "Subtotal",
  TOTAL: "TOTAL",
  CHANGE: "Change",
  CASH: "Cash", CARD: "Card", ZELLE: "Zelle", CHECK: "Check", OTHER: "Other",
  DISMISS: "Dismiss",
  SALE_POSTED: "Sale posted",
  SUB_LBL: "Subtotal", TAX_LBL: "Tax", TOT_LBL: "Total", CHG_LBL: "Change",
  NO_STORES: "No store locations configured. Add stores in Inventory › Sites.",
  CUST_PLACEHOLDER: "Customer no. or name…",
  CUST_SEARCH: "Search customer",
  WALK_IN: "Walk-in",
  REGISTER: "Register",
};

export function StoreSalePanel() {
  const co = useQuery({ queryKey: ["scentsx", "company"], queryFn: getScentsxCompany });
  const sites = useQuery({ queryKey: ["perfume", "inventory", "sites"], queryFn: listPerfumeSites });

  if (co.isError || sites.isError) {
    return <ListErrorState title={L.LOAD_ERR} status={0} message={(co.error ?? sites.error as Error)?.message} onRetry={() => { void co.refetch(); void sites.refetch(); }} />;
  }

  const stores = (sites.data?.sites ?? []).filter((s) => s.kind === "store" && s.own && s.active);

  if (!co.data || !sites.data) return <div className="p-4 text-xs text-[#6B7280]">{tr("scentsx.sale.loading", "Loading…")}</div>;

  if (stores.length === 0) {
    return <div className="p-4 text-xs text-[#B45309]">{L.NO_STORES}</div>;
  }

  return <StoreTabs stores={stores} />;
}

function StoreTabs({ stores }: { stores: PerfumeSite[] }) {
  const [activeIdx, setActiveIdx] = useState(0);
  const store = stores[activeIdx]!;
  return (
    <div className="space-y-0">
      {/* Tab bar */}
      <div className="flex flex-wrap gap-0 border-b border-[#E5E7EB]">
        {stores.map((s, i) => (
          <button
            key={s.code}
            type="button"
            onClick={() => setActiveIdx(i)}
            className={`px-3 py-1.5 text-xs font-medium ${i === activeIdx ? "border-b-2 border-[#1B2333] text-[#1B2333]" : "text-[#6B7280] hover:text-[#1B2333]"}`}
            data-testid={`store-tab-${s.code}`}
          >
            {s.name}
          </button>
        ))}
      </div>
      {/* Active store window — key on store code so state resets when switching tabs */}
      <StoreSaleTab key={store.code} store={store} />
    </div>
  );
}

function StoreSaleTab({ store }: { store: PerfumeSite }) {
  const { pushToast } = useToast();
  const co = useQuery({ queryKey: ["scentsx", "company"], queryFn: getScentsxCompany });
  const coId = co.data?.company.id ?? "";
  const accounts = useQuery({ queryKey: ["banking", "accounts", coId], queryFn: () => getAllAccounts(coId), enabled: Boolean(coId) });

  const [lines, setLines] = useState<DraftLine[]>([]);
  const [contactId, setContactId] = useState<string | null>(null);
  const [contactName, setContactName] = useState<string | null>(null);
  const [contactPhone, setContactPhone] = useState<string | null>(null);
  const [contactCity, setContactCity] = useState<string | null>(null);
  const [contactState, setContactState] = useState<string | null>(null);
  const [bankId, setBankId] = useState<string | null>(null);
  const [forExport, setForExport] = useState<boolean | null>(null);
  const [method, setMethod] = useState<Method>("cash");
  const [tenderCents, setTenderCents] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<StoreSaleResult | null>(null);

  const dutyFreeStore = store.kind === "border_duty_free" || store.kind === "airport_duty_free";
  // Tax query — re-fetches when location, customer, or export choice changes
  const taxQ = useQuery({
    queryKey: ["store-sale-tax", store.code, contactId, forExport],
    queryFn: () => getStoreSaleTax(store.code, contactId, dutyFreeStore ? forExport : null),
    enabled: Boolean(store.code) && (!dutyFreeStore || forExport !== null),
  });

  const subtotalCents = lines.reduce((s, l) => s + l.qty * l.unit_price_cents, 0);
  const taxRate = taxQ.data?.tax.taxable ? taxQ.data.tax.rate_bps : 0;
  const taxCents = Math.round(subtotalCents * taxRate / 10000);
  const totalCents = subtotalCents + taxCents;
  const changeCents = tenderCents != null && tenderCents >= totalCents ? tenderCents - totalCents : 0;

  const accts = (accounts.data?.accounts ?? []) as Array<{ id: unknown; account_name?: unknown; name?: unknown }>;

  const handleAddLine = useCallback(async (item: PerfumeQuoteItem) => {
    const key = Date.now();
    setLines((prev) => [...prev, { key, item, qty: 1, unit_price_cents: item.best?.cents ?? 0, level: null, tax_exempt: false }]);
    try {
      const p = (await getStoreSalePrice(item.id, 1, contactId)).price;
      setLines((prev) => prev.map((l) => l.key === key ? { ...l, unit_price_cents: p?.cents ?? 0, level: p?.level ?? null } : l));
    } catch { /* keep retail price */ }
  }, [contactId]);

  const save = async () => {
    if (!lines.length) { pushToast("Add at least one item", "error"); return; }
    if (dutyFreeStore && forExport === null) { pushToast("Choose For export or Stays in the USA before ringing up", "error"); return; }
    const bankAcctId = bankId ?? String(accts[0]?.id ?? "");
    if (!bankAcctId) { pushToast("Select a deposit account", "error"); return; }
    setBusy(true);
    try {
      const res = await postStoreSale({
        lines: lines.map((l): StoreSaleLine => ({ item_id: l.item.id, qty: l.qty, unit_price_cents: l.unit_price_cents })),
        location_code: store.code,
        contact_company_id: contactId ?? null,
        for_export: dutyFreeStore ? forExport : null,
        payment: { method, bank_account_id: bankAcctId, amount_cents: tenderCents ?? totalCents },
      });
      setReceipt(res.result);
      setLines([]);
      setTenderCents(null);
      setContactId(null);
      setContactName(null);
    } catch (e) {
      pushToast(userFacingApiError(e, "Sale failed"), "error");
    } finally {
      setBusy(false);
    }
  };

  const taxLabel = taxQ.data
    ? taxQ.data.tax.taxable
      ? `Tax — ${taxQ.data.tax.jurisdiction ?? ""} ${(taxQ.data.tax.rate_bps / 100).toFixed(2)}%`
      : "Tax — none"
    : taxQ.isError ? "Tax — not configured" : "Tax — loading…";


  return (
    <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3 text-xs" data-testid={`store-sale-${store.code}`}>
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3 border-b border-[#F3F4F6] pb-2">
        <span className="text-card-title font-semibold">{store.name} · {tr("scentsx.sale.header_sale", "STORE SALE")}</span>
        <span className="text-[#9CA3AF]">{todayCT()} {timeCT()}</span>
        <span className="ml-auto flex items-center gap-2 text-[#9CA3AF]">
          {tr("scentsx.sale.cashier", "Cashier")} · {tr("scentsx.sale.register", "Register 1")}
          {dutyFreeStore ? <ExportChoice value={forExport} onChange={setForExport} testId="store-sale-export" /> : null}
        </span>
      </div>

      {/* Customer box */}
      <CustomerBox
        contactId={contactId} contactName={contactName}
        contactPhone={contactPhone} contactCity={contactCity} contactState={contactState}
        onSelect={(id, name, phone, city, state) => { setContactId(id); setContactName(name); setContactPhone(phone); setContactCity(city); setContactState(state); }}
        onClear={() => { setContactId(null); setContactName(null); setContactPhone(null); setContactCity(null); setContactState(null); }}
      />

      {/* Item entry + lines */}
      <ItemSearch onAdd={handleAddLine} />
      {lines.length > 0 && (
        <ParityTable<DraftLine & { i: number }> selectable rows={lines.map((l, i) => ({ ...l, i }))} rowKey={(r) => String(r.key)} storageKey="scentsx-store-sale-lines-v1"
          emptyText="Scan or search the first item."
          columns={[
            { key: "item", label: "Item", className: "text-left", cellClass: "text-left font-medium", render: (r) => <>{r.item.display_name}{r.item.upc ? <span className="ml-1 text-[#9CA3AF]">{r.item.upc}</span> : null}{r.level ? <span className="ml-1 text-[#6B7280]">· {r.level}</span> : null}</> },
            { key: "qty", label: "Qty", kind: "number", cellClass: "text-right", render: (r) => (
              <input type="number" min={1} max={10000} className={`${ctl} w-16 text-right`} value={r.qty} aria-label={`Qty line ${r.i + 1}`}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const v = Math.max(1, Math.min(10000, Number(e.target.value) || 1));
                  setLines((prev) => prev.map((x) => x.key === r.key ? { ...x, qty: v } : x));
                }} data-testid={`store-sale-qty-${r.i}`} />
            ) },
            { key: "price", label: "Unit price", kind: "number", cellClass: "text-right", render: (r) => (
              <span onClick={(e) => e.stopPropagation()}>
                <MoneyInput className="w-24 text-right" ariaLabel={`Unit price line ${r.i + 1}`} valueCents={r.unit_price_cents} onChangeCents={(v) => setLines((prev) => prev.map((x) => x.key === r.key ? { ...x, unit_price_cents: v ?? 0 } : x))} />
              </span>
            ) },
            { key: "total", label: "Total", kind: "number", cellClass: "text-right font-semibold tabular-nums", render: (r) => formatUsdCents(r.qty * r.unit_price_cents) },
            { key: "remove", label: "", render: (r) => <button type="button" aria-label={`Remove line ${r.i + 1}`} className="text-[#9CA3AF] hover:text-[#B91C1C]" onClick={(e) => { e.stopPropagation(); setLines((prev) => prev.filter((x) => x.key !== r.key)); }}>×</button> },
          ]}
        />
      )}

      {/* Money column + action */}
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-[220px] flex-1 space-y-1 border-t border-[#E5E7EB] pt-2 text-xs">
          <Row label="Subtotal" value={formatUsdCents(subtotalCents)} />
          <Row label={taxLabel} value={store.code && taxQ.data ? formatUsdCents(taxCents) : "—"} muted={!taxQ.data} />
          {taxQ.data ? <div className="text-[#6B7280]" data-testid="store-sale-tax-reason">{taxQ.data.tax.reason}</div> : null}
          {taxQ.isError ? <div className="text-[#B91C1C]">{userFacingApiError(taxQ.error, "Set the store's sales tax rate on Inventory › Sites")}</div> : null}
          <div className="my-1 border-t border-[#E5E7EB]" />
          <Row label={L.TOTAL} value={formatUsdCents(totalCents)} bold />
          <div className="my-1 border-t border-[#E5E7EB]" />
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{tr("scentsx.sale.tender", "Tender")}</span>
            <MoneyInput className="w-28 text-right" ariaLabel={tr("scentsx.sale.tender", "Tender")} valueCents={tenderCents} onChangeCents={setTenderCents} />
          </div>
          {tenderCents != null && tenderCents >= totalCents ? (
            <Row label={L.CHANGE} value={formatUsdCents(changeCents)} bold />
          ) : null}
        </div>

        <div className="min-w-[200px] flex-1 space-y-2 text-xs">
          <label className="block">
            {tr("scentsx.sale.method", "Payment method")}
            <SelectCombobox className={`${ctl} mt-1 block w-full`} value={method} onChange={(e) => setMethod(e.target.value as Method)} data-testid="store-sale-method">
              <option value="cash">{L.CASH}</option>
              <option value="card">{L.CARD}</option>
              <option value="zelle">{L.ZELLE}</option>
              <option value="check">{L.CHECK}</option>
              <option value="other">{L.OTHER}</option>
            </SelectCombobox>
          </label>
          <label className="block">
            {tr("scentsx.sale.deposit_to", "Deposit to")}
            <SelectCombobox className={`${ctl} mt-1 block w-full`} value={bankId || (String(accts[0]?.id ?? ""))} onChange={(e) => setBankId(e.target.value)} data-testid="store-sale-account">
              {accts.map((a) => <option key={String(a.id)} value={String(a.id)}>{formatAccountDisplayLabel({ account_name: String(a.account_name ?? a.name ?? "") })}</option>)}
            </SelectCombobox>
          </label>
          <Button type="button" className="mt-2 h-10 w-full text-xs font-semibold" disabled={busy || !lines.length || (dutyFreeStore && forExport === null)} onClick={() => void save()} data-testid="store-sale-save">
            {busy ? tr("scentsx.sale.saving", "Saving…") : tr("scentsx.sale.save", "Ring up sale")}
          </Button>
        </div>
      </div>

      {receipt ? <ReceiptBanner receipt={receipt} onClose={() => setReceipt(null)} /> : null}
    </section>
  );
}

function Row({ label, value, bold, muted }: { label: string; value: string; bold?: boolean; muted?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-2 ${muted ? "text-[#9CA3AF]" : ""}`}>
      <span className={bold ? "font-semibold" : "font-medium"}>{label}</span>
      <span className={`tabular-nums ${bold ? "font-bold" : ""}`}>{value}</span>
    </div>
  );
}

function CustomerBox({ contactId, contactName, contactPhone, contactCity, contactState, onSelect, onClear }: {
  contactId: string | null; contactName: string | null; contactPhone: string | null; contactCity: string | null; contactState: string | null;
  onSelect: (id: string, name: string, phone: string | null, city: string | null, state: string | null) => void;
  onClear: () => void;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const hits = useQuery({
    queryKey: ["perfume", "contacts", "search", q],
    queryFn: () => listPerfumeContacts({ q, role: "customer", limit: 8, stage: "approved" }),
    enabled: q.trim().length >= 2,
  });
  const inputRef = useRef<HTMLInputElement>(null);

  if (contactId) {
    return (
      <div className="flex items-center gap-2 rounded-[3px] bg-[#EFF6FF] p-2 text-xs" data-testid="store-sale-customer-filled">
        <div className="flex-1">
          <span className="font-semibold text-[#1E40AF]">{contactName}</span>
          {contactPhone ? <span className="ml-2 text-[#6B7280]">{contactPhone}</span> : null}
          {contactCity ? <span className="ml-2 text-[#9CA3AF]">{contactCity}{contactState ? `, ${contactState}` : ""}</span> : null}
        </div>
        <button type="button" onClick={onClear} className="text-[#9CA3AF] hover:text-[#374151]" aria-label={L.DISMISS}>×</button>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="flex gap-2">
        <input
          ref={inputRef}
          type="text"
          className={`${ctl} flex-1`}
          placeholder={L.CUST_PLACEHOLDER}
          aria-label={L.CUST_SEARCH}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          data-testid="store-sale-customer-search"
        />
        {q && <span className="self-center text-xs text-[#9CA3AF]">{L.WALK_IN}</span>}
      </div>
      {open && (hits.data?.rows ?? []).length > 0 ? (
        <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto border border-[#E5E7EB] bg-white shadow text-xs" role="listbox" data-testid="store-sale-customer-list">
          {hits.data!.rows.map((r: PerfumeContactRow) => (
            <li key={r.id} role="option" aria-selected={false}
              className="flex cursor-pointer items-baseline justify-between gap-2 px-3 py-2 hover:bg-[#EFF6FF]"
              onMouseDown={(e) => { e.preventDefault(); onSelect(r.id, r.name, r.main_phone ?? null, r.city, r.state); setQ(""); inputRef.current?.focus(); }}
              data-testid={`customer-option-${r.id}`}>
              <span className="font-medium">{r.name}</span>
              {r.city ? <span className="text-[#9CA3AF]">{r.city}{r.state ? `, ${r.state}` : ""}</span> : null}
              {r.main_phone ? <span className="text-[#9CA3AF]">{r.main_phone}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ItemSearch({ onAdd }: { onAdd: (item: PerfumeQuoteItem) => void | Promise<void> }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const hits = useQuery({
    queryKey: ["perfume", "item-search", q],
    queryFn: () => searchPerfumeQuoteItems(q),
    enabled: q.trim().length >= 2,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="relative">
      <div className="flex gap-2">
        <input
          ref={inputRef}
          type="text"
          aria-label={tr("scentsx.sale.item_search", "Item search")}
          className={`${ctl} flex-1`}
          placeholder={tr("scentsx.sale.item_placeholder", "Item code, name or UPC… (2+ chars)")}
          value={q}
          autoFocus
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          data-testid="store-sale-item-search"
          aria-expanded={open && Boolean(hits.data?.items.length)}
        />
      </div>
      {open && hits.data?.items?.length ? (
        <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto border border-[#E5E7EB] bg-white shadow text-xs" role="listbox">
          {hits.data.items.map((item) => (
            <li key={item.id} role="option" aria-selected={false}
              className="flex cursor-pointer items-baseline justify-between gap-2 px-3 py-2 hover:bg-[#EFF6FF]"
              onMouseDown={(e) => { e.preventDefault(); void onAdd(item); setQ(""); inputRef.current?.focus(); }}>
              <span className="font-medium">{item.display_name}</span>
              <span className="text-[#9CA3AF]">{item.upc ?? ""}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ReceiptBanner({ receipt, onClose }: { receipt: StoreSaleResult; onClose: () => void }) {
  return (
    <div className="border-t border-[#D1FAE5] bg-[#ECFDF5] px-3 py-2 text-xs" data-testid="store-sale-receipt">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-[#065F46]">{L.SALE_POSTED} — {receipt.order_number} / <EntityLink kind="invoice" id={receipt.invoice_id} label={receipt.invoice_display_id} /></span>
        <button type="button" className="text-[#9CA3AF] hover:text-[#374151]" onClick={onClose} aria-label={L.DISMISS}>×</button>
      </div>
      <div className="mt-1 flex flex-wrap gap-4 text-[#374151]">
        <span>{L.SUB_LBL} {money(receipt.total_cents - receipt.tax_cents)}</span>
        <span>{L.TAX_LBL} {money(receipt.tax_cents)}</span>
        <span className="font-semibold">{L.TOT_LBL} {money(receipt.total_cents)}</span>
        {receipt.change_cents > 0 ? <span>{L.CHG_LBL} {money(receipt.change_cents)}</span> : null}
      </div>
      <div className="mt-1 text-[#6B7280]">{receipt.tax_reason}</div>
    </div>
  );
}
