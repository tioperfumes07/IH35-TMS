/**
 * PERFUME — Campaigns home (L.55, owner 2026-11-28 21:37 CT).
 */
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeCampaignsHome } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
const NAVY = "#1B2333";
const GREEN = "#16A34A";

export function PerfumeCampaignsHome() {
  const q = useQuery({ queryKey: ["perfume", "campaigns-home"], queryFn: getPerfumeCampaignsHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Campaigns home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  const months = (q.data?.by_month ?? []).map((m) => ({ ...m, label: m.month.slice(5, 7) + "/" + m.month.slice(2, 4) }));
  return (
    <div className="space-y-4" data-testid="perfume-campaigns-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Total campaigns" number={n(k?.total)} to="/perfume?tab=campaign" />
        <KpiCard label="Sent" number={n(k?.sent)} to="/perfume?tab=campaign" />
        <KpiCard label="Draft" number={n(k?.draft)} to="/perfume?tab=campaign" />
        <KpiCard label="Opted out" number={n(k?.opted_out)} to="/perfume?tab=campaign" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">Last 12 months — campaigns sent</div>
          <div className="h-[240px]" data-testid="perfume-campaigns-sent-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={months}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="sent" name="Campaigns sent" fill={NAVY} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">Last 12 months — recipients</div>
          <div className="h-[240px]" data-testid="perfume-campaigns-recipients-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={months}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="recipients" name="Recipients" fill={GREEN} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>
      <ParityTable selectable
        cardTitle title="Recent campaigns sent"
        rows={q.data?.recent_batches ?? []}
        rowKey={(r) => r.id}
        loading={q.isLoading}
        storageKey="perfume-campaigns-home-recent-v1"
        exportFilename="Campaigns"
        exportExcel
        emptyText="No sent campaigns."
        columns={[
          { key: "name", label: "Campaign", sortable: true },
          { key: "status", label: "Status", sortable: true },
          { key: "recipients", label: "Recipients", sortable: true, render: (r) => n(r.recipients) },
          { key: "sent_at", label: "Sent", sortable: true, render: (r) => r.sent_at ? new Date(r.sent_at).toLocaleDateString("en-US") : "—" },
        ]}
      />
    </div>
  );
}
