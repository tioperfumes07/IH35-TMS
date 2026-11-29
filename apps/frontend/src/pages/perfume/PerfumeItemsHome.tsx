/**
 * PERFUME — Items home (owner 2026-11-28 21:37 CT "every single module must follow the transp app format,
 * a home page for each module with kpis, relevant data, graphics"). Every number is live from
 * GET /api/v1/perfume/items/home; each tile opens the Items tab it counts.
 */
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeItemsHome } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
const NAVY = "#1B2333";

export function PerfumeItemsHome() {
  const q = useQuery({ queryKey: ["perfume", "items-home"], queryFn: getPerfumeItemsHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Items home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  return (
    <div className="space-y-4" data-testid="perfume-items-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
        <KpiCard label="Total items" number={n(k?.total)} to="/perfume?tab=itemfile" />
        <KpiCard label="In stock" number={n(k?.in_stock)} to="/perfume?tab=stock" />
        <KpiCard label="No cost" number={n(k?.no_cost)} to="/perfume?tab=missingdata" />
        <KpiCard label="No brand" number={n(k?.no_brand)} to="/perfume?tab=nobrand" />
        <KpiCard label="Missing data" number={n(k?.missing_data)} to="/perfume?tab=missingdata" />
        <KpiCard label="No UPC" number={n(k?.no_upc)} to="/perfume?tab=missingdata" />
        <KpiCard label="Families" number={n(k?.families)} to="/perfume?tab=families" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">Items by brand (top 15)</div>
          <div className="h-[240px]" data-testid="perfume-items-brands-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={q.data?.by_brand ?? []} layout="vertical" margin={{ left: 60 }}>
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="brand" width={120} tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="items" name="Items" fill={NAVY} />
                <Bar dataKey="in_stock" name="In stock" fill="#16A34A" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <ParityTable selectable
          cardTitle title="Items by family"
          rows={q.data?.by_family ?? []}
          rowKey={(r) => r.family}
          loading={q.isLoading}
          storageKey="perfume-items-home-family-v1"
          exportFilename="Items by family"
          exportExcel
          emptyText="No families on file."
          columns={[
            { key: "family", label: "Family", sortable: true, render: (r) => r.family },
            { key: "items", label: "Items", sortable: true, cellClass: "text-right tabular-nums", render: (r) => n(r.items) },
          ]}
        />
      </div>
      <ParityTable selectable
        cardTitle title="Recently added items"
        rows={q.data?.recent_items ?? []}
        rowKey={(r) => r.id}
        loading={q.isLoading}
        storageKey="perfume-items-home-recent-v1"
        exportFilename="Recent items"
        exportExcel
        emptyText="No items on file."
        columns={[
          { key: "display_name", label: "Name", sortable: true, render: (r) => r.display_name },
          { key: "brand", label: "Brand", sortable: true, render: (r) => r.brand ?? "—" },
          { key: "upc", label: "UPC", sortable: true, render: (r) => r.upc ?? "—" },
          { key: "created_at", label: "Added", sortable: true, render: (r) => r.created_at.slice(0, 10) },
        ]}
      />
    </div>
  );
}
