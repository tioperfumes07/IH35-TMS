/**
 * PERFUME — Sales home (owner 2026-11-28 21:37 CT "every single module must follow the transp app format,
 * a home page for each module with kpis, relevant data, graphics"). Every number is live from
 * GET /api/v1/perfume/sales/home; each tile opens the Sales tab it counts.
 */
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeSalesHome } from "../../api/perfume";
import { DocLink } from "./perfumeDocParts";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const NAVY = "#1B2333";
const GREEN = "#16A34A";

export function PerfumeSalesHome() {
  const q = useQuery({ queryKey: ["perfume", "sales-home"], queryFn: getPerfumeSalesHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Sales home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  const months = (q.data?.by_month ?? []).map((m) => ({ ...m, label: `${m.month.slice(5, 7)}/${m.month.slice(2, 4)}` }));
  return (
    <div className="space-y-4" data-testid="perfume-sales-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Store sale" number={n(k?.pos_today)} to="/perfume?tab=storesale" />
        <KpiCard label="Open quotes" number={n(k?.quotes_open)} to="/perfume?tab=quotes" />
        <KpiCard label="Open orders" number={n(k?.orders_open)} to="/perfume?tab=orders" />
        <KpiCard label="Shipped this month" number={k?.shipped_this_month_cents != null ? money(k.shipped_this_month_cents) : "—"} to="/perfume?tab=orders" />
        <KpiCard label="Open orders value" number={k?.open_orders_cents != null ? money(k.open_orders_cents) : "—"} to="/perfume?tab=orders" />
        <KpiCard label="Total quotes" number={n(k?.quotes_total)} to="/perfume?tab=quotes" />
        <KpiCard label="Total orders" number={n(k?.orders_total)} to="/perfume?tab=orders" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">Last 12 months — quotes · orders · ordered $</div>
          <div className="h-[240px]" data-testid="perfume-sales-months">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={months}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} yAxisId="left" />
                <YAxis orientation="right" tick={{ fontSize: 11 }} yAxisId="right" tickFormatter={(v: number) => `$${(v / 100000).toFixed(0)}K`} />
                {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                <Tooltip formatter={(v: any, name: any) => (name as string) === "ordered_cents" ? money(v as number) : v} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="quotes" name="Quotes" fill={NAVY} yAxisId="left" />
                <Bar dataKey="orders" name="Orders" fill="#6B7280" yAxisId="left" />
                <Bar dataKey="ordered_cents" name="Ordered $" fill={GREEN} yAxisId="right" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <ParityTable selectable
          cardTitle title="Top customers by value"
          rows={q.data?.top_customers ?? []}
          rowKey={(r) => r.company_id ?? r.customer_name}
          loading={q.isLoading}
          storageKey="perfume-sales-home-customers-v1"
          exportFilename="Top customers"
          exportExcel
          emptyText="No orders on file."
          columns={[
            { key: "customer_name", label: "Customer", sortable: true, render: (r) => (r.company_id ? <DocLink tab="customers" id={r.company_id}>{r.customer_name}</DocLink> : r.customer_name), exportValue: (r) => r.customer_name },
            { key: "orders", label: "Orders", sortable: true, cellClass: "text-right tabular-nums", render: (r) => n(r.orders) },
            { key: "total_cents", label: "Total value", sortable: true, cellClass: "text-right tabular-nums", render: (r) => money(r.total_cents), exportValue: (r) => r.total_cents / 100 },
          ]}
        />
      </div>
    </div>
  );
}
