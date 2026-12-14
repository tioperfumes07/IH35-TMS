/**
 * PERFUME — Leads home (owner 2026-11-28 21:09 CT "i need the leads tabs built the main view"; 21:37 CT "every single module must follow the
 * transp app format, a home page for each module with kpis, relevant data, graphics, etc. then the tabs on tup, sub tabs are drop down hover").
 * Every number is a live count from GET /api/v1/perfume/leads/home; each tile opens the Leads tab it counts.
 */
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { KpiDrillBar, useKpiDrill } from "./perfumeKpiDrill";
import { ResearchStrip } from "./PerfumeResearchQueue";
import { getPerfumeLeadsHome, getPerfumeMyTasks, type PerfumeMyTask } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));
const NAVY = "#1B2333";
const GREEN = "#16A34A";
/** CC3 L.58.5: my open follow-ups across every company (todayCT = Laredo date). */
function MyTasksCard() {
  const tasks = useQuery({ queryKey: ["perfume-my-tasks"], queryFn: getPerfumeMyTasks });
  const all = tasks.data ?? [];
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const overdue = all.filter((t) => t.due_on && t.due_on < today).length;
  const dueToday = all.filter((t) => t.due_on === today).length;
  type K = "open" | "today" | "overdue";
  const drill = useKpiDrill<K>("perfume-my-tasks-list");
  const LABEL: Record<K, string> = { open: "Open", today: "Due today", overdue: "Overdue" };
  const shown = drill.on === "today" ? all.filter((t) => t.due_on === today)
    : drill.on === "overdue" ? all.filter((t) => t.due_on && t.due_on < today) : all;
  return (
    <section className="space-y-2" data-testid="perfume-my-tasks" aria-label="My tasks">
      <div className="text-card-title">My tasks</div>
      <div className="grid grid-cols-3 gap-[10px]">
        <KpiCard label="Open" number={n(all.length)} accent={drill.accent("open")} onClick={() => drill.open("open")} />
        <KpiCard label="Due today" number={n(dueToday)} accent={drill.accent("today")} onClick={() => drill.open("today")} />
        <KpiCard label="Overdue" number={n(overdue)} accent={drill.accent("overdue")} onClick={() => drill.open("overdue")} />
      </div>
      <div id="perfume-my-tasks-list"><KpiDrillBar label={drill.on ? LABEL[drill.on] : null} count={drill.on ? shown.length : undefined} onClear={drill.clear} /></div>
      {tasks.isError ? <ListErrorState title="Couldn't load my tasks" status={0} message={(tasks.error as Error)?.message} onRetry={() => void tasks.refetch()} /> : (
        <ParityTable<PerfumeMyTask> selectable
          rows={shown} rowKey={(t) => t.id} loading={tasks.isLoading} storageKey="perfume-my-tasks-v1" exportFilename="My tasks" exportExcel
          emptyText="No open tasks assigned to you."
          columns={[
            { className: "text-left", cellClass: "text-left font-semibold", key: "title", label: "Task", sortable: true, render: (t) => t.title, exportValue: (t) => t.title },
            { className: "text-left", cellClass: "text-left", key: "company_name", label: "Company", sortable: true, render: (t) => t.company_name, exportValue: (t) => t.company_name },
            { key: "due_on", label: "Due", sortable: true, cellClass: "text-right tabular-nums", render: (t) => (t.due_on ? `${t.due_on.slice(5, 7)}/${t.due_on.slice(8, 10)}/${t.due_on.slice(0, 4)}${t.due_on < today ? " · overdue" : ""}` : "—"), exportValue: (t) => t.due_on ?? "" },
          ]}
        />
      )}
    </section>
  );
}

export function PerfumeLeadsHome() {
  const q = useQuery({ queryKey: ["perfume", "leads-home"], queryFn: getPerfumeLeadsHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Leads home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  const weeks = (q.data?.weeks ?? []).map((w) => ({ ...w, label: `${w.week.slice(5, 7)}/${w.week.slice(8, 10)}` }));
  return (
    <div className="space-y-4" data-testid="perfume-leads-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
        <KpiCard label="Leads (not approved)" number={n(k?.leads)} to="/perfume?tab=contacts&sub=all" />
        <KpiCard label="Waiting approval" number={n(k?.approval_waiting)} to="/perfume?tab=approval&sub=pending" />
        <KpiCard label="Tel contacts to assign" number={n(k?.phone_unassigned)} to="/perfume?tab=assigntel&sub=pending" />
        <KpiCard label="Emails to assign" number={n(k?.emails_to_assign)} to="/perfume?tab=assignemail&sub=pending" />
        <KpiCard label="Leaked leads" number={n(k?.leads_leaked)} to="/perfume?tab=leakedemails&sub=pending" />
        <KpiCard label="Customers approved" number={n(k?.approved_customers)} to="/perfume?tab=customers" />
        <KpiCard label="Vendors approved" number={n(k?.approved_vendors)} to="/perfume?tab=vendors" />
        <KpiCard label="No email on file" number={n(k?.needs_email)} to="/perfume?tab=contacts&sub=allcontacts" />
      </div>
      <ResearchStrip />
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">Last 12 weeks — companies added vs approved</div>
          <div className="h-[240px]" data-testid="perfume-leads-weeks">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weeks}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="added" name="Added" fill={NAVY} />
                <Bar dataKey="approved" name="Approved" fill={GREEN} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
          <div className="text-card-title mb-2">Where the leads came from</div>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            <KpiCard label="Tel contacts" number={n(k?.leads_phone)} to="/perfume?tab=contacts&sub=phone" />
            <KpiCard label="TIO emails" number={n(k?.leads_email)} to="/perfume?tab=contacts&sub=email" />
            <KpiCard label="Leaked" number={n(k?.leads_leaked)} to="/perfume?tab=contacts&sub=leaked" />
            <KpiCard label="Research" number={n(k?.leads_research)} to="/perfume?tab=contacts&sub=research" />
          </div>
          <div className="mt-3 h-[150px]" data-testid="perfume-leads-sources">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={q.data?.by_source ?? []} layout="vertical" margin={{ left: 40 }}>
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="source" width={110} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="n" name="Leads" fill={NAVY} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>
      <ParityTable selectable
        cardTitle title="By country"
        rows={q.data?.by_country ?? []}
        rowKey={(r) => r.country}
        loading={q.isLoading}
        storageKey="perfume-leads-home-country-v1"
        exportFilename="Leads by country"
        exportExcel
        emptyText="No companies on file."
        columns={[
          { key: "country", label: "Country", sortable: true, filterable: "picklist", exportValue: (r) => r.country, render: (r) => r.country },
          { key: "leads", label: "Leads", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.leads) },
          { key: "approved", label: "Approved", sortable: true, kind: "number", cellClass: "text-right tabular-nums", render: (r) => n(r.approved) },
        ]}
      />
      <MyTasksCard />
      <div className="text-xs text-[#64748B]">{`${n(k?.phone_total)} phone contacts on file · ${n(k?.phone_unassigned_with_email)} not assigned carry an email · ${n(k?.people)} people on file`}</div>
    </div>
  );
}
