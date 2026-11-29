/**
 * ScentsX · Store sale — L.62.1 (owner 2026-11-29). POS-style CONTROL-format screen.
 * Header line · keyboard-first item grid · BIG total box · money column · Save.
 * ONE transaction: order → shipAll → invoiceSalesOrder("retail") → recordPayment.
 */
import { useCallback, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { MoneyInput } from "../../components/forms/MoneyInput";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { formatUsdCents } from "../../lib/money";
import { getAllAccounts } from "../../api/banking";
import { getScentsxCompany, postStoreSale, type StoreSaleLine, type StoreSaleResult } from "../../api/scentsx";
import { searchPerfumeQuoteItems, type PerfumeQuoteItem } from "../../api/perfume";
import { ctl, money, SitePicker } from "./perfumeDocParts";
import { tr } from "./perfumeI18n";
import { SelectCombobox } from "../../components/Combobox";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { EntityLink } from "../../components/shared/EntityLink";
import { formatAccountDisplayLabel } from "../../lib/show-account-numbers";

type Method = "cash" | "card" | "zelle" | "check" | "other";
interface DraftLine { key: number; item: PerfumeQuoteItem; qty: number; unit_price_cents: number }

const todayCT = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const timeCT = () => new Date().toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit" });

export function StoreSalePanel() {
  const { pushToast } = useToast();
  const co = useQuery({ queryKey: ["scentsx", "company"], queryFn: getScentsxCompany });
  const coId = co.data?.company.id ?? "";
  const banks = useQuery({ queryKey: ["scentsx", "banks", coId], queryFn: () => getAllAccounts(coId), enabled: Boolean(coId) });
  const accounts = (banks.data?.accounts ?? []).filter((a) => a.ledger_account_id);

  const [lines, setLines] = useState<DraftLine[]>([]);
  const [locationCode, setLocationCode] = useState<string | null>(null);
  const [method, setMethod] = useState<Method>("cash");
  const [bankId, setBankId] = useState("");
  const [tenderCents, setTenderCents] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<StoreSaleResult | null>(null);

  const keyRef = useRef(0);
  const nextKey = () => ++keyRef.current;

  const subtotalCents = lines.reduce((s, l) => s + l.qty * l.unit_price_cents, 0);

  const handleAddLine = useCallback((item: PerfumeQuoteItem) => {
    setLines((prev) => {
      const existing = prev.find((l) => l.item.id === item.id);
      if (existing) return prev.map((l) => l.item.id === item.id ? { ...l, qty: l.qty + 1 } : l);
      return [...prev, { key: nextKey(), item, qty: 1, unit_price_cents: item.best?.cents ?? 0 }];
    });
  }, []);

  const save = async () => {
    const acct = bankId || String(accounts[0]?.id ?? "");
    if (!acct) { pushToast("Pick a deposit account first", "error"); return; }
    if (!lines.length) { pushToast("Add at least one item", "error"); return; }
    const tender = tenderCents ?? subtotalCents;
    setBusy(true);
    try {
      const payload = {
        lines: lines.map((l): StoreSaleLine => ({ item_id: l.item.id, qty: l.qty, unit_price_cents: l.unit_price_cents })),
        location_code: locationCode,
        payment: { method, bank_account_id: String(acct), amount_cents: tender },
      };
      const r = await postStoreSale(payload);
      setReceipt(r.result);
      setLines([]);
      setTenderCents(null);
      pushToast(`Sale ${r.result.order_number} posted — ${money(r.result.total_cents)}`, "success");
    } catch (e) {
      pushToast(userFacingApiError(e, "Sale failed"), "error");
    } finally {
      setBusy(false);
    }
  };

  if (co.isError || banks.isError) {
    const q = co.isError ? co : banks;
    return <ListErrorState title="Couldn't load the store sale screen" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  }

  return (
    <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3" data-testid="store-sale-panel" aria-label={tr("scentsx.sale.title", "Store sale")}>
      {/* Header line */}
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-[#E5E7EB] pb-2 text-xs text-[#4B5563]">
        <span className="font-semibold text-[#1B2333]">{co.data?.company.short_name ?? "ScentsX LLC"}</span>
        <span className="text-card-title font-semibold">· STORE SALE ·</span>
        <span>{todayCT()} {timeCT()}</span>
        <span className="ml-auto flex items-center gap-2">
          <label>{tr("scentsx.sale.site", "Site")} <SitePicker value={locationCode} onChange={setLocationCode} label="Site" testId="store-sale-site" selling /></label>
        </span>
      </div>

      {/* Item entry + grid */}
      <ItemSearch onAdd={handleAddLine} />
      {lines.length > 0 && (
        <ParityTable<DraftLine & { i: number }> selectable rows={lines.map((l, i) => ({ ...l, i }))} rowKey={(r) => String(r.key)} storageKey="scentsx-store-sale-lines-v1"
          emptyText="Scan or search the first item."
          columns={[
            { key: "item", label: "Item", className: "text-left", cellClass: "text-left font-medium", render: (r) => <>{r.item.display_name}{r.item.upc ? <span className="ml-1 text-[#9CA3AF]">{r.item.upc}</span> : null}</> },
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
          <Row label="Tax (8.25% TX, auto)" value="—" muted />
          <div className="my-1 border-t border-[#E5E7EB]" />
          <Row label="TOTAL" value={formatUsdCents(subtotalCents)} bold />
          <div className="my-1 border-t border-[#E5E7EB]" />
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{tr("scentsx.sale.tender", "Tender")}</span>
            <MoneyInput className="w-28 text-right" ariaLabel="Tender" valueCents={tenderCents} onChangeCents={setTenderCents} />
          </div>
          {tenderCents != null && tenderCents >= subtotalCents ? (
            <Row label="Change" value={formatUsdCents(tenderCents - subtotalCents)} bold />
          ) : null}
        </div>

        <div className="min-w-[200px] flex-1 space-y-2 text-xs">
          <label className="block">
            {tr("scentsx.sale.method", "Payment method")}
            <SelectCombobox className={`${ctl} mt-1 block w-full`} value={method} onChange={(e) => setMethod(e.target.value as Method)} data-testid="store-sale-method">
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="zelle">Zelle</option>
              <option value="check">Check</option>
              <option value="other">Other</option>
            </SelectCombobox>
          </label>
          <label className="block">
            {tr("scentsx.sale.deposit_to", "Deposit to")}
            <SelectCombobox className={`${ctl} mt-1 block w-full`} value={bankId || (String(accounts[0]?.id ?? ""))} onChange={(e) => setBankId(e.target.value)} data-testid="store-sale-account">
              {accounts.map((a) => <option key={String(a.id)} value={String(a.id)}>{formatAccountDisplayLabel({ account_name: String((a.account_name ?? a.name) ?? "") })}</option>)}
            </SelectCombobox>
          </label>
          <Button type="button" className="mt-2 h-10 w-full text-xs font-semibold" disabled={busy || !lines.length} onClick={() => void save()} data-testid="store-sale-save">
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

function ItemSearch({ onAdd }: { onAdd: (item: PerfumeQuoteItem) => void }) {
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
          className={`${ctl} flex-1`}
          aria-label="Item search"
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
      {open && hits.data?.items.length ? (
        <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded border border-[#E5E7EB] bg-white shadow text-xs" role="listbox">
          {hits.data.items.map((item) => (
            <li key={item.id} role="option" aria-selected={false}
              className="flex cursor-pointer items-baseline justify-between gap-2 px-3 py-2 hover:bg-[#EFF6FF]"
              onMouseDown={(e) => { e.preventDefault(); onAdd(item); setQ(""); inputRef.current?.focus(); }}>
              <span className="font-medium">{item.display_name}</span>
              <span className="text-[#9CA3AF]">{item.upc ?? ""}</span>
              {item.best ? <span className="ml-auto font-semibold text-[#15803D]">{formatUsdCents(item.best.cents)}</span> : null}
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
        <span className="font-semibold text-[#065F46]">Sale posted — {receipt.order_number} / <EntityLink kind="invoice" id={receipt.invoice_id} label={receipt.invoice_display_id} /></span>
        <button type="button" className="text-[#9CA3AF] hover:text-[#374151]" onClick={onClose} aria-label="Dismiss">×</button>
      </div>
      <div className="mt-1 flex flex-wrap gap-4 text-[#374151]">
        <span>Subtotal {money(receipt.total_cents - receipt.tax_cents)}</span>
        <span>Tax {money(receipt.tax_cents)}</span>
        <span className="font-semibold">Total {money(receipt.total_cents)}</span>
        {receipt.change_cents > 0 ? <span>Change {money(receipt.change_cents)}</span> : null}
      </div>
      <div className="mt-1 text-[#6B7280]">{receipt.tax_reason}</div>
    </div>
  );
}
