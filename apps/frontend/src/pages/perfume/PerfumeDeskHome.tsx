/**
 * PERFUME — Price desk home (owner 2026-11-28 21:37 CT: a home page for each module with KPIs, relevant data, graphics). Live counts from
 * GET /api/v1/perfume/desk/home; every tile opens the desk tab it counts.
 */
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeDeskHome } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));

export function PerfumeDeskHome() {
  const q = useQuery({ queryKey: ["perfume", "desk-home"], queryFn: getPerfumeDeskHome });
  if (q.isError) return <ListErrorState title="Couldn't load the price desk home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  return (
    <div className="space-y-4" data-testid="perfume-desk-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Current price lists" number={n(k?.current_lists)} to="/perfume?tab=lists" />
        <KpiCard label="Vendors with a list" number={n(k?.vendors_with_list)} to="/perfume?tab=suppliers" />
        <KpiCard label="Lists older than 30 days" number={n(k?.lists_older_30d)} to="/perfume?tab=lists" />
        <KpiCard label="Lines to review" number={n(k?.rows_review)} to="/perfume?tab=review" />
        <KpiCard label="Lines not matched" number={n(k?.rows_unmatched)} to="/perfume?tab=review" />
        <KpiCard label="Lines matched" number={n(k?.rows_matched)} to="/perfume?tab=all" />
        <KpiCard label="Items" number={n(k?.items)} to="/perfume?tab=itemfile" />
        <KpiCard label="Items on a current list" number={n(k?.items_on_a_list)} to="/perfume?tab=all" />
        <KpiCard label="Items with a cost" number={n(k?.items_with_cost)} to="/perfume?tab=buy" />
      </div>
      <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
        <div className="text-card-title mb-2">How old the current lists are</div>
        <div className="h-[200px]" data-testid="perfume-desk-list-age">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={q.data?.list_age ?? []}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="lists" name="Lists" fill="#1B2333" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <ParityTable selectable
        cardTitle title="Current lists by vendor"
        rows={q.data?.by_vendor ?? []}
        rowKey={(r) => `${r.vendor}|${r.list_date}`}
        loading={q.isLoading}
        storageKey="perfume-desk-home-vendors-v1"
        exportFilename="Current price lists by vendor"
        exportExcel
        emptyText="No current price list."
        columns={[
          { key: "vendor", label: "Vendor", sortable: true, render: (r) => r.vendor },
          { key: "kind", label: "Kind", sortable: true, render: (r) => r.kind },
          { key: "list_date", label: "List date", sortable: true, render: (r) => `${r.list_date.slice(5, 7)}/${r.list_date.slice(8, 10)}/${r.list_date.slice(0, 4)}` },
          { key: "matched", label: "Matched", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.matched) },
          { key: "review", label: "Review", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.review) },
          { key: "unmatched", label: "Not matched", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.unmatched) },
        ]}
      />
    </div>
  );
}
