/**
 * PERFUME — Leads › Phone contacts to review (owner 2026-11-28 17:24 CT: "telephone contacts not assigned should also be assigned a tab
 * so i can review, delete whichever dont belong, the same as with vendors and customers and leads and emails, multiple selector and
 * option to delete"). The phone contacts the owner kept from both phones (OWNER-EDITED Excel) that are on no company yet:
 *   · Unassigned / Assigned / Deleted chips with counts; section filter; search name, company, email or phone digits.
 *   · Select one or several → Assign to a company (type to search every company) — each becomes a person there; or Delete (archived,
 *     restorable from Deleted with "Put back"). Confirmed in the page, never a browser dialog.
 */
import { AssignAsFields, type AssignAs } from "./PerfumeAssignCompany";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Combobox, SelectCombobox } from "../../components/Combobox";
import { Modal } from "../../components/Modal";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { assignPerfumePhoneContacts, deletePerfumePhoneContacts, getPerfumeContactPicker, getPerfumePhoneReview, listPerfumeContacts, restorePerfumePhoneContacts,
  type PerfumePhoneReviewRow } from "../../api/perfume";
import { ctl, DASH } from "./perfumeDocParts";
import { createPlacedCompany, PerfumeBulkPlace } from "./PerfumeBulkPlace";
import { SetupStep, type SetupStepProps } from "./PerfumeCreateCompany";

type Status = "unassigned" | "assigned" | "deleted";

export function PerfumePhoneContactsReview({ onChanged }: { onChanged?: () => void }) {
  const { pushToast } = useToast();
  const [status, setStatus] = useState<Status>("unassigned");
  const [section, setSection] = useState("");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [askDelete, setAskDelete] = useState(false);
  const [askAssign, setAskAssign] = useState(false);
  const [setupProps, setSetupProps] = useState<SetupStepProps | null>(null);
  const list = useQuery({ queryKey: ["perfume", "phone-review", status, section, q], queryFn: () => getPerfumePhoneReview({ status, section: section || undefined, q: q || undefined, limit: 500 }) });
  // Owner 2026-11-28 19:19 CT: "I AM SEARCHING FOR SHABBIR … IF THE CONTACT EXISTS AND IS ASSIGNED" — a search also says where that
  // name already is: people on a company, and phone contacts already assigned (never an empty answer when he is on file).
  const onFile = useQuery({ queryKey: ["perfume", "phone-review-onfile", q], queryFn: () => getPerfumeContactPicker({ q, source: "all", limit: 12 }), enabled: q.length >= 2 });
  const already = [
    ...(onFile.data?.people ?? []).map((p) => ({ key: `p-${p.id}`, who: p.name ?? p.email ?? p.phones[0] ?? "", where: p.company, company_id: p.company_id })),
    ...(onFile.data?.phone ?? []).filter((x) => x.assigned_company_id).map((x) => ({ key: `c-${x.id}`, who: x.name ?? x.phones[0] ?? "", where: x.assigned_company ?? "", company_id: x.assigned_company_id! })),
  ];
  const c = list.data?.counts;
  const refresh = async () => { setChecked([]); await list.refetch(); onChanged?.(); };
  const act = async (fn: () => Promise<string>) => {
    setBusy(true);
    try { pushToast(await fn(), "success"); await refresh(); } catch (e) { pushToast(userFacingApiError(e, "Not done"), "error"); } finally { setBusy(false); }
  };
  if (list.isError) return <ListErrorState title="Couldn't load the phone contacts" status={0} message={(list.error as Error)?.message} onRetry={() => void list.refetch()} />;
  const chip = (k: Status, label: string, n?: number) => (
    <button key={k} type="button" aria-pressed={status === k} onClick={() => { setStatus(k); setChecked([]); setSection(""); }} data-testid={`perfume-phone-review-${k}`}
      className={`h-[34px] rounded-sm border px-3 text-xs ${status === k ? "border-[#14314F] bg-[#14314F] font-semibold text-white" : "border-[#C6D1DC] bg-[var(--surface-unselected)] text-[#1F2A44] hover:bg-[var(--surface-hover)]"}`}>
      {label} {n == null ? "" : n.toLocaleString("en-US")}
    </button>
  );
  return (
    <div className="space-y-2" data-testid="perfume-phone-review">
      <div className="text-xs text-[#475569]">The contacts from your two phones that are on no company yet. Assign each to its company (it becomes a person there) or delete the ones that do not belong — a deleted one can be put back.</div>
      <div className="flex flex-wrap items-center gap-2">
        {chip("unassigned", "To assign", c?.unassigned)}
        {chip("assigned", "Assigned", c?.assigned)}
        {chip("deleted", "Deleted", c?.deleted)}
        <SelectCombobox className={`${ctl} min-w-[220px]`} value={section} onChange={(e) => setSection(e.target.value)} aria-label="Phone book section" data-testid="perfume-phone-review-section">
          <option value="">Every section</option>
          {(list.data?.sections ?? []).filter((s) => s.section).map((s) => <option key={s.section!} value={s.section!}>{`${s.section} (${s.n.toLocaleString("en-US")})`}</option>)}
        </SelectCombobox>
        <input type="search" className={`${ctl} min-w-[240px] flex-1`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Search name, company, email or phone"
          aria-label="Search phone contacts" data-testid="perfume-phone-review-search" />
      </div>
      {q.length >= 2 && already.length ? (
        <div className="rounded-sm border border-[#C6D1DC] bg-[#F6F8FA] p-2 text-left text-xs text-[#1F2A44]" data-testid="perfume-phone-review-onfile">
          <span className="font-semibold">Already on file: </span>
          {already.map((a, i) => (
            <span key={a.key}>{i ? " · " : ""}{a.who} → <a className="underline" href={`/perfume?tab=contacts&open=${a.company_id}`}>{a.where}</a></span>
          ))}
        </div>
      ) : null}
      {status === "unassigned" ? (
        <PerfumeBulkPlace count={checked.length} busy={busy} testId="perfume-phone-place"
          suggestedName={(list.data?.rows ?? []).find((r) => r.id === checked[0])?.company_text ?? (list.data?.rows ?? []).find((r) => r.id === checked[0])?.name}
          onAssign={(companyId, companyName) => void act(async () => `${(await assignPerfumePhoneContacts([...checked], companyId)).assigned.toLocaleString("en-US")} assigned to ${companyName}`)}
          onCreate={(name, role) => void act(async () => {
            const co = await createPlacedCompany(name, role, "Leads · Phone contacts to assign");
            const r = await assignPerfumePhoneContacts([...checked], co.id);
            if (!co.existed && (role === "vendor" || role === "customer")) setSetupProps({ id: co.id, name, role, email: null, phone: null });
            return `${co.existed ? `${name} is already on file — ` : `Created ${name} — `}${r.assigned.toLocaleString("en-US")} phone contact${r.assigned === 1 ? "" : "s"} assigned`;
          })} />
      ) : null}
      <div className="flex flex-wrap items-center gap-2" data-testid="perfume-phone-review-bulk">
        {status === "unassigned" ? (
          <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" disabled={!checked.length || busy} onClick={() => setAskAssign(true)} data-testid="perfume-phone-review-assign">
            {`Assign ${checked.length ? checked.length.toLocaleString("en-US") + " " : ""}to a company`}
          </Button>
        ) : null}
        {status !== "deleted" ? (
          <Button type="button" variant="danger" className="h-[34px] px-3 text-xs" disabled={!checked.length || busy} onClick={() => setAskDelete(true)} data-testid="perfume-phone-review-delete">
            {`Delete ${checked.length ? checked.length.toLocaleString("en-US") + " " : ""}selected`}
          </Button>
        ) : (
          <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" disabled={!checked.length || busy}
            onClick={() => void act(async () => `${(await restorePerfumePhoneContacts([...checked])).restored.toLocaleString("en-US")} put back`)} data-testid="perfume-phone-review-restore">
            {`Put back ${checked.length ? checked.length.toLocaleString("en-US") + " " : ""}selected`}
          </Button>
        )}
      </div>
      <ParityTable<PerfumePhoneReviewRow> selectable selectedKeys={checked} onSelectionChange={setChecked}
        rows={list.data?.rows ?? []} rowKey={(r) => r.id} loading={list.isLoading} storageKey={`perfume-phone-review-${status}-v1`}
        exportFilename="TIO phone contacts" exportExcel
        emptyText={status === "unassigned" ? "Every phone contact is assigned or deleted." : status === "assigned" ? "None assigned yet." : "Nothing deleted."}
        columns={[
          { key: "label", label: "Country-Company-Contact-Role", sortable: true, className: "text-left", cellClass: "text-left",
            render: (r) => <span className="font-semibold text-[#14314F]">{r.label || r.name || DASH}</span>, exportValue: (r) => r.label ?? r.name ?? "" },
          ...(status === "unassigned" ? [{ key: "suggested_company", label: "Suggested company", sortable: true as const, className: "text-left", cellClass: "text-left",
            render: (r: PerfumePhoneReviewRow) => (r.suggested_company_id ? (
              <span className="inline-flex items-center gap-2">
                <a className="underline" href={`/perfume?tab=contacts&open=${r.suggested_company_id}`}>{r.suggested_company}</a>
                <Button type="button" variant="secondary" className="h-[24px] px-2 text-xs" disabled={busy} data-testid={`perfume-phone-suggest-assign-${r.id}`}
                  onClick={() => void act(async () => `${(await assignPerfumePhoneContacts([r.id], r.suggested_company_id!)).assigned.toLocaleString("en-US")} assigned to ${r.suggested_company}`)}>Assign</Button>
              </span>) : DASH),
            exportValue: (r: PerfumePhoneReviewRow) => r.suggested_company ?? "" }] : []),
          { key: "name", label: "Name", sortable: true, className: "text-left", cellClass: "text-left", render: (r) => <span className="font-semibold text-[#14314F]">{r.name ?? DASH}</span>, exportValue: (r) => r.name ?? "" },
          { key: "company_text", label: "Company (as saved in the phone)", sortable: true, className: "text-left", cellClass: "text-left", render: (r) => r.company_text ?? DASH, exportValue: (r) => r.company_text ?? "" },
          { key: "phones", label: "Phones", sortable: true, className: "text-left", cellClass: "text-left", render: (r) => r.phones.join(" · ") || DASH, exportValue: (r) => r.phones.join(", ") },
          { key: "emails", label: "Emails", sortable: true, className: "text-left", cellClass: "text-left", render: (r) => r.emails.join(" · ") || DASH, exportValue: (r) => r.emails.join(", ") },
          { key: "country", label: "Country", sortable: true, render: (r) => r.country ?? DASH },
          { key: "section", label: "Section", sortable: true, className: "text-left", cellClass: "text-left", render: (r) => r.section ?? DASH },
          ...(status === "assigned" ? [{ key: "assigned_company", label: "Assigned to", sortable: true as const, className: "text-left", cellClass: "text-left",
            render: (r: PerfumePhoneReviewRow) => (r.assigned_company_id ? <a className="underline" href={`/perfume?tab=contacts&open=${r.assigned_company_id}`}>{r.assigned_company}</a> : DASH),
            exportValue: (r: PerfumePhoneReviewRow) => r.assigned_company ?? "" }] : []),
          ...(status === "deleted" ? [{ key: "archived_at", label: "Deleted date", sortable: true as const, cellClass: "text-right tabular-nums",
            render: (r: PerfumePhoneReviewRow) => (r.archived_at ? new Date(r.archived_at).toLocaleDateString("en-US") : DASH) }] : []),
        ]}
      />
      <div className="text-xs text-[#64748B]">{list.data ? `Showing ${list.data.rows.length.toLocaleString("en-US")} of ${list.data.total.toLocaleString("en-US")}` : ""}</div>
      {askDelete ? (
        <Modal open onClose={() => setAskDelete(false)} title={`Delete ${checked.length.toLocaleString("en-US")} phone contact${checked.length === 1 ? "" : "s"}?`} size="sm" data-testid="perfume-phone-review-delete-modal">
          <div className="space-y-3 text-xs">
            <p>They leave the review list and are never offered when adding a person. They stay under Deleted — "Put back" returns them.</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setAskDelete(false)}>Cancel</Button>
              <Button type="button" variant="danger" className="h-[34px] px-3 text-xs" disabled={busy} data-testid="perfume-phone-review-delete-confirm"
                onClick={() => { setAskDelete(false); void act(async () => `${(await deletePerfumePhoneContacts([...checked])).deleted.toLocaleString("en-US")} deleted`); }}>
                {`Delete ${checked.length.toLocaleString("en-US")}`}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
      {askAssign ? <AssignModal count={checked.length} busy={busy} onClose={() => setAskAssign(false)}
        onAssign={(companyId, companyName, as) => { setAskAssign(false); void act(async () => {
          const r = await assignPerfumePhoneContacts([...checked], companyId, as);
          const kept = r.email_kept.length ? ` · ${r.email_kept.length} email(s) already belong to another company and were left off (${r.email_kept.slice(0, 2).map((k) => `${k.email} at ${k.at}`).join(", ")})` : "";
          return `${r.assigned.toLocaleString("en-US")} assigned to ${companyName}${kept}`;
        }); }} /> : null}
      {setupProps ? <SetupStep s={setupProps} onDone={() => setSetupProps(null)} /> : null}
    </div>
  );
}

function AssignModal({ count, busy, onClose, onAssign }: { count: number; busy: boolean; onClose: () => void; onAssign: (companyId: string, name: string, as: AssignAs) => void }) {
  const [as, setAs] = useState<AssignAs>({ title_id: null, division: null });
  const [text, setText] = useState("");
  const [deb, setDeb] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => setDeb(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const found = useQuery({ queryKey: ["perfume", "phone-assign-company", deb], queryFn: () => listPerfumeContacts({ q: deb, stage: "all", limit: 25 }), enabled: deb.length >= 2 });
  const options = useMemo(() => (found.data?.rows ?? []).filter((c) => !c.name.includes("@"))
    .map((c) => ({ value: c.id, label: c.name, sublabel: [c.role, c.city, c.state, c.country].filter(Boolean).join(" · ") })), [found.data]);
  const picked = options.find((o) => o.value === pick) ?? null;
  return (
    <Modal open onClose={onClose} title={`Assign ${count.toLocaleString("en-US")} to a company`} size="sm" variant="drawer" data-testid="perfume-phone-review-assign-modal">
      <div className="space-y-3 text-xs">
        <p>Each one becomes a person on the company you pick (name, phones, emails). An email that already belongs to someone at another company is left off and you are told.</p>
        <Combobox ariaLabel="Company" dataTestId="perfume-phone-review-company" value={pick} onChange={setPick} onSearch={setText} options={options}
          loading={found.isFetching} placeholder="Type a company on file…" allowClear clearCommittedOnEdit />
        <div className="space-y-1"><div className="font-semibold text-[#334155]">At that company they are</div><AssignAsFields value={as} onChange={setAs} testId="perfume-phone-review-as" /></div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={onClose}>Cancel</Button>
          <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" disabled={!pick || busy} onClick={() => pick && onAssign(pick, picked?.label ?? "the company", as)} data-testid="perfume-phone-review-assign-confirm">
            {picked ? `Assign to ${picked.label}` : "Assign"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
