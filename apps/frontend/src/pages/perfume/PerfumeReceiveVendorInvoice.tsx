/**
 * L.62.0 — Receive inventory from the vendor's invoice, no purchase order (owner 2026-11-29 15:01 CT: "I don't always create purchase orders,
 * so I work off the invoice I get from vendor"). Laid out like CONTROL's RECEIVE INVENTORY screen: Invoice no. · Date · Vendor, then one
 * keyboard grid (Item code | Description | Quantity | Rec. cost | Line total) — type or scan a TIO code / UPC and press Enter — and the
 * money column (items, freight, customs, invoice total). One save: stock in at the invoice cost + the bill (A/P) with the vendor's number.
 */
import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Combobox } from "../../components/Combobox";
import { ListErrorState } from "../../components/ListErrorState";
import { DatePicker } from "../../components/forms/DatePicker";
import { ParityTable } from "../../components/parity/ParityTable";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { listPerfumeVendors, searchPerfumeItems, type PerfumeItemHit } from "../../api/perfume";
import { receiveScentsxVendorInvoice } from "../../api/scentsx";
import { ctl, money, SitePicker } from "./perfumeDocParts";
import { DatePicker } from "../../components/forms/DatePicker";

type Row = { key: string; item_id: string; code: string; description: string; qty: string; cost: string };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const cents = (v: string) => { const n = Number(v.replace(/[$,\s]/g, "")); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };

export function PerfumeReceiveVendorInvoice() {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const vendors = useQuery({ queryKey: ["perfume", "vendors"], queryFn: () => listPerfumeVendors() });
  const vendorOpts = useMemo(() => (vendors.data?.vendors ?? []).map((v) => ({ value: v.id, label: v.name })), [vendors.data]);
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [invNo, setInvNo] = useState("");
  const [invDate, setInvDate] = useState(today());
  const [dueDate, setDueDate] = useState("");
  const [site, setSite] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [code, setCode] = useState("");
  const [hits, setHits] = useState<PerfumeItemHit[]>([]);
  const [freight, setFreight] = useState("");
  const [customs, setCustoms] = useState("");
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  const addItem = (h: PerfumeItemHit) => {
    setRows((p) => [...p, { key: `${h.id}-${Date.now()}`, item_id: h.id, code: h.internal_code ?? h.upcs?.[0] ?? "", description: h.display_name, qty: "1", cost: "" }]);
    setHits([]); setCode("");
    setTimeout(() => (document.querySelector(`[data-testid="rvi-cost-${rows.length}"]`) as HTMLInputElement | null)?.focus(), 30);
  };
  const lookup = async () => {
    const q = code.trim(); if (!q) return;
    try {
      const r = await searchPerfumeItems(q);
      const exact = r.items.filter((i) => i.internal_code?.toLowerCase() === q.toLowerCase() || (i.upcs ?? []).includes(q));
      if (exact.length === 1) { addItem(exact[0]!); return; }
      if (!r.items.length) { pushToast(`No item matches "${q}"`, "error"); return; }
      setHits(r.items.slice(0, 12));
    } catch (e) { pushToast(userFacingApiError(e, "Item search failed"), "error"); }
  };
  const set = (i: number, k: "qty" | "cost", v: string) => setRows((p) => p.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const lineTotal = (r: Row) => { const q = Number(r.qty), c = cents(r.cost); return Number.isInteger(q) && q > 0 && c > 0 ? q * c : 0; };
  const items = rows.reduce((s, r) => s + lineTotal(r), 0);
  const fr = freight.trim() ? cents(freight) : 0, cu = customs.trim() ? cents(customs) : 0;
  const total = items + (fr > 0 ? fr : 0) + (cu > 0 ? cu : 0);
  const bad = rows.find((r) => !(Number.isInteger(Number(r.qty)) && Number(r.qty) > 0) || !(cents(r.cost) > 0));
  const ready = vendorId && invNo.trim() && invDate && site && rows.length && !bad && !(freight.trim() && !(fr > 0)) && !(customs.trim() && !(cu > 0));

  const save = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      const r = await receiveScentsxVendorInvoice({
        vendor_id: vendorId!, vendor_invoice_number: invNo.trim(), invoice_date: invDate, due_date: dueDate || null, location_code: site!,
        lines: rows.map((x) => ({ item_id: x.item_id, qty: Number(x.qty), unit_cost_cents: cents(x.cost) })),
        charges: [...(fr > 0 ? [{ description: "Freight", amount_cents: fr, landed: "freight_in" as const }] : []),
          ...(cu > 0 ? [{ description: "Customs / broker", amount_cents: cu, landed: "customs" as const }] : [])],
      });
      pushToast(`Invoice ${invNo.trim()} received: ${r.units} units into ${site} · bill ${money(r.bill.amount_cents)} (${r.purchase_number})`, "success");
      setRows([]); setInvNo(""); setFreight(""); setCustoms(""); setDueDate("");
      void qc.invalidateQueries({ queryKey: ["perfume", "receiving"] });
      codeRef.current?.focus();
    } catch (e) { pushToast(userFacingApiError(e, "Not received"), "error"); } finally { setBusy(false); }
  };

  if (vendors.isError) return <ListErrorState title="Couldn't load the vendors" status={0} message={(vendors.error as Error)?.message} onRetry={() => void vendors.refetch()} />;
  return (
    <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3 text-xs" data-testid="perfume-rvi">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D8E0E8] pb-1">
        <div className="text-card-title">Receive inventory · from the vendor's invoice (no purchase order)</div>
        <div className="text-[#64748B]">One save: stock in at the invoice cost + the bill for the invoice (A/P)</div>
      </div>
      <div className="grid grid-cols-12 gap-2">
        <label className="col-span-12 block md:col-span-4">Vendor *
          <Combobox ariaLabel="Vendor" dataTestId="rvi-vendor" value={vendorId} onChange={setVendorId} options={vendorOpts} placeholder="Type the vendor…" allowClear />
        </label>
        <label className="col-span-6 block md:col-span-2">Invoice no. *
          <input className={`${ctl} mt-0.5 w-full`} value={invNo} maxLength={80} onChange={(e) => setInvNo(e.target.value)} data-testid="rvi-invno" /></label>
        <label className="col-span-6 block md:col-span-2">Invoice date *
          <DatePicker className="mt-0.5 w-full" aria-label="Invoice date" value={invDate} onChange={setInvDate} data-testid="rvi-date" /></label>
        <label className="col-span-6 block md:col-span-2">Due date
          <DatePicker className="mt-0.5 w-full" aria-label="Due date" value={dueDate} onChange={setDueDate} data-testid="rvi-due" /></label>
        <label className="col-span-6 block md:col-span-2">Arrives at *
          <span className="mt-0.5 block"><SitePicker value={site} onChange={setSite} label="Arrives at site" testId="rvi-site" /></span></label>
      </div>
      <div className="grid grid-cols-1 gap-2 lg:grid-cols-[1fr_260px]">
        <div className="min-w-0 border-t border-[#D8E0E8]">
          <div className="flex flex-wrap items-center gap-2 border-b border-[#D8E0E8] bg-[var(--surface-unselected)] p-2">
            <label htmlFor="rvi-code" className="font-semibold">Item code / UPC</label>
            <input id="rvi-code" ref={codeRef} className={`${ctl} min-w-0 flex-1`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="Type or scan, then Enter"
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void lookup(); } }} data-testid="rvi-code" />
            <Button type="button" variant="secondary" className="h-[30px] px-2 text-xs" onClick={() => void lookup()} data-testid="rvi-code-find">Find</Button>
          </div>
          {hits.length ? (
            <div className="max-h-[220px] overflow-auto border-b border-[#D8E0E8]" data-testid="rvi-hits">
              {hits.map((h) => (
                <button key={h.id} type="button" className="flex w-full justify-between gap-2 px-2 py-1 text-left hover:bg-[var(--surface-hover)]" onClick={() => addItem(h)} data-testid={`rvi-hit-${h.id}`}>
                  <span className="font-semibold">{h.display_name}</span><span className="text-[#64748B]">{[h.internal_code, ...(h.upcs ?? []).slice(0, 1)].filter(Boolean).join(" · ")}</span>
                </button>
              ))}
            </div>
          ) : null}
          <div data-testid="rvi-grid">
            <ParityTable<Row & { i: number }> selectable rows={rows.map((r, i) => ({ ...r, i }))} rowKey={(r) => r.key} storageKey="perfume-rvi-grid-v1"
              emptyText="Type or scan the first item code from the vendor's invoice."
              columns={[
                { key: "code", label: "Item code", sortable: true, className: "text-left", cellClass: "text-left font-mono", render: (r) => r.code },
                { key: "description", label: "Description", sortable: true, className: "text-left", cellClass: "text-left", render: (r) => r.description },
                { key: "qty", label: "Quantity", kind: "number", cellClass: "text-right", render: (r) => (
                  <input className={`${ctl} w-[90px] text-right`} inputMode="numeric" value={r.qty} aria-label={`Quantity line ${r.i + 1}`} onClick={(e) => e.stopPropagation()} onChange={(e) => set(r.i, "qty", e.target.value)} data-testid={`rvi-qty-${r.i}`} />
                ) },
                { key: "cost", label: "Rec. cost", kind: "number", cellClass: "text-right", render: (r) => (
                  <input className={`${ctl} w-[110px] text-right`} inputMode="decimal" value={r.cost} placeholder="0.00" aria-label={`Rec. cost line ${r.i + 1}`} onClick={(e) => e.stopPropagation()} onChange={(e) => set(r.i, "cost", e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); codeRef.current?.focus(); } }} data-testid={`rvi-cost-${r.i}`} />
                ) },
                { key: "total", label: "Line total", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => money(lineTotal(r)) },
                { key: "remove", label: "", render: (r) => <button type="button" className="text-[#9B2C2C] underline" aria-label={`Remove line ${r.i + 1}`} onClick={(e) => { e.stopPropagation(); setRows((p) => p.filter((_, j) => j !== r.i)); }}>×</button> },
              ]}
            />
          </div>
        </div>
        <div className="space-y-2 border-t border-[#D8E0E8] p-2 lg:border-l lg:border-t-0" data-testid="rvi-money">
          <div className="text-page-title text-center font-bold tabular-nums text-[#14314F]" data-testid="rvi-total">{money(total)}</div>
          <div className="flex justify-between"><span>Items ({rows.reduce((s, r) => s + (Number(r.qty) || 0), 0)} units)</span><span className="tabular-nums">{money(items)}</span></div>
          <label className="flex items-center justify-between gap-2">Freight-in
            <input className={`${ctl} w-[110px] text-right`} inputMode="decimal" value={freight} aria-label="Freight-in" placeholder="0.00" onChange={(e) => setFreight(e.target.value)} data-testid="rvi-freight" /></label>
          <label className="flex items-center justify-between gap-2">Customs / broker
            <input className={`${ctl} w-[110px] text-right`} inputMode="decimal" value={customs} aria-label="Customs / broker" placeholder="0.00" onChange={(e) => setCustoms(e.target.value)} data-testid="rvi-customs" /></label>
          <div className="text-[#64748B]">Freight and customs are spread into the units' cost (landed cost).</div>
          <div className="flex justify-between border-t border-[#D8E0E8] pt-1 font-bold"><span>Invoice total</span><span className="tabular-nums">{money(total)}</span></div>
          <Button type="button" className="h-[34px] w-full text-xs" disabled={!ready || busy} onClick={() => void save()} data-testid="rvi-save">
            {busy ? "Receiving…" : "Receive + bill"}</Button>
          {!ready ? <div className="text-[#64748B]">{!vendorId ? "Pick the vendor." : !invNo.trim() ? "Type the vendor's invoice number." : !site ? "Pick the site it arrives at." : !rows.length ? "Add the items." : bad ? "Every line needs a quantity and its cost." : "Check freight / customs amounts."}</div> : null}
        </div>
      </div>
    </section>
  );
}
