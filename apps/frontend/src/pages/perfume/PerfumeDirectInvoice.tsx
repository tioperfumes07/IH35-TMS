/**
 * "+ Invoice" — a direct invoice, QuickBooks style (owner 2026-11-30 11:11 CT: "sales does not have to go through sales order, we can
 * just invoice, it should have the same effect on inventory"). Customer, the store it ships from, items at the customer's price level,
 * terms, memo → Save. The server runs the existing order → ship → invoice → post chain (stock leaves the store, COGS posts, sales tax by
 * store), leaving the invoice open on A/R. The tax line previews the same taxDecision the invoice engine runs. Labels left (owner law).
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Modal } from "../../components/Modal";
import { SelectCombobox } from "../../components/Combobox";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { listPerfumeContacts } from "../../api/perfume";
import { listPaymentTermOptions } from "../../api/mdata";
import { createScentsxDirectInvoice, getStoreSalePrice, getStoreSaleTax } from "../../api/scentsx";
import { tr } from "./perfumeI18n";
import { ctl, ItemFinder, money, SitePicker } from "./perfumeDocParts";
import { MoneyCell } from "../../components/shared/MoneyCell";
import { MoneyInput } from "../../components/forms/MoneyInput";

type Line = { key: string; item_id: string; name: string; qty: number; unit_price_cents: number; level: string; tax_exempt: boolean };

export function PerfumeDirectInvoice({ companyId, onClose, onSaved }: { companyId: string; onClose: () => void; onSaved: (invoiceId: string) => void }) {
  const { pushToast } = useToast();
  const [find, setFind] = useState("");
  const [cust, setCust] = useState<{ id: string; name: string } | null>(null);
  const [site, setSite] = useState<string | null>(null);
  const [channel, setChannel] = useState<"wholesale" | "retail">("wholesale");
  const [forExport, setForExport] = useState<boolean | null>(null);
  const [termsId, setTermsId] = useState("");
  const [memo, setMemo] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const hits = useQuery({ queryKey: ["perfume", "di-customers", find], enabled: find.trim().length >= 2 && !cust,
    queryFn: () => listPerfumeContacts({ role: "customer", stage: "approved", q: find.trim(), limit: 8 }) });
  const terms = useQuery({ queryKey: ["catalogs", "payment-terms", companyId], queryFn: () => listPaymentTermOptions(companyId), enabled: Boolean(companyId), staleTime: 300_000 });
  const tax = useQuery({ queryKey: ["scentsx", "di-tax", site, cust?.id, forExport], enabled: Boolean(site),
    queryFn: () => getStoreSaleTax(site!, cust?.id ?? null, forExport) });
  const t = tax.data?.tax;
  const sub = lines.reduce((s, l) => s + l.qty * l.unit_price_cents, 0);
  const taxable = lines.filter((l) => !l.tax_exempt).reduce((s, l) => s + l.qty * l.unit_price_cents, 0);
  const taxCents = t?.taxable ? Math.round((taxable * t.rate_bps) / 10000) : 0;
  const needsChoice = Boolean(t?.duty_free) && forExport == null;
  const ok = Boolean(cust && site && lines.length && !needsChoice && lines.every((l) => l.qty > 0));
  const termsRows = useMemo(() => terms.data?.payment_terms ?? [], [terms.data]);

  const addItem = async (itemId: string, qty: number, name: string) => {
    try {
      const p = (await getStoreSalePrice(itemId, qty, cust?.id ?? null)).price;
      setLines((ls) => [...ls, { key: `${itemId}-${Date.now()}`, item_id: itemId, name, qty, unit_price_cents: p?.cents ?? 0, level: p?.level ?? "type the price", tax_exempt: Boolean(p?.tax_exempt) }]);
    } catch (e) { pushToast(userFacingApiError(e, "Price not found"), "error"); }
  };
  const save = async () => {
    setBusy(true);
    try {
      const r = await createScentsxDirectInvoice({ contact_company_id: cust!.id, location_code: site!, channel, for_export: t?.duty_free ? forExport : null,
        payment_terms_id: termsId || null, memo: memo.trim() || null, lines: lines.map((l) => ({ item_id: l.item_id, qty: l.qty, unit_price_cents: l.unit_price_cents })) });
      pushToast(`${tr("perfume.di.saved", "Invoice")} ${r.invoice.invoice_display_id ?? ""} · ${money(r.invoice.total_cents)} · ${tr("perfume.di.saved_tail", "stock out of the store, open on A/R")}`, "success");
      onSaved(r.invoice.invoice_id);
    } catch (e) { pushToast(userFacingApiError(e, "Invoice not saved"), "error"); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={tr("perfume.di.title", "New invoice")} size="md" variant="drawer" drawerWidth="wide" data-testid="perfume-direct-invoice">
      <div className="space-y-3 text-left text-xs">
        <label className="block">{tr("perfume.di.customer", "Customer *")}
          {cust ? (
            <div className="flex items-center gap-2" data-testid="perfume-di-customer-picked"><span className="font-semibold">{cust.name}</span>
              <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={() => { setCust(null); setLines([]); }}>{tr("perfume.di.change", "Change")}</Button></div>
          ) : (
            <input className={`${ctl} block w-[320px]`} aria-label={tr("perfume.di.find_customer", "Find the customer")} placeholder={tr("perfume.di.find_customer_ph", "Type the customer's name")}
              value={find} onChange={(e) => setFind(e.target.value)} data-testid="perfume-di-customer-find" />
          )}
        </label>
        {!cust && (hits.data?.rows ?? []).length ? (
          <div className="flex flex-wrap gap-1" data-testid="perfume-di-customer-hits">
            {(hits.data?.rows ?? []).map((h) => (
              <Button key={h.id} type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={() => { setCust({ id: h.id, name: h.name }); setFind(""); }} data-testid={`perfume-di-customer-${h.id}`}>{h.name}</Button>
            ))}
          </div>
        ) : null}
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">{tr("perfume.di.site", "Ships from *")}
            <SitePicker value={site} onChange={(v) => { setSite(v); setForExport(null); }} label={tr("perfume.di.site", "Ships from *")} testId="perfume-di-site" allowEmpty selling />
          </label>
          <label className="block">{tr("perfume.di.channel", "Sale")}
            <SelectCombobox className={`${ctl} block w-[150px]`} aria-label={tr("perfume.di.channel_aria", "Sale type")} value={channel} onChange={(e) => setChannel(e.target.value as "wholesale" | "retail")} data-testid="perfume-di-channel">
              <option value="wholesale">{tr("perfume.di.wholesale", "Wholesale")}</option><option value="retail">{tr("perfume.di.retail", "Retail")}</option>
            </SelectCombobox>
          </label>
          <label className="block">{tr("perfume.di.terms", "Terms")}
            <SelectCombobox className={`${ctl} block w-[180px]`} aria-label={tr("perfume.di.terms_aria", "Payment terms")} value={termsId} onChange={(e) => setTermsId(e.target.value)} data-testid="perfume-di-terms">
              <option value="">{tr("perfume.di.terms_default", "Customer's terms")}</option>
              {termsRows.map((x) => <option key={x.id} value={x.id}>{x.terms_name}</option>)}
            </SelectCombobox>
          </label>
        </div>
        {t?.duty_free ? (
          <div className="flex items-center gap-2" data-testid="perfume-di-export">
            <span>{tr("perfume.di.duty_free", "Duty-free store:")}</span>
            <Button type="button" variant={forExport === true ? "primary" : "secondary"} className="h-[28px] px-2 text-xs" onClick={() => setForExport(true)} data-testid="perfume-di-for-export">{tr("perfume.di.for_export", "For export")}</Button>
            <Button type="button" variant={forExport === false ? "primary" : "secondary"} className="h-[28px] px-2 text-xs" onClick={() => setForExport(false)} data-testid="perfume-di-stays">{tr("perfume.di.stays", "Stays in the USA")}</Button>
          </div>
        ) : null}
        {cust && site ? <ItemFinder testId="perfume-di-item" onPick={(id, qty, name) => void addItem(id, qty, name ?? id)} /> : <p className="text-[#64748B]">{tr("perfume.di.pick_first", "Pick the customer and the store first — prices come from the customer's price level.")}</p>}
        {lines.length ? (
          <div className="space-y-1" data-testid="perfume-di-lines">
            {lines.map((l) => (
              <div key={l.key} className="flex flex-wrap items-center gap-2">
                <span className="min-w-[220px] flex-1">{l.name}</span>
                <input type="number" min={1} className={`${ctl} w-[70px]`} aria-label={`${l.name} ${tr("perfume.di.qty", "qty")}`} value={l.qty}
                  onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, qty: Math.max(1, Math.floor(Number(e.target.value) || 1)) } : x)))} />
                <MoneyInput valueCents={l.unit_price_cents} className="w-[100px]" ariaLabel={`${l.name} ${tr("perfume.di.price", "price")}`}
                  onChangeCents={(cents) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, unit_price_cents: cents ?? 0 } : x)))} />
                <span className="text-[#64748B]" title={tr("perfume.di.level_title", "Where the price came from")}>{l.level}</span>
                <MoneyCell cents={l.qty * l.unit_price_cents} className="w-[90px]" drill={{ none: "Computed line total (qty × unit price) — not a posted transaction" }} />
                <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label={`${tr("perfume.di.remove", "Remove")} ${l.name}`}>×</Button>
              </div>
            ))}
          </div>
        ) : null}
        <label className="block">{tr("perfume.di.memo", "Memo")}
          <input className={`${ctl} block w-full`} aria-label={tr("perfume.di.memo_aria", "Invoice memo")} value={memo} onChange={(e) => setMemo(e.target.value)} data-testid="perfume-di-memo" />
        </label>
        <div className="space-y-0.5 text-right" data-testid="perfume-di-totals">
          <div>{tr("perfume.di.subtotal", "Subtotal")} <MoneyCell cents={sub} drill={{ none: "Invoice form subtotal — not a posted transaction; total is submitted as the invoice amount" }} /></div>
          <div title={t?.reason ?? ""}>{tr("perfume.di.tax", "Sales tax")} <MoneyCell cents={taxCents} drill={{ none: "Invoice form sales tax — not a posted transaction" }} />{t ? ` · ${t.reason}` : ""}</div>
          <div className="font-semibold">{tr("perfume.di.total", "Total")} <MoneyCell cents={sub + taxCents} drill={{ none: "Invoice form grand total — not a posted transaction" }} /></div>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" className="h-[32px] px-3 text-xs" onClick={onClose}>{tr("perfume.di.cancel", "Cancel")}</Button>
          <Button type="button" className="h-[32px] px-3 text-xs" disabled={busy || !ok} onClick={() => void save()} data-testid="perfume-di-save">{tr("perfume.di.save", "Save invoice")}</Button>
        </div>
      </div>
    </Modal>
  );
}
