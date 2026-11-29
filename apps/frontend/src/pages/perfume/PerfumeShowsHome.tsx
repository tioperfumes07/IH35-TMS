/**
 * PERFUME — Trade Shows home (L.55, owner 2026-11-28 21:37 CT).
 */
import { useQuery } from "@tanstack/react-query";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeShowsHome } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
const usDate = (d: string | null | undefined) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : "—");

export function PerfumeShowsHome() {
  const q = useQuery({ queryKey: ["perfume", "shows-home"], queryFn: getPerfumeShowsHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Shows home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  return (
    <div className="space-y-4" data-testid="perfume-shows-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Total trade shows" number={n(k?.total)} to="/perfume?tab=shows" />
        <KpiCard label="Upcoming" number={n(k?.upcoming)} to="/perfume?tab=shows" />
        <KpiCard label="Past" number={n(k?.past)} to="/perfume?tab=shows" />
        <KpiCard label="Contacts met" number={n(k?.total_contacts)} to="/perfume?tab=shows" />
      </div>
      <ParityTable selectable
        cardTitle title="Trade shows"
        rows={q.data?.rows ?? []}
        rowKey={(r) => r.id}
        loading={q.isLoading}
        storageKey="perfume-shows-home-v1"
        exportFilename="Trade shows"
        exportExcel
        emptyText="No trade shows on file."
        columns={[
          { key: "name", label: "Show", sortable: true },
          { key: "city", label: "City", sortable: true, render: (r) => r.city ?? "—" },
          { key: "starts_on", label: "Starts", sortable: true, render: (r) => usDate(r.starts_on) },
          { key: "ends_on", label: "Ends", sortable: true, render: (r) => usDate(r.ends_on) },
          { key: "contacts", label: "Contacts", sortable: true, render: (r) => n(r.contacts) },
          { key: "with_email", label: "With email", sortable: true, render: (r) => n(r.with_email) },
        ]}
      />
    </div>
  );
}
