/**
 * PERFUME — Catalogs home (owner 2026-11-28 21:37 CT: a home page for each module). Read-only counts from GET /api/v1/perfume/catalogs/home —
 * the owner cleans the catalogs himself (19:58 CT); this page changes nothing.
 */
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeCatalogsHome, type PerfumeCatalogsHome as Home } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
const label = (k: string) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export function PerfumeCatalogsHome() {
  const q = useQuery({ queryKey: ["perfume", "catalogs-home"], queryFn: getPerfumeCatalogsHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Catalogs home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  const kinds = (q.data?.by_kind ?? []).map((r) => ({ ...r, name: label(r.kind) }));
  return (
    <div className="space-y-4" data-testid="perfume-catalogs-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Catalog lists" number={n(k?.kinds)} to="/perfume?tab=catalogs" />
        <KpiCard label="Values in use" number={n(k?.values)} to="/perfume?tab=catalogs" />
        <KpiCard label="Added · 7 days" number={n(k?.added_7d)} to="/perfume?tab=catalogs" />
        <KpiCard label="Archived" number={n(k?.archived)} to="/perfume?tab=catalogs" />
      </div>
      <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
        <div className="text-card-title mb-2">Values per list</div>
        <div className="h-[240px]" data-testid="perfume-catalogs-home-chart">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={kinds.slice(0, 20)}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-25} textAnchor="end" height={60} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="values" name="Values" fill="#1B2333" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <ParityTable<Home["by_kind"][number] & { name: string }> selectable
        cardTitle title="Every catalog list"
        rows={kinds}
        rowKey={(r) => r.kind}
        loading={q.isLoading}
        storageKey="perfume-catalogs-home-v1"
        exportFilename="Catalog lists"
        exportExcel
        emptyText="No catalog values yet."
        columns={[
          { key: "name", label: "List", sortable: true, render: (r) => r.name },
          { key: "values", label: "Values", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.values) },
          { key: "archived", label: "Archived", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.archived) },
          { key: "last_added", label: "Last added", sortable: true, render: (r) => (r.last_added ? new Date(r.last_added).toLocaleDateString("en-US") : "—") },
        ]}
      />
    </div>
  );
}
