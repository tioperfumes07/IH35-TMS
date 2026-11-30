/**
 * PERFUME — Shipments list (L.58.3, owner 2026-11-29; filters + linkage owner 2026-11-30 "combo box filters … the linkage").
 * Every sales order with at least one shipment move, newest first. Filters: customer and ships-from (multi-select), order status,
 * ship-date range, search. Each row links both ways: the order (opens its page, where the packing slip and moves live) and the
 * customer card. Ship date is the business date (America/Chicago). Read only.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { MultiSelectDropdown } from "../../components/forms/MultiSelectDropdown";
import { DatePicker } from "../../components/forms/DatePicker";
import { SelectCombobox } from "../../components/Combobox";
import { listPerfumeShipments, type PerfumeShipmentRow } from "../../api/perfume";
import { tr } from "./perfumeI18n";
import { ctl, DASH, DocLink, usDate } from "./perfumeDocParts";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
const STATUS_TEXT = { open: "Partly shipped", shipped: "Shipped", cancelled: "Cancelled" } as const;
const NO_CUSTOMER = "__none__";

export function PerfumeShipmentsPanel() {
  const q = useQuery({ queryKey: ["perfume", "shipments"], queryFn: listPerfumeShipments });
  const [customers, setCustomers] = useState<string[]>([]);
  const [sites, setSites] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const all = useMemo(() => q.data?.shipments ?? [], [q.data]);
  const customerOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of all) m.set(r.company_id ?? NO_CUSTOMER, r.company_id ? (r.customer_name ?? "—") : "Not linked to a contact");
    return [...m].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [all]);
  const siteOptions = useMemo(() => [...new Set(all.map((r) => r.location_code ?? ""))].sort().map((s) => ({ value: s, label: s || "No store" })), [all]);
  const rows = all.filter((r) => (!customers.length || customers.includes(r.company_id ?? NO_CUSTOMER))
    && (!sites.length || sites.includes(r.location_code ?? ""))
    && (!status || r.order_status === status)
    && (!from || r.ship_date >= from) && (!to || r.ship_date <= to)
    && (!search.trim() || `${r.order_number} ${r.customer_name ?? ""} ${r.ship_to ?? ""} ${r.shipping_method ?? ""}`.toLowerCase().includes(search.trim().toLowerCase())));
  const filtered = customers.length > 0 || sites.length > 0 || Boolean(status || from || to || search.trim());
  if (q.isError) return <ListErrorState title="Couldn't load shipments" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const totalUnits = rows.reduce((s, r) => s + r.units, 0);
  const totalLines = rows.reduce((s, r) => s + r.lines, 0);
  return (
    <div className="space-y-4" data-testid="perfume-shipments">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label={tr("perfume.ship.kpi_all", "Orders with shipments")} number={n(all.length)} onClick={() => setStatus("")} />
        <KpiCard label={tr("perfume.ship.kpi_shipped", "Fully shipped")} number={n(all.filter((r) => r.order_status === "shipped").length)} onClick={() => setStatus("shipped")} />
        <KpiCard label={tr("perfume.ship.kpi_partly", "Partly shipped")} number={n(all.filter((r) => r.order_status === "open").length)} onClick={() => setStatus("open")} />
        <KpiCard label={tr("perfume.ship.kpi_cancelled", "Cancelled after shipping")} number={n(all.filter((r) => r.order_status === "cancelled").length)} onClick={() => setStatus("cancelled")} />
      </div>
      <div className="flex flex-wrap items-end gap-2 text-xs" data-testid="perfume-shipments-filters">
        <MultiSelectDropdown label={tr("perfume.ship.customer", "Customer")} allLabel={tr("perfume.ship.all_customers", "All customers")} searchable data-testid="perfume-shipments-customer"
          options={customerOptions} selected={customers} onChange={setCustomers} />
        <MultiSelectDropdown label={tr("perfume.ship.site", "Ships from")} allLabel={tr("perfume.ship.all_sites", "All stores")} data-testid="perfume-shipments-site"
          options={siteOptions} selected={sites} onChange={setSites} />
        <label className="text-left">{tr("perfume.ship.status", "Order status")}
          <SelectCombobox className={`${ctl} block w-[160px]`} aria-label={tr("perfume.ship.status_aria", "Order status")} value={status} onChange={(e) => setStatus(e.target.value)} data-testid="perfume-shipments-status">
            <option value="">{tr("perfume.ship.any_status", "Any status")}</option>
            {(Object.keys(STATUS_TEXT) as (keyof typeof STATUS_TEXT)[]).map((s) => <option key={s} value={s}>{STATUS_TEXT[s]}</option>)}
          </SelectCombobox>
        </label>
        <label className="text-left">{tr("perfume.ship.from", "Shipped from")} <DatePicker aria-label={tr("perfume.ship.from_aria", "Shipped from")} value={from} onChange={(v) => setFrom(v || "")} /></label>
        <label className="text-left">{tr("perfume.ship.to", "Shipped to")} <DatePicker aria-label={tr("perfume.ship.to_aria", "Shipped to")} value={to} onChange={(v) => setTo(v || "")} /></label>
        <label className="text-left">{tr("perfume.ship.search", "Search")}
          <input className={`${ctl} block w-[200px]`} aria-label={tr("perfume.ship.search_aria", "Search shipments")} placeholder={tr("perfume.ship.search_ph", "Order, customer, ship-to, method")} value={search} onChange={(e) => setSearch(e.target.value)} data-testid="perfume-shipments-search" />
        </label>
      </div>
      <div className="text-left text-xs text-[#4A5A6A]" data-testid="perfume-shipments-totals">{`${n(rows.length)} shown · ${n(totalUnits)} units · ${n(totalLines)} lines`}</div>
      <ParityTable<PerfumeShipmentRow> selectable
        cardTitle title={tr("perfume.ship.title", "Shipments")}
        rows={rows}
        rowKey={(r) => r.order_id}
        loading={q.isLoading}
        storageKey="perfume-shipments-v2"
        exportFilename="Shipments"
        exportExcel
        emptyText={filtered ? "No shipment matches these filters." : "No shipments on record yet."}
        columns={[
          { key: "order_number", label: "Order", sortable: true, render: (r) => <DocLink tab="orders" id={r.order_id} testId={`perfume-shipment-order-${r.order_id}`}>{r.order_number}</DocLink>, exportValue: (r) => r.order_number },
          { key: "customer_name", label: "Customer", sortable: true,
            render: (r) => (r.company_id ? <DocLink tab="customers" id={r.company_id}>{r.customer_name ?? "—"}</DocLink> : <span title={tr("perfume.ship.not_linked", "Not linked to a contact yet")}>{r.customer_name ?? DASH}</span>), exportValue: (r) => r.customer_name ?? "" },
          { key: "ship_date", label: "Last shipped", sortable: true, cellClass: "tabular-nums", render: (r) => usDate(r.ship_date), exportValue: (r) => r.ship_date },
          { key: "order_status", label: "Order", sortable: true, render: (r) => STATUS_TEXT[r.order_status] ?? r.order_status, exportValue: (r) => STATUS_TEXT[r.order_status] ?? r.order_status },
          { key: "moves", label: "Shipments", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.moves) },
          { key: "lines", label: "Lines", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.lines) },
          { key: "units", label: "Units", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.units) },
          { key: "location_code", label: "Ships from", sortable: true, render: (r) => r.location_code ?? DASH, exportValue: (r) => r.location_code ?? "" },
          { key: "shipping_method", label: "Method", sortable: true, render: (r) => r.shipping_method ?? DASH, exportValue: (r) => r.shipping_method ?? "" },
          { key: "ship_to", label: "Ship to", render: (r) => r.ship_to ?? DASH, exportValue: (r) => r.ship_to ?? "" },
        ]}
      />
    </div>
  );
}
