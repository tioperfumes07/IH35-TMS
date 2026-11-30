/**
 * PERFUME — Purchasing home (owner 2026-11-28 21:37 CT "every single module must follow the transp app format,
 * a home page for each module with kpis, relevant data, graphics"). Every number is live from
 * GET /api/v1/perfume/purchasing/home; each tile opens the Purchasing tab it counts.
 */
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumePurchasingHome } from "../../api/perfume";
import { DocLink } from "./perfumeDocParts";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const usDate = (d: string | null | undefined) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : "—");
const NAVY = "#1B2333";
const GREEN = "#16A34A";

export function PerfumePurchasingHome() {
  const q = useQuery({ queryKey: ["perfume", "purchasing-home"], queryFn: getPerfumePurchasingHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Purchasing home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  const months = (q.data?.by_month ?? []).map((m) => ({ ...m, label: `${m.month.slice(5, 7)}/${m.month.slice(2, 4)}` }));
  return (
    <div className="space-y-4" data-testid="perfume-purchasing-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Open POs" number={n(k?.open)} to="/perfume?tab=purchases" />
        <KpiCard label="Lines to receive" number={n(k?.to_receive_lines)} to="/perfume?tab=receiving" />
        <KpiCard label="Pending value" number={k?.pending_value_cents != null ? money(k.pending_value_cents) : "—"} to="/perfume?tab=purchases" />
        <KpiCard label="Received" number={n(k?.received)} to="/perfume?tab=purchases" />
        <KpiCard label="Cancelled" number={n(k?.cancelled)} to="/perfume?tab=purchases" />
        <KpiCard label="Total POs" number={n(k?.total)} to="/perfume?tab=purchases" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">Last 12 months — POs placed vs value</div>
          <div className="h-[240px]" data-testid="perfume-purchasing-months">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={months}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} yAxisId="left" />
                <YAxis orientation="right" tick={{ fontSize: 11 }} yAxisId="right" tickFormatter={(v: number) => `$${(v / 100000).toFixed(0)}K`} />
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                <Tooltip formatter={(v: any, name: any) => (name as string) === "value_cents" ? money(v as number) : v} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="pos" name="POs" fill={NAVY} yAxisId="left" />
                <Bar dataKey="value_cents" name="Value" fill={GREEN} yAxisId="right" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <ParityTable selectable
          cardTitle title="Top vendors (open POs)"
          rows={q.data?.by_vendor ?? []}
          rowKey={(r) => r.vendor_id}
          loading={q.isLoading}
          storageKey="perfume-purchasing-home-vendors-v1"
          exportFilename="Purchasing by vendor"
          exportExcel
          emptyText="No purchase orders on file."
          columns={[
            { key: "vendor_name", label: "Vendor", sortable: true, render: (r) => <DocLink tab="suppliers" id={r.vendor_id}>{r.vendor_name}</DocLink>, exportValue: (r) => r.vendor_name },
            { key: "open", label: "Open POs", sortable: true, cellClass: "text-right tabular-nums", render: (r) => n(r.open) },
            { key: "total_cents", label: "Open value", sortable: true, cellClass: "text-right tabular-nums", render: (r) => money(r.total_cents), exportValue: (r) => r.total_cents / 100 },
          ]}
        />
      </div>
      <ParityTable selectable
        cardTitle title="Recent purchase orders"
        rows={q.data?.recent_pos ?? []}
        rowKey={(r) => r.id}
        loading={q.isLoading}
        storageKey="perfume-purchasing-home-recent-v1"
        exportFilename="Recent POs"
        exportExcel
        emptyText="No purchase orders on file."
        columns={[
          { key: "number", label: "PO #", sortable: true, render: (r) => <DocLink tab="purchases" id={r.id}>{r.number}</DocLink>, exportValue: (r) => r.number },
          { key: "vendor_name", label: "Vendor", sortable: true, render: (r) => (r.vendor_id && r.vendor_name ? <DocLink tab="suppliers" id={r.vendor_id}>{r.vendor_name}</DocLink> : (r.vendor_name ?? "—")), exportValue: (r) => r.vendor_name ?? "" },
          { key: "order_date", label: "Date", sortable: true, render: (r) => usDate(r.order_date) },
          { key: "status", label: "Status", sortable: true, render: (r) => r.status },
          { key: "total_cents", label: "Value", sortable: true, cellClass: "text-right tabular-nums", render: (r) => money(r.total_cents), exportValue: (r) => r.total_cents / 100 },
        ]}
      />
    </div>
  );
}
