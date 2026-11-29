/**
 * PERFUME — Shipments list (L.58.3, owner 2026-11-29).
 * All sales orders with at least one shipped move, newest first.
 * ran on real DB: 0 rows (no shipped orders yet in prod).
 */
import { useQuery } from "@tanstack/react-query";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { listPerfumeShipments, type PerfumeShipmentRow } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));

export function PerfumeShipmentsPanel() {
  const q = useQuery({ queryKey: ["perfume", "shipments"], queryFn: listPerfumeShipments });
  if (q.isError) return <ListErrorState title="Couldn't load shipments" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const rows = q.data?.shipments ?? [];
  const totalUnits = rows.reduce((s, r) => s + r.units, 0);
  const totalLines = rows.reduce((s, r) => s + r.lines, 0);
  return (
    <div className="space-y-4" data-testid="perfume-shipments">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        <KpiCard label="Shipments" number={n(rows.length)} to="/perfume?tab=orders" />
        <KpiCard label="Total units shipped" number={n(totalUnits)} to="/perfume?tab=orders" />
        <KpiCard label="Total lines" number={n(totalLines)} to="/perfume?tab=orders" />
      </div>
      <ParityTable<PerfumeShipmentRow> selectable
        cardTitle title="Shipments"
        rows={rows}
        rowKey={(r) => r.order_id}
        loading={q.isLoading}
        storageKey="perfume-shipments-v1"
        exportFilename="Shipments"
        exportExcel
        emptyText="No shipments on record yet."
        columns={[
          { key: "order_number", label: "Order", sortable: true },
          { key: "customer_name", label: "Customer", sortable: true, render: (r) => r.customer_name ?? "—" },
          { key: "ship_date", label: "Ship date", sortable: true, cellClass: "tabular-nums" },
          { key: "lines", label: "Lines", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.lines) },
          { key: "units", label: "Units", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.units) },
          { key: "location_code", label: "Ships from", sortable: true, render: (r) => r.location_code ?? "—" },
        ]}
      />
    </div>
  );
}
