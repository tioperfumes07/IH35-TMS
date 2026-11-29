/**
 * PERFUME — Customers home (L.55, owner 2026-11-28 21:37 CT).
 */
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeCustomersHome } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
const $ = (cents: number | null | undefined) => cents == null ? "—" : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 0 })}`;
const NAVY = "#1B2333";
const GREEN = "#16A34A";

export function PerfumeCustomersHome() {
  const q = useQuery({ queryKey: ["perfume", "customers-home"], queryFn: getPerfumeCustomersHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Customers home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  const months = (q.data?.sales_by_month ?? []).map((m) => ({ ...m, label: m.month.slice(5, 7) + "/" + m.month.slice(2, 4), rev: m.revenue_cents / 100 }));
  return (
    <div className="space-y-4" data-testid="perfume-customers-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Approved customers" number={n(k?.total)} to="/perfume?tab=customers" />
        <KpiCard label="Active last 90 days" number={n(k?.active_90d)} to="/perfume?tab=customers" />
        <KpiCard label="No purchase 90 days" number={n(k?.no_purchase_90d)} to="/perfume?tab=customers" />
        <KpiCard label="With open orders" number={n(k?.with_ar)} to="/perfume?tab=orders" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">Last 12 months — revenue</div>
          <div className="h-[240px]" data-testid="perfume-customers-revenue-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={months}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickFormatter={(v: number) => `$${(v / 1000).toFixed(0)}k`} />
                <Tooltip formatter={(v) => [`$${Number(v).toLocaleString("en-US")}`, "Revenue"]} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="rev" name="Revenue ($)" fill={GREEN} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">Last 12 months — orders</div>
          <div className="h-[240px]" data-testid="perfume-customers-orders-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={months}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="orders" name="Orders" fill={NAVY} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>
      <ParityTable selectable
        cardTitle title="Top customers — last 12 months"
        rows={q.data?.top_by_revenue ?? []}
        rowKey={(r) => r.id}
        loading={q.isLoading}
        storageKey="perfume-customers-home-top-v1"
        exportFilename="Customers by revenue"
        exportExcel
        emptyText="No approved customers on file."
        columns={[
          { key: "name", label: "Customer", sortable: true },
          { key: "orders", label: "Orders", sortable: true, render: (r) => n(r.orders) },
          { key: "revenue_cents", label: "Revenue", sortable: true, render: (r) => $(r.revenue_cents) },
        ]}
      />
    </div>
  );
}
