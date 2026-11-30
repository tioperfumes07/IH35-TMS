/**
 * Leads › Assigned (owner 2026-11-29 17:19 CT): "there should be a tab for all that have been assigned already there in leads, all the
 * contacts telephone emails etc with the company they were assigned to already, the confirmation etc. with multiple selector". Every phone
 * contact, email and person already placed on a company — what, who, phone, email, the company (opens it), its role, when, by whom, how.
 * Select phone contacts → Undo puts them back in "Phone contacts to assign" (the person the assignment created leaves the company).
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "../../components/Button";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { getPerfumeAssigned, undoPerfumePeoplePlacements, undoPerfumeEmailPlacements, unassignPerfumePhoneContacts, type PerfumeAssignedRow } from "../../api/perfume";
import { DASH } from "./perfumeDocParts";

type Kind = "all" | PerfumeAssignedRow["kind"];
const KIND_TEXT: Record<PerfumeAssignedRow["kind"], string> = { phone: "Phone contact", email: "Email", person: "Person moved" };
const ROLE_TEXT: Record<string, string> = { vendor: "Vendor", customer: "Customer", both: "Vendor + customer" };
const usDateTime = (d: string | null) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)} ${d.slice(11, 16)} CT` : DASH);

/** `kinds` (owner 2026-11-30 08:13 CT): a source's own Assigned tab — Telephone contacts › Assigned shows phone contacts only, Emails ›
 *  Assigned shows emails and people moved. */
export function PerfumeAssignedList({ onChanged, kinds }: { onChanged?: () => void; kinds?: ReadonlyArray<PerfumeAssignedRow["kind"]> }) {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["perfume", "assigned"], queryFn: getPerfumeAssigned });
  const [kind, setKind] = useState<Kind>("all");
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  if (list.isError) return <ListErrorState title="Couldn't load the assigned contacts" status={0} message={(list.error as Error)?.message} onRetry={() => void list.refetch()} />;
  const all = (list.data?.rows ?? []).filter((r) => !kinds || kinds.includes(r.kind));
  const rows = kind === "all" ? all : all.filter((r) => r.kind === kind);
  const c = list.data?.counts;
  const phoneIds = all.filter((r) => checked.includes(r.key) && r.kind === "phone" && r.phone_contact_id).map((r) => r.phone_contact_id!);
  // 'm:' || event_id rows; extract the UUID part after the prefix for undo-people
  const personEventIds = all.filter((r) => checked.includes(r.key) && r.kind === "person").map((r) => r.key.slice(2));
  // 'e:' || event_id rows that have detail.people stored (new placements only)
  const emailEventIds = all.filter((r) => checked.includes(r.key) && r.kind === "email" && r.has_people).map((r) => r.key.slice(2));
  const undo = async () => {
    setBusy(true);
    try {
      const r = await unassignPerfumePhoneContacts(phoneIds);
      pushToast(`${r.unassigned.toLocaleString("en-US")} back in Phone contacts to assign`, "success");
      setChecked([]);
      await list.refetch();
      void qc.invalidateQueries({ queryKey: ["perfume", "phone-review"] });
      onChanged?.();
    } catch (e) { pushToast(userFacingApiError(e, "Not undone"), "error"); } finally { setBusy(false); }
  };
  const undoPeople = async () => {
    setBusy(true);
    try {
      const r = await undoPerfumePeoplePlacements(personEventIds);
      pushToast(`${r.undone.toLocaleString("en-US")} moved back${r.refused ? ` · ${r.refused} refused (already moved)` : ""}`, r.refused && !r.undone ? "error" : "success");
      setChecked([]);
      await list.refetch();
      onChanged?.();
    } catch (e) { pushToast(userFacingApiError(e, "Not undone"), "error"); } finally { setBusy(false); }
  };
  const undoEmail = async () => {
    setBusy(true);
    try {
      const r = await undoPerfumeEmailPlacements(emailEventIds);
      const msg = `${r.undone.toLocaleString("en-US")} email placement${r.undone === 1 ? "" : "s"} undone` +
        (r.refused_no_data ? ` · ${r.refused_no_data} older (no people stored — not reversible)` : "") +
        (r.refused - r.refused_no_data > 0 ? ` · ${r.refused - r.refused_no_data} refused (people moved again)` : "");
      pushToast(msg, r.refused && !r.undone ? "error" : "success");
      setChecked([]);
      await list.refetch();
      onChanged?.();
    } catch (e) { pushToast(userFacingApiError(e, "Not undone"), "error"); } finally { setBusy(false); }
  };
  const chip = (k: Kind, label: string, n?: number) => (
    <button key={k} type="button" aria-pressed={kind === k} onClick={() => { setKind(k); setChecked([]); }} data-testid={`perfume-assigned-${k}`}
      className={`h-[34px] rounded-sm border px-3 text-xs ${kind === k ? "border-[#14314F] bg-[#14314F] font-semibold text-white" : "border-[#C6D1DC] bg-[var(--surface-unselected)] text-[#1F2A44] hover:bg-[var(--surface-hover)]"}`}>
      {label} {n == null ? "" : n.toLocaleString("en-US")}
    </button>
  );
  return (
    <div className="space-y-2" data-testid="perfume-assigned">
      <div className="text-left text-xs text-[#475569]">Everything already placed on a company — phone contacts, emails and people. It no longer shows in the lists to assign. Select phone contacts and press Undo to send them back.</div>
      <div className="flex flex-wrap items-center gap-2">
        {!kinds || kinds.length > 1 ? chip("all", "All", all.length) : null}
        {!kinds || kinds.includes("phone") ? chip("phone", "Phone contacts", c?.phone) : null}
        {!kinds || kinds.includes("email") ? chip("email", "Emails", c?.email) : null}
        {!kinds || kinds.includes("person") ? chip("person", "People moved", c?.person) : null}
        {kinds && !kinds.includes("phone") ? null : <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={!phoneIds.length || busy} onClick={() => void undo()} data-testid="perfume-assigned-undo">
          {`Undo ${phoneIds.length ? phoneIds.length.toLocaleString("en-US") + " " : ""}phone contact${phoneIds.length === 1 ? "" : "s"}`}
        </Button>}
        {kinds && !kinds.includes("person") ? null : <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={!personEventIds.length || busy} onClick={() => void undoPeople()} data-testid="perfume-assigned-undo-people">
          {`Undo ${personEventIds.length ? personEventIds.length.toLocaleString("en-US") + " " : ""}person placement${personEventIds.length === 1 ? "" : "s"}`}
        </Button>}
        {kinds && !kinds.includes("email") ? null : <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={!emailEventIds.length || busy} onClick={() => void undoEmail()} data-testid="perfume-assigned-undo-email">
          {`Undo ${emailEventIds.length ? emailEventIds.length.toLocaleString("en-US") + " " : ""}email placement${emailEventIds.length === 1 ? "" : "s"}`}
        </Button>}
      </div>
      <ParityTable<PerfumeAssignedRow> selectable selectedKeys={checked} onSelectionChange={setChecked}
        rows={rows} rowKey={(r) => r.key} loading={list.isLoading} storageKey="perfume-assigned-v1" exportFilename="TIO assigned contacts" exportExcel
        emptyText="Nothing assigned yet."
        columns={[
          { key: "kind", label: "What", sortable: true, className: "text-left", cellClass: "text-left", render: (r) => KIND_TEXT[r.kind], exportValue: (r) => KIND_TEXT[r.kind] },
          { key: "who", label: "Name", sortable: true, className: "text-left", cellClass: "text-left font-semibold", render: (r) => r.who ?? DASH, exportValue: (r) => r.who ?? "" },
          { key: "phones", label: "Phones", sortable: true, className: "text-left", cellClass: "text-left", render: (r) => r.phones || DASH, exportValue: (r) => r.phones ?? "" },
          { key: "emails", label: "Emails", sortable: true, className: "text-left", cellClass: "text-left", render: (r) => r.emails || DASH, exportValue: (r) => r.emails ?? "" },
          { key: "company", label: "Company", sortable: true, className: "text-left", cellClass: "text-left", render: (r) => (r.company_id ? (
            <Link to={`/perfume?tab=contacts&open=${r.company_id}`} className="text-[#14314F] underline" onClick={(e) => e.stopPropagation()}>{r.company}</Link>) : DASH),
            exportValue: (r) => r.company ?? "" },
          { key: "company_role", label: "Role", sortable: true, render: (r) => (r.company_role ? ROLE_TEXT[r.company_role] ?? r.company_role : "Lead"), exportValue: (r) => r.company_role ?? "lead" },
          { key: "assigned_at", label: "Assigned on", sortable: true, cellClass: "text-right tabular-nums", render: (r) => usDateTime(r.assigned_at), exportValue: (r) => r.assigned_at ?? "" },
          { key: "assigned_by", label: "By", sortable: true, className: "text-left", cellClass: "text-left", render: (r) => r.assigned_by ?? DASH, exportValue: (r) => r.assigned_by ?? "" },
          { key: "how", label: "How", sortable: true, className: "text-left", cellClass: "text-left", render: (r) => r.how, exportValue: (r) => r.how },
        ]}
      />
    </div>
  );
}
