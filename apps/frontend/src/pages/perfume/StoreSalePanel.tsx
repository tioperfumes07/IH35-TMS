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
import { getScentsxCompany, getStoreSalePrice, getStoreSaleTax, postStoreSale, type StoreSaleLine, type StoreSaleResult } from "../../api/scentsx";
import { searchPerfumeQuoteItems, type PerfumeQuoteItem } from "../../api/perfume";
import { ctl, money, SitePicker } from "./perfumeDocParts";
import { tr } from "./perfumeI18n";
import { SelectCombobox } from "../../components/Combobox";
import { formatAccountDisplayLabel } from "../../lib/show-account-numbers";

type Method = "cash" | "card" | "zelle" | "check" | "other";
interface DraftLine { key: number; item: PerfumeQuoteItem; qty: number; unit_price_cents: number; level: string | null }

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
  // The store's sales tax for this sale — the same decision the invoice engine makes (rate per store, duty-free = none).
  const tax = useQuery({ queryKey: ["scentsx", "store-sale-tax", locationCode], queryFn: () => getStoreSaleTax(locationCode!), enabled: Boolean(locationCode), retry: false });
  const taxRate = tax.data?.tax.taxable ? tax.data.tax.rate_bps : 0;
  // Same rounding as the invoice engine: one tax line, round(subtotal × rate).
  const taxCents = Math.round(subtotalCents * taxRate / 10000);
  const totalCents = subtotalCents + taxCents;
  const taxLabel = !locationCode ? "Tax — pick the store" : tax.isError ? "Tax — store has no rate"
    : tax.data ? (tax.data.tax.taxable ? `Tax ${(taxRate / 100).toFixed(2)}% (${tax.data.tax.jurisdiction ?? "store"})` : "Tax — none") : "Tax…";

  // Price from the store's price level (Retail, or the customer's level) — never the supplier cost. No price on file → 0, the cashier types it.
  const handleAddLine = useCallback(async (item: PerfumeQuoteItem) => {
    const key = nextKey();
    let added = false;
    setLines((prev) => {
      const existing = prev.find((l) => l.item.id === item.id);
      if (existing) return prev.map((l) => l.item.id === item.id ? { ...l, qty: l.qty + 1 } : l);
      added = true;
      return [...prev, { key, item, qty: 1, unit_price_cents: 0, level: null }];
    });
    if (!added) return;
    try {
      const p = (await getStoreSalePrice(item.id, 1)).price;
      setLines((prev) => prev.map((l) => l.key === key ? { ...l, unit_price_cents: p?.cents ?? 0, level: p?.level ?? "no price on file — type it" } : l));
    } catch (e) {
      pushToast(userFacingApiError(e, "Could not price this item"), "error");
    }
  }, [pushToast]);

  const save = async () => {
    const acct = bankId || String(accounts[0]?.id ?? "");
    if (!acct) { pushToast("Pick a deposit account first", "error"); return; }
    if (!lines.length) { pushToast("Add at least one item", "error"); return; }
    if (!locationCode) { pushToast("Pick the store this sale is made at", "error"); return; }
    if (lines.some((l) => l.unit_price_cents <= 0)) { pushToast("Every line needs a price", "error"); return; }
    const tender = tenderCents ?? totalCents;
    if (tender < totalCents) { pushToast(`Tender ${money(tender)} is short of the total ${money(totalCents)}`, "error"); return; }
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
        <div className="overflow-x-auto rounded border border-[#E5E7EB]">
          <table className="w-full text-xs" data-testid="store-sale-lines">
            <thead>
              <tr className="bg-[#F7F8FA] text-center text-xs font-bold uppercase text-[#4B5563]">
                <th className="px-2 py-1 text-left">Item</th>
                <th className="w-16 px-2 py-1 text-right">Qty</th>
                <th className="w-24 px-2 py-1 text-right">Unit price</th>
                <th className="w-24 px-2 py-1 text-right">Total</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.key} className="border-t border-[#F3F4F6] hover:bg-[#F9FAFB]">
                  <td className="px-2 py-1 font-medium">{l.item.display_name}{l.item.upc ? <span className="ml-1 text-[#9CA3AF]">{l.item.upc}</span> : null}{l.level ? <span className="ml-1 text-[#6B7280]">· {l.level}</span> : null}</td>
                  <td className="px-2 py-1 text-right">
                    <input
                      type="number" min={1} max={10000}
                      className={`${ctl} w-16 text-right`}
                      value={l.qty}
                      aria-label="Qty"
                      onChange={(e) => {
                        const v = Math.max(1, Math.min(10000, Number(e.target.value) || 1));
                        setLines((prev) => prev.map((x) => x.key === l.key ? { ...x, qty: v } : x));
                      }}
                    />
                  </td>
                  <td className="px-2 py-1 text-right">
                    <MoneyInput className="w-24 text-right" ariaLabel="Unit price" valueCents={l.unit_price_cents} onChangeCents={(v) => setLines((prev) => prev.map((x) => x.key === l.key ? { ...x, unit_price_cents: v ?? 0 } : x))} />
                  </td>
                  <td className="px-2 py-1 text-right font-semibold tabular-nums">{formatUsdCents(l.qty * l.unit_price_cents)}</td>
                  <td className="px-2 py-1 text-center">
                    <button type="button" aria-label="Remove line" className="text-[#9CA3AF] hover:text-[#B91C1C]"
                      onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}>×</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Money column + action */}
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-[220px] flex-1 space-y-1 rounded border border-[#E5E7EB] bg-[#F7F8FA] p-3 text-xs">
          <Row label="Subtotal" value={formatUsdCents(subtotalCents)} />
          <Row label={taxLabel} value={locationCode && tax.data ? formatUsdCents(taxCents) : "—"} muted={!tax.data} />
          {tax.data ? <div className="text-[#6B7280]" data-testid="store-sale-tax-reason">{tax.data.tax.reason}</div> : null}
          {tax.isError ? <div className="text-[#B91C1C]">{userFacingApiError(tax.error, "Set the store's sales tax rate on Inventory › Sites")}</div> : null}
          <div className="my-1 border-t border-[#E5E7EB]" />
          <Row label="TOTAL" value={formatUsdCents(totalCents)} bold />
          <div className="my-1 border-t border-[#E5E7EB]" />
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{tr("scentsx.sale.tender", "Tender")}</span>
            <MoneyInput className="w-28 text-right" ariaLabel="Tender" valueCents={tenderCents ?? totalCents} onChangeCents={setTenderCents} />
          </div>
          {(tenderCents ?? totalCents) >= totalCents ? (
            <Row label="Change" value={formatUsdCents((tenderCents ?? totalCents) - totalCents)} bold />
          ) : <Row label="Short" value={formatUsdCents(totalCents - (tenderCents ?? 0))} bold />}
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
          <Button type="button" className="mt-2 h-10 w-full text-xs font-semibold" disabled={busy || !lines.length || !locationCode || tax.isError} onClick={() => void save()} data-testid="store-sale-save">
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
      {open && hits.data?.items.length ? (
        <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded border border-[#E5E7EB] bg-white shadow text-xs" role="listbox">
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
    <div className="rounded border border-[#D1FAE5] bg-[#ECFDF5] p-3 text-xs" data-testid="store-sale-receipt">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-[#065F46]">Sale posted — {receipt.order_number} / {receipt.invoice_display_id}</span>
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
