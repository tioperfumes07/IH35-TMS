/**
 * Leads › one tab per source, each split Pending / Assigned (owner 2026-11-30 08:13 CT): "tabs for approve as vendors and then its sub
 * tabs, pending, and then already approved, also a tab for telephone contacts, sub tabs with pending to assign and assigned, and for
 * emails, pending, and assigned, and for leaked emails, pending, and assigned, and research, pending and assigned. once they are assigned
 * they move automatically to the confirmed or assigned tab, this way those that are already assigned do not show in the pending tabs".
 *
 * Pending lists are the existing work lists — each one's SERVER query already leaves out what is placed (approved_at IS NULL, phone
 * contact with no assigned person, email with no company). Assigned lists are the existing Assigned / approved lists filtered to the
 * source. Assign or approve refreshes both sides, so the row leaves Pending and shows under Assigned at once. Counts are live.
 */
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { getPerfumeAssigned, getPerfumeContactsView, getPerfumeNoCompanyName, getPerfumePhoneReview, listPerfumeContacts } from "../../api/perfume";
import { PerfumeContactsPanel } from "./PerfumeContactsPanel";
import { PerfumeAssignedList } from "./PerfumeAssignedList";
import { PerfumeContactsView } from "./PerfumeContactsView";
import { tr } from "./perfumeI18n";

export type LeadsSplitTab = "approval" | "assigntel" | "assignemail" | "leakedemails" | "research";

/** The two sub tabs of each split tab: [pending key, label], [assigned key, label]. Shared with perfumeModules.ts (header + hover menu). */
export const LEADS_SPLIT_SUBTABS: Record<LeadsSplitTab, readonly [readonly [string, string], readonly [string, string]]> = {
  approval: [["pending", "Pending"], ["approved", "Approved"]],
  assigntel: [["pending", "Pending to assign"], ["assigned", "Assigned"]],
  assignemail: [["pending", "Pending"], ["assigned", "Assigned"]],
  leakedemails: [["pending", "Pending"], ["assigned", "Assigned"]],
  research: [["pending", "Pending"], ["approved", "Approved"]],
};

function useSplitCounts(tab: LeadsSplitTab): [number | undefined, number | undefined] {
  const lead = useQuery({ queryKey: ["perfume", "contacts", "split-count", tab, "lead"], enabled: tab === "approval" || tab === "research",
    queryFn: () => listPerfumeContacts({ stage: "lead", origin: tab === "research" ? "research" : undefined, limit: 1 }) });
  const appr = useQuery({ queryKey: ["perfume", "contacts", "split-count", tab, "approved"], enabled: tab === "approval" || tab === "research",
    queryFn: () => listPerfumeContacts({ stage: "approved", origin: tab === "research" ? "research" : undefined, limit: 1 }) });
  const phone = useQuery({ queryKey: ["perfume", "phone-review", "counts"], enabled: tab === "assigntel", queryFn: () => getPerfumePhoneReview({ status: "unassigned", limit: 1 }) });
  const noName = useQuery({ queryKey: ["perfume", "no-company-name"], enabled: tab === "assignemail", queryFn: getPerfumeNoCompanyName });
  const assigned = useQuery({ queryKey: ["perfume", "assigned"], enabled: tab === "assignemail", queryFn: getPerfumeAssigned });
  const leaked = useQuery({ queryKey: ["perfume", "contacts-view", "leaked"], enabled: tab === "leakedemails", queryFn: () => getPerfumeContactsView("leaked") });
  if (tab === "approval" || tab === "research") return [lead.data?.total, appr.data?.total];
  if (tab === "assigntel") return [phone.data?.counts.unassigned, phone.data?.counts.assigned];
  if (tab === "assignemail") return [noName.data?.total, assigned.data ? assigned.data.counts.email + assigned.data.counts.person : undefined];
  const c = leaked.data?.counts;
  return [c?.pending, c ? c.lead + c.approved : undefined];
}

export function PerfumeLeadsSplit({ tab }: { tab: LeadsSplitTab }) {
  const [params, setParams] = useSearchParams();
  const [[pendingKey, pendingLabel], [doneKey, doneLabel]] = LEADS_SPLIT_SUBTABS[tab];
  // The pending lists keep their own source chips in ?sub= (Approve › Pending › Tel contacts…): anything but the assigned key is Pending.
  const done = params.get("sub") === doneKey;
  const [nPending, nDone] = useSplitCounts(tab);
  const go = (k: string) => setParams((prev) => { const n = new URLSearchParams(prev); n.set("sub", k); n.delete("open"); return n; });
  const btn = (k: string, label: string, n: number | undefined, active: boolean) => (
    <button key={k} type="button" role="tab" aria-selected={active} onClick={() => go(k)} data-testid={`perfume-split-${tab}-${k}`}
      className={`h-[34px] border-b-2 px-4 text-xs ${active ? "border-[#14314F] font-semibold text-[#14314F]" : "border-transparent bg-[var(--surface-unselected)] text-[#475569] hover:bg-[var(--surface-hover)]"}`}>
      {tr(`perfume.leads.split.${tab}.${k}`, label)} <span data-testid={`perfume-split-${tab}-${k}-count`}>{n == null ? "" : n.toLocaleString("en-US")}</span>
    </button>
  );
  return (
    <div className="space-y-3" data-testid={`perfume-split-${tab}`}>
      <div className="flex flex-wrap items-center gap-0 border-b border-[#D8E0E8]" role="tablist" aria-label={tr("perfume.leads.split.aria", "Pending or assigned")}>
        {btn(pendingKey, pendingLabel, nPending, !done)}{btn(doneKey, doneLabel, nDone, done)}
      </div>
      {tab === "approval" ? (done
        ? <PerfumeContactsPanel key="approval-approved" sections={["all"]} defaultSection="all" approvedView />
        : <PerfumeContactsPanel key="approval" sections={["all", "phone", "email", "leaked", "research"]} defaultSection="all" />)
        : tab === "research" ? (done
          ? <PerfumeContactsPanel key="research-approved" sections={["research"]} defaultSection="research" approvedView />
          : <PerfumeContactsPanel key="research" sections={["research"]} defaultSection="research" />)
          : tab === "assigntel" ? (done ? <PerfumeAssignedList kinds={["phone"]} /> : <PerfumeContactsPanel key="assigntel" sections={["phones"]} defaultSection="phones" />)
            : tab === "assignemail" ? (done ? <PerfumeAssignedList kinds={["email", "person"]} /> : <PerfumeContactsPanel key="assignemail" sections={["noname"]} defaultSection="noname" />)
              : <PerfumeContactsView key={done ? "placed" : "pending"} mode="leaked" lock={done ? "placed" : "pending"} onOpenCompany={(id) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", "contacts"); n.delete("sub"); n.set("open", id); return n; })} onChanged={() => undefined} />}
    </div>
  );
}
