/**
 * PERFUME — Mail lists home (owner 2026-11-28 21:37 CT: a home page for each module with KPIs, relevant data, graphics). Live counts from
 * GET /api/v1/perfume/mail/home; every tile opens the tab it counts.
 */
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeMailHome, type PerfumeMailHome as Home } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
const d = (v: string | null | undefined) => (v ? new Date(v).toLocaleString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—");

export function PerfumeMailHome() {
  const q = useQuery({ queryKey: ["perfume", "mail-home"], queryFn: getPerfumeMailHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Mail lists home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  const weeks = (q.data?.by_week ?? []).map((w) => ({ ...w, label: `${w.week.slice(5, 7)}/${w.week.slice(8, 10)}` }));
  return (
    <div className="space-y-4" data-testid="perfume-mail-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Mailboxes connected" number={`${n(k?.mailboxes)} · ${n(k?.can_send)} can send`} to="/perfume?tab=mail" />
        <KpiCard label="Lists imported · 30 days" number={n(k?.imported_30d)} to="/perfume?tab=lists" />
        <KpiCard label="Held for you" number={n(k?.held)} accent="#D9733A" to="/perfume?tab=mail" />
        <KpiCard label="No vendor yet" number={n(k?.unassigned)} accent="#D9733A" to="/perfume?tab=mail" />
        <KpiCard label="Lists sent · 30 days" number={`${n(k?.sends_30d)} · ${n(k?.emails_sent_30d)} emails`} to="/perfume?tab=sendlist" />
        <KpiCard label="Opted out" number={n(k?.opted_out)} to="/perfume?tab=campaign" />
      </div>
      <p className="text-xs text-[#5B6B7A]" data-testid="perfume-mail-home-last-run">Last mailbox check: {d(k?.last_run_at)} · {n(k?.active_rules)} active sender rules{k?.failed ? ` · ${n(k.failed)} files failed` : ""}</p>
      <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
        <div className="text-card-title mb-2">Files received per week</div>
        <div className="h-[220px]" data-testid="perfume-mail-home-weeks">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={weeks}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="imported" name="Imported" stackId="a" fill="#1B2333" />
              <Bar dataKey="waiting" name="Waiting on you" stackId="a" fill="#D9733A" />
              <Bar dataKey="duplicate" name="Duplicate" stackId="a" fill="#9AA8B6" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <ParityTable<Home["by_vendor"][number]> selectable
        cardTitle title="Vendors whose lists come by mail"
        rows={q.data?.by_vendor ?? []}
        rowKey={(r) => r.vendor}
        loading={q.isLoading}
        storageKey="perfume-mail-home-vendors-v1"
        exportFilename="Mail lists by vendor"
        exportExcel
        emptyText="No list has come by mail yet."
        columns={[
          { key: "vendor", label: "Vendor", sortable: true, render: (r) => r.vendor },
          { key: "imported", label: "Imported", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.imported) },
          { key: "waiting", label: "Waiting on you", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.waiting) },
          { key: "last_received", label: "Last received", sortable: true, render: (r) => d(r.last_received) },
        ]}
      />
    </div>
  );
}
