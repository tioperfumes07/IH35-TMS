/**
 * PERFUME — Traders home (L.55, owner 2026-11-28 21:37 CT).
 */
import { useQuery } from "@tanstack/react-query";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeTradersHome } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));

export function PerfumeTradersHome() {
  const q = useQuery({ queryKey: ["perfume", "traders-home"], queryFn: getPerfumeTradersHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Traders home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  return (
    <div className="space-y-4" data-testid="perfume-traders-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Traders (vendor + customer)" number={n(k?.total)} to="/perfume?tab=traders" />
        <KpiCard label="Approved" number={n(k?.approved)} to="/perfume?tab=traders" />
        <KpiCard label="With email" number={n(k?.with_email)} to="/perfume?tab=traders" />
        <KpiCard label="Sent lists" number={n(k?.sent_lists)} to="/perfume?tab=sendlist" />
      </div>
      <ParityTable selectable
        cardTitle title="All traders"
        rows={q.data?.rows ?? []}
        rowKey={(r) => r.id}
        loading={q.isLoading}
        storageKey="perfume-traders-home-v1"
        exportFilename="Traders"
        exportExcel
        emptyText="No traders (vendor + customer companies) on file."
        columns={[
          { key: "name", label: "Trader", sortable: true },
          { key: "city", label: "City", sortable: true, render: (r) => r.city ?? "—" },
          { key: "country", label: "Country", sortable: true, render: (r) => r.country ?? "—" },
          { key: "approved", label: "Approved", sortable: true, render: (r) => r.approved ? "Yes" : "Lead" },
          { key: "with_email", label: "Has email", sortable: true, render: (r) => r.with_email ? "Yes" : "No" },
          { key: "sent_lists", label: "Sent lists", sortable: true, render: (r) => r.sent_lists ? "Yes" : "No" },
        ]}
      />
    </div>
  );
}
