/**
 * PERFUME — Vendors home (L.55, owner 2026-11-28 21:37 CT).
 */
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeVendorsHome } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
const $ = (cents: number | null | undefined) => cents == null ? "—" : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 0 })}`;
const NAVY = "#1B2333";
const GREEN = "#16A34A";

export function PerfumeVendorsHome() {
  const q = useQuery({ queryKey: ["perfume", "vendors-home"], queryFn: getPerfumeVendorsHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Vendors home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  const months = (q.data?.purchases_by_month ?? []).map((m) => ({ ...m, label: m.month.slice(5, 7) + "/" + m.month.slice(2, 4), amt: m.amount_cents / 100 }));
  return (
    <div className="space-y-4" data-testid="perfume-vendors-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Approved vendors" number={n(k?.total)} to="/perfume?tab=vendors" />
        <KpiCard label="With price list" number={n(k?.with_pricelist)} to="/perfume?tab=suppliers" />
        <KpiCard label="With open POs" number={n(k?.with_ap)} to="/perfume?tab=purchases" />
        <KpiCard label="Active last 90 days" number={n(k?.active_90d)} to="/perfume?tab=vendors" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">Last 12 months — purchases</div>
          <div className="h-[240px]" data-testid="perfume-vendors-purchases-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={months}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickFormatter={(v: number) => `$${(v / 1000).toFixed(0)}k`} />
                <Tooltip formatter={(v) => [`$${Number(v).toLocaleString("en-US")}`, "Purchases"]} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="amt" name="Purchases ($)" fill={NAVY} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">Last 12 months — orders</div>
          <div className="h-[240px]" data-testid="perfume-vendors-orders-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={months}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="orders" name="Orders" fill={GREEN} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>
      <ParityTable selectable
        cardTitle title="Top vendors — last 12 months"
        rows={q.data?.top_by_purchases ?? []}
        rowKey={(r) => r.id}
        loading={q.isLoading}
        storageKey="perfume-vendors-home-top-v1"
        exportFilename="Vendors by purchases"
        exportExcel
        emptyText="No approved vendors on file."
        columns={[
          { key: "name", label: "Vendor", sortable: true },
          { key: "orders", label: "Orders", sortable: true, render: (r) => n(r.orders) },
          { key: "amount_cents", label: "Purchases", sortable: true, render: (r) => $(r.amount_cents) },
        ]}
      />
    </div>
  );
}
