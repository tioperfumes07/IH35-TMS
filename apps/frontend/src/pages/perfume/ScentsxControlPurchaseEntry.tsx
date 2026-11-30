/**
 * CONTROL-format Purchase Order Entry — L.66.6 (CC-2 2026-11-29), L.67.1 fixes (CC-2 2026-11-30).
 * Header · vendor selector · keyboard-first item grid · money column · Save.
 * L.67.1a: cost prefilled from inventory last cost → vendor list price (labeled).
 * L.67.1b: single atomic POST creates header + all lines in one transaction.
 * L.67.1c: mounted in Purchasing module via perfumeModules.ts (kept in Reports hub too).
 * L.67.1d: PO number is a DocLink that opens that PO in Purchasing › Purchase orders.
 * L.67.1e: shows "needs approval" banner when total ≥ backend approval threshold.
 */
import { useCallback, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { MoneyInput } from "../../components/forms/MoneyInput";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { formatUsdCents } from "../../lib/money";
import { ListErrorState } from "../../components/ListErrorState";
import { createPerfumePurchaseOrder, getPerfumePOLineCost } from "../../api/scentsx";
import { listPerfumeVendors, listPerfumeLocations, searchPerfumeItems, type PerfumeItemHit } from "../../api/perfume";
import { SelectCombobox } from "../../components/Combobox";
import { DatePicker } from "../../components/forms/DatePicker";
import { ParityTable, type ParityColumn } from "../../components/parity/ParityTable";
import { ctl, money, DASH, DocLink } from "./perfumeDocParts";
import { tr } from "./perfumeI18n";

interface DraftLine { key: number; item: PerfumeItemHit; qty: number; unit_cost_cents: number; cost_source: string | null }

const todayCT = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const timeCT = () => new Date().toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit" });

function HeaderBar() {
  const dateStr = new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "2-digit", day: "2-digit", year: "2-digit" });
  return (
    <div className="rounded-t-[3px] bg-[#1B2333] px-3 py-2 text-xs font-mono text-white" data-testid="po-entry-header">
      <div className="flex items-center justify-between">
        <span className="font-semibold">{tr("scentsx.company", "TIO PERFUMES LLC.")}</span>
        <span>{tr("scentsx.ctrl.date_label", "Date :")} {dateStr} {" "} {tr("scentsx.ctrl.time_label", "Time :")} {timeCT()}</span>
      </div>
      <div className="mt-1 text-center font-semibold uppercase tracking-widest">{tr("scentsx.po.header_title", "PURCHASE ORDER ENTRY")}</div>
    </div>
  );
}

function ItemSearch({ onAdd }: { onAdd: (item: PerfumeItemHit) => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const hits = useQuery({
    queryKey: ["perfume", "item-search-po", q],
    queryFn: () => searchPerfumeItems(q),
    enabled: q.trim().length >= 2,
  });
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="relative">
      <input
        ref={inputRef}
        type="text"
        aria-label={tr("scentsx.po.item_search", "Item search")}
        className={`${ctl} w-full`}
        placeholder={tr("scentsx.po.item_placeholder", "Item code or name (2+ chars)…")}
        value={q}
        autoFocus
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        data-testid="po-entry-item-search"
        aria-expanded={open && Boolean(hits.data?.items?.length)}
      />
      {open && (hits.data?.items?.length ?? 0) > 0 ? (
        <ul className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded border border-[#E5E7EB] bg-white shadow text-xs" role="listbox">
          {hits.data!.items.map((item) => (
            <li key={item.id} role="option" aria-selected={false}
              className="flex cursor-pointer items-baseline justify-between gap-2 px-3 py-2 hover:bg-[#EFF6FF]"
              onMouseDown={(e) => { e.preventDefault(); onAdd(item); setQ(""); inputRef.current?.focus(); }}>
              <span className="font-medium">{item.display_name}</span>
              <span className="text-[#9CA3AF]">{item.internal_code ?? ""}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function ScentsxControlPurchaseEntry() {
  const { pushToast } = useToast();
  const keyRef = useRef(0);
  const nextKey = () => ++keyRef.current;

  const vendors = useQuery({ queryKey: ["perfume", "vendors"], queryFn: listPerfumeVendors, staleTime: 60_000 });
  const locations = useQuery({ queryKey: ["perfume", "locations"], queryFn: listPerfumeLocations, staleTime: 60_000 });
  if (vendors.isError) return <ListErrorState title="Couldn't load vendors" status={0} message={(vendors.error as Error)?.message} onRetry={() => void vendors.refetch()} />;

  const [vendorId, setVendorId] = useState("");
  const [orderDate, setOrderDate] = useState(todayCT());
  const [expectedBy, setExpectedBy] = useState("");
  const [locationCode, setLocationCode] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ po_id: string; po_number: string; lines: number; total_cost_cents: number; needs_approval: boolean } | null>(null);

  const totalUnits = lines.reduce((s, l) => s + l.qty, 0);
  const totalCostCents = lines.reduce((s, l) => s + l.qty * l.unit_cost_cents, 0);

  const handleAddLine = useCallback(async (item: PerfumeItemHit) => {
    const k = nextKey();
    setLines((prev) => {
      const existing = prev.find((l) => l.item.id === item.id);
      if (existing) return prev.map((l) => l.item.id === item.id ? { ...l, qty: l.qty + 1 } : l);
      return [...prev, { key: k, item, qty: 1, unit_cost_cents: 0, cost_source: null }];
    });
    if (!vendorId) return;
    try {
      const hint = await getPerfumePOLineCost(item.id, vendorId);
      setLines((prev) => prev.map((l) => l.key === k
        ? { ...l, unit_cost_cents: hint.unit_cost_cents ?? 0, cost_source: hint.source }
        : l));
    } catch {}
  }, [vendorId]);

  const save = async () => {
    if (!vendorId) { pushToast(tr("scentsx.po.err_vendor", "Select a vendor"), "error"); return; }
    if (!lines.length) { pushToast(tr("scentsx.po.err_lines", "Add at least one line"), "error"); return; }
    setBusy(true);
    try {
      const r = await createPerfumePurchaseOrder({
        vendor_id: vendorId,
        location_code: locationCode || null,
        order_date: orderDate,
        expected_by: expectedBy || null,
        lines: lines.map((l) => ({ item_id: l.item.id, qty: l.qty, unit_cost_cents: l.unit_cost_cents })),
      });
      setDone({ po_id: r.id, po_number: r.number, lines: lines.length, total_cost_cents: totalCostCents, needs_approval: r.needs_approval });
      setLines([]);
    } catch (e) {
      pushToast(userFacingApiError(e, "PO not saved"), "error");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="rounded-[3px] border border-[#E5E7EB] bg-white" data-testid="po-entry-done">
        <HeaderBar />
        <div className="space-y-3 p-4">
          <div className="text-xs font-semibold text-[#16A34A]" data-testid="po-entry-success">{tr("scentsx.po.saved", "Purchase order saved")}</div>
          {done.needs_approval ? (
            <div className="rounded border border-[#FCD34D] bg-[#FFFBEB] px-3 py-2 text-xs font-semibold text-[#92400E]" data-testid="po-entry-needs-approval">
              {tr("scentsx.po.needs_approval", "This PO exceeds the approval limit — it needs owner approval before it can be received.")}
            </div>
          ) : null}
          <div className="border-t border-[#E5E7EB] pt-3 text-xs" data-testid="po-entry-summary">
            <div className="grid max-w-[220px] grid-cols-2 gap-1">
              <span className="text-[#5B6B82]">{tr("scentsx.po.po_number", "PO Number")}</span>
              <span className="font-mono font-semibold" data-testid="po-entry-po-number">
                <DocLink tab="purchases" id={done.po_id} testId="po-entry-po-link">{done.po_number}</DocLink>
              </span>
              <span className="text-[#5B6B82]">{tr("scentsx.po.lines", "Lines")}</span>
              <span className="font-mono">{done.lines}</span>
              <span className="text-[#5B6B82]">{tr("scentsx.po.total_cost", "Total cost")}</span>
              <span className="font-mono font-semibold" data-testid="po-entry-total">{money(done.total_cost_cents)}</span>
            </div>
            <p className="mt-2 text-[#5B6B82]">{tr("scentsx.po.receive_note", "To receive inventory, open the PO in Inventory › Receive.")}</p>
          </div>
          <Button type="button" variant="primary" className="h-[34px] px-4 text-xs" onClick={() => { setDone(null); setVendorId(""); setLocationCode(""); setOrderDate(todayCT()); setExpectedBy(""); }}>
            {tr("scentsx.po.new_po", "New PO")}
          </Button>
        </div>
      </div>
    );
  }

  type DL = DraftLine & { i: number };
  const cols: ParityColumn<DL>[] = [
    { key: "item", label: tr("scentsx.po.th_item", "Item"), allowWrap: true, render: (r) => (
      <span>{r.item.display_name}{r.item.internal_code ? <span className="ml-1 text-[#9CA3AF]">{r.item.internal_code}</span> : null}</span>
    ) },
    { key: "qty", label: tr("scentsx.po.th_qty", "Qty"), sortable: false, cellClass: "text-right", render: (r) => (
      <input type="number" min={1} max={100000} className={`${ctl} w-16 text-right`} value={r.qty} aria-label={`Qty line ${r.i + 1}`}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => { const v = Math.max(1, Math.min(100000, Number(e.target.value) || 1)); setLines((prev) => prev.map((x) => x.key === r.key ? { ...x, qty: v } : x)); }}
        data-testid={`po-entry-qty-${r.i}`} />
    ) },
    { key: "cost", label: tr("scentsx.po.th_cost", "Unit Cost"), sortable: false, cellClass: "text-right", overflowVisible: true, render: (r) => (
      <span className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        <MoneyInput className="w-24 text-right" ariaLabel={`Unit cost line ${r.i + 1}`} valueCents={r.unit_cost_cents}
          onChangeCents={(v) => setLines((prev) => prev.map((x) => x.key === r.key ? { ...x, unit_cost_cents: v ?? 0, cost_source: "manual" } : x))} />
        {r.cost_source === null ? (
          <span className="whitespace-nowrap text-[10px] text-[#B45309]" data-testid={`po-entry-cost-hint-${r.i}`}>{tr("scentsx.po.no_cost_on_file", "no cost on file — type it")}</span>
        ) : r.cost_source !== "manual" ? (
          <span className="whitespace-nowrap text-[10px] text-[#6B7280]" data-testid={`po-entry-cost-hint-${r.i}`}>{r.cost_source}</span>
        ) : null}
      </span>
    ) },
    { key: "ext", label: tr("scentsx.po.th_ext", "Extension"), sortable: false, cellClass: "text-right font-semibold", render: (r) => r.unit_cost_cents > 0 ? formatUsdCents(r.qty * r.unit_cost_cents) : DASH },
    { key: "rm", label: "", sortable: false, render: (r) => (
      <button type="button" aria-label={`Remove line ${r.i + 1}`} className="text-[#9CA3AF] hover:text-[#B91C1C]" onClick={(e) => { e.stopPropagation(); setLines((prev) => prev.filter((x) => x.key !== r.key)); }}>×</button>
    ) },
  ];

  return (
    <div className="rounded-[3px] border border-[#E5E7EB] bg-white" data-testid="po-entry-panel">
      <HeaderBar />
      <div className="space-y-3 p-4">

        {/* Vendor + dates + location */}
        <div className="flex flex-wrap gap-3">
          <div className="space-y-1">
            <label className="block text-xs font-medium text-[#1F2A44]">{tr("scentsx.po.vendor_label", "Vendor")}</label>
            <SelectCombobox className={`${ctl} w-[220px]`} value={vendorId} onChange={(e) => setVendorId(e.target.value)} data-testid="po-entry-vendor">
              <option value="">{tr("sctsx.po.vendor_placeholder", "— select vendor —")}</option>
              {(vendors.data?.vendors ?? []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </SelectCombobox>
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium text-[#1F2A44]">{tr("scentsx.po.order_date", "Order date")}</label>
            <DatePicker value={orderDate} onChange={setOrderDate} aria-label={tr("scentsx.po.order_date", "Order date")} className="w-[140px]" />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium text-[#1F2A44]">{tr("scentsx.po.expected_by", "Expected by (opt.)")}</label>
            <DatePicker value={expectedBy} onChange={setExpectedBy} aria-label={tr("scentsx.po.expected_by", "Expected by")} className="w-[140px]" />
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-medium text-[#1F2A44]">{tr("scentsx.po.location_label", "Receive at (opt.)")}</label>
            <SelectCombobox className={`${ctl} w-[180px]`} value={locationCode} onChange={(e) => setLocationCode(e.target.value)} data-testid="po-entry-location">
              <option value="">{tr("scentsx.po.location_placeholder", "— any location —")}</option>
              {(locations.data?.locations ?? []).filter((l) => l.active).map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
            </SelectCombobox>
          </div>
        </div>

        {/* Item search */}
        <div className="border-t border-[#E5E7EB] pt-3">
          <div className="mb-1 text-xs font-medium text-[#1F2A44]">{tr("scentsx.po.add_item", "Add item")}</div>
          <ItemSearch onAdd={(item) => void handleAddLine(item)} />
        </div>

        {/* Line grid */}
        {lines.length > 0 ? (
          <ParityTable<DL> selectable
            rows={lines.map((l, i) => ({ ...l, i }))}
            rowKey={(r) => String(r.key)}
            storageKey="scentsx-po-entry-lines-v1"
            columns={cols}
            emptyText={tr("sctsx.po.no_lines", "No lines yet.")}
            tableTestId="po-entry-lines"
          />
        ) : null}

        {/* Money column + save */}
        {lines.length > 0 ? (
          <div className="border-t border-[#E5E7EB] pt-3">
            <div className="grid max-w-[220px] grid-cols-2 gap-1 text-xs ml-auto">
              <span className="text-[#5B6B82]">{tr("scentsx.po.total_units", "Total units")}</span>
              <span className="font-semibold tabular-nums" data-testid="po-entry-total-units">{totalUnits}</span>
              <span className="text-[#5B6B82]">{tr("scentsx.po.total_cost", "Total cost")}</span>
              <span className="font-bold" data-testid="po-entry-total-cost">{totalCostCents > 0 ? money(totalCostCents) : DASH}</span>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <Button type="button" variant="primary" className="h-[34px] px-4 text-xs" disabled={busy || !vendorId} onClick={() => void save()} data-testid="po-entry-save">
                {busy ? tr("scentsx.po.saving", "Saving…") : tr("scentsx.po.save", "Save PO")}
              </Button>
              <Button type="button" variant="secondary" className="h-[34px] px-4 text-xs" onClick={() => setLines([])} data-testid="po-entry-clear">
                {tr("scentsx.po.clear", "Clear")}
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
