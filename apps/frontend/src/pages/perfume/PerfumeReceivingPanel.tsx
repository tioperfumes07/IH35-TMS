/**
 * PERFUME — Receive inventory (owner 2026-11-28 21:09 CT: "we are missing receiving inventory tab and format").
 * Shows all open PO lines awaiting receipt, grouped by PO. Owner enters qty and optional lot code per line,
 * picks the arrival site, and clicks Receive. History table shows the last 500 receipts.
 * No goods are auto-received — every receipt is a deliberate owner action.
 */
import { useMemo, useState, useRef, useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Combobox } from "../../components/Combobox";
import { KpiCard } from "../../components/layout/KpiCard";
import { useToast } from "../../components/Toast";
import { ListErrorState } from "../../components/ListErrorState";
import { userFacingApiError } from "../../lib/api-error-message";
import {
  listPerfumeReceiving, listPerfumePurchaseOrders, listPerfumeVendors,
  receivePerfumePurchaseLines, downloadPerfumeFile,
  type PerfumeReceivingOpenLine, type PerfumeReceivingHistoryRow,
} from "../../api/perfume";
import { tr } from "./perfumeI18n";
import { ctl, DASH, DocLink, money, SitePicker, usDate } from "./perfumeDocParts";
import { ParityTable } from "../../components/parity/ParityTable";

type LineEntry = { qty: number; lot_code: string };

function groupByPo(lines: PerfumeReceivingOpenLine[]) {
  const map = new Map<string, { po_id: string; po_number: string; vendor_name: string; location_code: string | null; lines: PerfumeReceivingOpenLine[] }>();
  for (const l of lines) {
    if (!map.has(l.po_id)) map.set(l.po_id, { po_id: l.po_id, po_number: l.po_number, vendor_name: l.vendor_name, location_code: l.location_code, lines: [] });
    map.get(l.po_id)!.lines.push(l);
  }
  return [...map.values()];
}

export function PerfumeReceivingPanel() {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [vendorId, setVendorId] = useState<string | null>(null);
  const [poId, setPoId] = useState<string | null>(null);
  const [scan, setScan] = useState("");
  const [site, setSite] = useState<string | null>(null);
  const [entries, setEntries] = useState<Record<string, LineEntry>>({});
  const scanRef = useRef<HTMLInputElement>(null);

  const data = useQuery({ queryKey: ["perfume", "receiving", vendorId, poId], queryFn: () => listPerfumeReceiving({ vendor_id: vendorId ?? undefined, po_id: poId ?? undefined }) });
  const vendors = useQuery({ queryKey: ["perfume", "vendors"], queryFn: () => listPerfumeVendors() });
  const pos = useQuery({ queryKey: ["perfume", "purchase-orders"], queryFn: listPerfumePurchaseOrders });

  const open = useMemo(() => data.data?.open ?? [], [data.data]);
  const history = useMemo(() => data.data?.history ?? [], [data.data]);
  const groups = useMemo(() => groupByPo(open), [open]);

  const totalOpen = open.reduce((t, l) => t + l.qty_open, 0);
  const totalOpenCost = open.reduce((t, l) => t + l.qty_open * l.unit_cost_cents, 0);
  const totalReceived = history.reduce((t, r) => t + r.qty, 0);

  const vendorOpts = useMemo(() => (vendors.data?.vendors ?? []).map((v) => ({ value: v.id, label: v.name })), [vendors.data]);
  const poOpts = useMemo(() => (pos.data?.purchase_orders ?? []).filter((p) => p.status === "open").map((p) => ({ value: p.id, label: `${p.number} — ${p.vendor_name}` })), [pos.data]);

  const setEntry = useCallback((lineId: string, field: keyof LineEntry, val: string | number) => {
    setEntries((prev) => ({ ...prev, [lineId]: { qty: prev[lineId]?.qty ?? 0, lot_code: prev[lineId]?.lot_code ?? "", [field]: val } }));
  }, []);

  const handleScan = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    const q = scan.trim().toLowerCase();
    if (!q) return;
    const match = open.find((l) => l.upc?.toLowerCase() === q || l.internal_code?.toLowerCase() === q || l.vendor_sku?.toLowerCase() === q);
    if (!match) { pushToast(tr("perfume.recv.notFound", "No open line matches that code"), "error"); return; }
    const cur = entries[match.line_id] ?? { qty: 0, lot_code: "" };
    const newQty = Math.min(cur.qty + 1, match.qty_open);
    setEntries((prev) => ({ ...prev, [match.line_id]: { ...cur, qty: newQty } }));
    setScan("");
  }, [scan, open, entries, pushToast]);

  const receiveMutation = useMutation({
    mutationFn: async ({ poId: id, locationCode, lines }: { poId: string; locationCode: string | undefined; lines: Array<{ line_id: string; qty: number; lot_code?: string | null }> }) =>
      receivePerfumePurchaseLines(id, { location_code: locationCode, lines }),
    onSuccess: (result, { poId: id }) => {
      pushToast(`${result.units} unit${result.units === 1 ? "" : "s"} received`, "success");
      setEntries((prev) => {
        const next = { ...prev };
        const group = groups.find((g) => g.po_id === id);
        group?.lines.forEach((l) => { delete next[l.line_id]; });
        return next;
      });
      void qc.invalidateQueries({ queryKey: ["perfume", "receiving"] });
      void qc.invalidateQueries({ queryKey: ["perfume", "purchase-orders"] });
      void qc.invalidateQueries({ queryKey: ["perfume", "inventory"] });
    },
    onError: (e) => pushToast(userFacingApiError(e, "Receive failed"), "error"),
  });

  const handleReceive = (group: ReturnType<typeof groupByPo>[0]) => {
    const lines = group.lines.flatMap((l) => {
      const e = entries[l.line_id];
      if (!e || e.qty <= 0) return [];
      return [{ line_id: l.line_id, qty: e.qty, lot_code: e.lot_code || null }];
    });
    if (!lines.length) { pushToast(tr("perfume.recv.noQty", "Enter at least one quantity to receive"), "error"); return; }
    const loc = site ?? group.location_code ?? undefined;
    if (!loc) { pushToast(tr("perfume.recv.noSite", "Pick the site the goods arrive at"), "error"); return; }
    receiveMutation.mutate({ poId: group.po_id, locationCode: loc, lines });
  };

  if (data.isError) return <ListErrorState title={tr("perfume.recv.error", "Couldn't load the receiving queue")} status={0} message={(data.error as Error)?.message} onRetry={() => void data.refetch()} />;

  return (
    <div className="space-y-3" data-testid="perfume-receiving-panel">
      {/* KPIs */}
      <div className="grid grid-cols-2 gap-[10px] md:grid-cols-4" data-testid="perfume-recv-kpis">
        <KpiCard label={tr("perfume.recv.kpi_pos", "Open POs to receive")} number={groups.length.toLocaleString("en-US")} to="/perfume?tab=purchases" />
        <KpiCard label={tr("perfume.recv.kpi_lines", "Open lines")} number={open.length.toLocaleString("en-US")} to="/perfume?tab=receiving" />
        <KpiCard label={tr("perfume.recv.kpi_units", "Units still open")} number={totalOpen.toLocaleString("en-US")} to="/perfume?tab=receiving" />
        <KpiCard label={tr("perfume.recv.kpi_cost", "Open cost")} number={money(totalOpenCost)} to="/perfume?tab=receiving" />
      </div>

      {/* Filters + scan */}
      <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3" aria-label={tr("perfume.recv.openTitle", "Open purchase order lines")}>
        <div className="flex flex-wrap items-center gap-2">
          <Combobox ariaLabel={tr("perfume.recv.vendor", "Vendor")} value={vendorId} onChange={setVendorId} options={vendorOpts}
            placeholder={tr("perfume.recv.anyVendor", "All vendors")} allowClear dataTestId="perfume-recv-vendor" />
          <Combobox ariaLabel={tr("perfume.recv.po", "Purchase order")} value={poId} onChange={setPoId} options={poOpts}
            placeholder={tr("perfume.recv.anyPo", "All POs")} allowClear dataTestId="perfume-recv-po" />
          <SitePicker value={site} onChange={setSite} label={tr("perfume.recv.site", "Arrival site")} testId="perfume-recv-site" />
        </div>
        <div className="flex items-center gap-2">
          <input ref={scanRef} type="search" className={`${ctl} max-w-[280px]`}
            aria-label={tr("perfume.recv.scan", "Scan UPC, TIO code or vendor SKU")}
            placeholder={tr("perfume.recv.scanPh", "Scan UPC / TIO code — Enter adds +1")}
            value={scan} onChange={(e) => setScan(e.target.value)} onKeyDown={handleScan}
            data-testid="perfume-recv-scan" />
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" data-testid="perfume-recv-export"
            onClick={() => void downloadPerfumeFile("/api/v1/perfume/receiving/export.xlsx", "Receiving queue.xlsx").catch((e) => pushToast(userFacingApiError(e, "Export failed"), "error"))}>
            {tr("perfume.recv.export", "Export (Excel)")}
          </Button>
        </div>

        {data.isLoading ? <div className="py-6 text-center text-xs text-[#6B7280]">{tr("perfume.recv.loading", "Loading…")}</div> : groups.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#6B7280]" data-testid="perfume-recv-empty">{tr("perfume.recv.empty", "No open lines waiting to be received.")}</div>
        ) : groups.map((g) => (
          <div key={g.po_id} className="rounded-[2px] border border-[#E5E7EB] bg-[#FAFAFA] p-2 space-y-1" data-testid={`perfume-recv-po-${g.po_id}`}>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-section-header font-700 uppercase tracking-wide text-[#4B5563]">
                <DocLink tab="purchases" id={g.po_id}>{g.po_number}</DocLink>
              </span>
              <span className="text-[#6B7280]">— {g.vendor_name}</span>
              {g.lines[0]?.expected_by ? <span className="text-[#6B7280]">· expected {usDate(g.lines[0].expected_by)}</span> : null}
            </div>
            <table className="w-full text-xs" aria-label={`Lines for ${g.po_number}`}>
              <thead>
                <tr className="text-section-header font-700 uppercase text-[#4B5563]">
                  <th className="text-left pb-1 pr-2">Item</th>
                  <th className="text-right pb-1 pr-2 w-14">Ordered</th>
                  <th className="text-right pb-1 pr-2 w-14">Received</th>
                  <th className="text-right pb-1 pr-2 w-14">Open</th>
                  <th className="text-right pb-1 pr-2 w-20">Unit cost</th>
                  <th className="text-left pb-1 pr-2 w-24">Receive qty</th>
                  <th className="text-left pb-1 w-28">Lot (optional)</th>
                </tr>
              </thead>
              <tbody>
                {g.lines.map((l) => {
                  const e = entries[l.line_id] ?? { qty: 0, lot_code: "" };
                  return (
                    <tr key={l.line_id} className="border-t border-[#F3F4F6]">
                      <td className="py-1 pr-2">
                        <div>{l.display_name ?? l.description}</div>
                        {l.internal_code ? <div className="text-xs text-[#6B7280]">{l.internal_code}{l.upc ? ` · ${l.upc}` : ""}</div> : null}
                        {l.vendor_sku ? <div className="text-xs text-[#6B7280]">SKU {l.vendor_sku}</div> : null}
                      </td>
                      <td className="py-1 pr-2 text-right tabular-nums">{l.qty.toLocaleString("en-US")}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{l.qty_received.toLocaleString("en-US")}</td>
                      <td className="py-1 pr-2 text-right tabular-nums text-[#2563EB] font-600">{l.qty_open.toLocaleString("en-US")}</td>
                      <td className="py-1 pr-2 text-right tabular-nums">{money(l.unit_cost_cents)}</td>
                      <td className="py-1 pr-2">
                        <input type="number" min={0} max={l.qty_open} step={1}
                          aria-label={`Receive qty for ${l.display_name ?? l.description}`}
                          className={`${ctl} w-20 text-right tabular-nums`}
                          value={e.qty || ""}
                          onChange={(ev) => setEntry(l.line_id, "qty", Math.max(0, Math.min(l.qty_open, parseInt(ev.target.value, 10) || 0)))}
                          data-testid={`perfume-recv-qty-${l.line_id}`} />
                      </td>
                      <td className="py-1">
                        <input type="text" maxLength={80}
                          aria-label={`Lot code for ${l.display_name ?? l.description}`}
                          className={`${ctl} w-28`}
                          placeholder={tr("perfume.recv.lotPh", "Lot code")}
                          value={e.lot_code}
                          onChange={(ev) => setEntry(l.line_id, "lot_code", ev.target.value)}
                          data-testid={`perfume-recv-lot-${l.line_id}`} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="flex justify-end pt-1">
              <Button type="button" className="h-[30px] px-4 text-xs" data-testid={`perfume-recv-submit-${g.po_id}`}
                disabled={receiveMutation.isPending}
                onClick={() => handleReceive(g)}>
                {tr("perfume.recv.receive", "Receive")}
              </Button>
            </div>
          </div>
        ))}
      </section>

      {/* History */}
      <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3" aria-label={tr("perfume.recv.histTitle", "Receipt history")}>
        <div className="flex items-center justify-between">
          <span className="text-section-header font-700 uppercase tracking-wide text-[#4B5563]">
            {tr("perfume.recv.histTitle", "Receipt history")} · {totalReceived.toLocaleString("en-US")} {tr("perfume.recv.units", "units")}
          </span>
        </div>
        <ParityTable<PerfumeReceivingHistoryRow> selectable
          rows={history}
          rowKey={(r) => r.lot_id}
          loading={data.isLoading}
          storageKey="perfume-recv-history-v1"
          exportFilename="TIO receive history"
          exportExcel
          columns={[
            { key: "received_on", label: "Date", sortable: true, render: (r) => usDate(r.received_on), exportValue: (r) => r.received_on },
            { key: "po_number", label: "PO", sortable: true, render: (r) => r.po_id && r.po_number ? <DocLink tab="purchases" id={r.po_id}>{r.po_number}</DocLink> : DASH, exportValue: (r) => r.po_number ?? "" },
            { key: "vendor_name", label: "Vendor", sortable: true, render: (r) => r.vendor_name ?? DASH, exportValue: (r) => r.vendor_name ?? "" },
            { key: "item_name", label: "Item", sortable: true, render: (r) => <><div>{r.item_name ?? DASH}</div>{r.internal_code ? <div className="text-xs text-[#6B7280]">{r.internal_code}</div> : null}</>, exportValue: (r) => r.item_name ?? "" },
            { key: "qty", label: "Qty", sortable: true, className: "text-right", render: (r) => r.qty.toLocaleString(), exportValue: (r) => r.qty },
            { key: "lot_code", label: "Lot", sortable: true, render: (r) => r.lot_code ?? DASH, exportValue: (r) => r.lot_code ?? "" },
            { key: "unit_cost_cents", label: "Unit cost", sortable: true, className: "text-right", render: (r) => money(r.unit_cost_cents), exportValue: (r) => r.unit_cost_cents / 100 },
            { key: "total_cost_cents", label: "Total cost", sortable: true, className: "text-right", render: (r) => money(r.total_cost_cents), exportValue: (r) => r.total_cost_cents / 100 },
            { key: "location_code", label: "Site", sortable: true, render: (r) => r.location_code, exportValue: (r) => r.location_code },
          ]}
        />
      </section>
    </div>
  );
}
