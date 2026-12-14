/**
 * Owner 2026-11-28 20:04 CT: "where is the tab for exposed emails, leaked? … i need a tab and view for leaked emails … who they are
 * assigned to, companies, and those pending to be assigned … emails and telephones … select one or multiple … assign a company".
 * Owner 20:05 CT: "one tab for all contacts, including emails and cel and research etc, so i can organize in alphabetical order … and
 * assign from there as well".
 *
 * One row per contact: every person (email) and every phone card not on a company yet. Status = where it sits now (Pending = no company
 * name yet / On a lead / On a customer or vendor / Deleted). Source = where it came from (Phone · TIO email · Leaked · Research · Excel).
 * Select one or several → Assign to a company on file (the person moves, an email-only record joins whole, a phone card becomes a person).
 */
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { assignPerfumeContactsToCompany, getPerfumeContactsView, getPerfumePhoneReview, undoPerfumePeoplePlacements, type PerfumeContactViewRow, type PerfumeContactViewStatus, type PerfumePhoneReviewRow } from "../../api/perfume";
import { AssignCompanyPicker, type AssignAs } from "./PerfumeAssignCompany";
import { ctl } from "./perfumeDocParts";
import { SelectCombobox } from "../../components/Combobox";

const DASH = "—";
const STATUS_LABEL: Record<PerfumeContactViewStatus, string> = { pending: "Pending — no company", lead: "On a lead company", approved: "On a customer / vendor", removed: "Deleted" };
const usDate = (d: string | null) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : DASH);
const keyOf = (r: PerfumeContactViewRow) => `${r.kind}:${r.id}`;
/** ROUND 167.1 D4 (owner 12-14: "where are my cel phone contacts that are not assigned?"): Phone contacts · Emails · All. */
export type ContactKindFilter = "all" | "phone" | "email";
const KIND_LABEL: Record<ContactKindFilter, string> = { all: "All", phone: "Phone contacts", email: "Emails" };
const PHONE_PAGE = 500;
/** Every unassigned phone card (the route pages at 500): read page after page until the total is reached. */
export async function loadUnassignedPhoneCards(): Promise<{ total: number; rows: PerfumePhoneReviewRow[] }> {
  const rows: PerfumePhoneReviewRow[] = []; let total = 0;
  for (let offset = 0; offset < 20000; offset += PHONE_PAGE) {
    const r = await getPerfumePhoneReview({ status: "unassigned", limit: PHONE_PAGE, offset });
    total = r.total; rows.push(...r.rows);
    if (r.rows.length < PHONE_PAGE || rows.length >= total) break;
  }
  return { total, rows };
}

const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|prodigy|protonmail)\./i;
const emailDomain = (e: string | null) => { const x = (e ?? "").trim().toLowerCase(); return x.includes("@") ? x.split("@")[1]! : null; };

/** `lock` (owner 2026-11-30 08:13 CT, Leaked emails › Pending / Assigned): "pending" = on no company yet; "placed" = already on a
 *  company (lead or customer / vendor). The status chips give way to the Pending / Assigned tabs. */
export function PerfumeContactsView({ mode, onOpenCompany, onChanged, lock }: { mode: "all" | "leaked"; onOpenCompany: (id: string) => void; onChanged: () => void; lock?: "pending" | "placed" }) {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const list = useQuery({ queryKey: ["perfume", "contacts-view", mode], queryFn: () => getPerfumeContactsView(mode === "leaked" ? "leaked" : undefined) });
  const [status, setStatus] = useState<"all" | PerfumeContactViewStatus>("all");
  const [source, setSource] = useState<string>("");
  const [kindF, setKindF] = useState<ContactKindFilter>("all");
  const phoneCards = useQuery({ queryKey: ["perfume", "phone-cards-unassigned"], queryFn: loadUnassignedPhoneCards, enabled: mode === "all" && !lock });
  const phoneView = mode === "all" && !lock && kindF === "phone" && status === "pending";
  const [q, setQ] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const ql = q.trim().toLowerCase();
  const phoneRows = useMemo(() => (phoneCards.data?.rows ?? []).filter((r) => !ql || [r.name, r.company_text, r.country, r.section, r.books, ...(r.emails ?? []), ...(r.phones ?? [])]
    .some((x) => (x ?? "").toLowerCase().includes(ql))), [phoneCards.data, ql]);
  const rows = useMemo(() => (list.data?.rows ?? []).filter((r) =>
    (lock === "pending" ? r.status === "pending" : lock === "placed" ? (r.status === "lead" || r.status === "approved")
      : status === "all" ? r.status !== "removed" : r.status === status)
    && (!source || r.sources.includes(source))
    && (kindF === "all" || (kindF === "phone" ? r.kind === "phone_card" : r.kind === "person"))
    && (!ql || [r.name, r.email, r.company, ...(r.phones ?? [])].some((x) => (x ?? "").toLowerCase().includes(ql)))), [list.data, status, source, ql, lock, kindF]);

  // Map company_id → first phone_card's phones for "recommended" label.
  const companyPhones = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of list.data?.rows ?? []) {
      if (r.kind === "phone_card" && r.phones.length > 0 && r.company_id && !m.has(r.company_id)) {
        m.set(r.company_id, r.phones);
      }
    }
    return m;
  }, [list.data]);
  if (list.error) return <ListErrorState title="Couldn't load the contacts" status={0} message={(list.error as Error)?.message} onRetry={() => void list.refetch()} />;
  const counts = list.data?.counts;
  const undoEventIds = rows.filter((r) => checked.includes(keyOf(r)) && r.undo_event_id).map((r) => r.undo_event_id!);
  const undoPeople = async () => {
    setBusy(true);
    try {
      const r = await undoPerfumePeoplePlacements(undoEventIds);
      pushToast(`${r.undone.toLocaleString("en-US")} moved back${r.refused ? ` · ${r.refused} refused` : ""}`, r.refused && !r.undone ? "error" : "success");
      setChecked([]);
      void qc.invalidateQueries({ queryKey: ["perfume", "contacts-view"] }); onChanged();
    } catch (e) { pushToast(userFacingApiError(e, "Not undone"), "error"); }
    finally { setBusy(false); }
  };
  const assign = async (companyId: string, companyName: string, as: AssignAs) => {
    // The ticked keys say what each one is ("person:<id>" / "phone_card:<id>"), in the contacts list and in the phone-card list alike.
    const idsOf = (kind: string) => checked.filter((k) => k.startsWith(`${kind}:`)).map((k) => k.slice(kind.length + 1));
    setBusy(true);
    try {
      const res = await assignPerfumeContactsToCompany({ company_id: companyId, title_id: as.title_id, division: as.division,
        ids: idsOf("person"), phone_card_ids: idsOf("phone_card") });
      const n = res.moved + res.merged_records + (res.phone_cards?.assigned ?? 0);
      pushToast(`${n.toLocaleString("en-US")} assigned to ${companyName}${res.already_there ? ` · ${res.already_there} already there` : ""}`, "success");
      setChecked([]);
      void qc.invalidateQueries({ queryKey: ["perfume", "contacts-view"] }); void qc.invalidateQueries({ queryKey: ["perfume", "phone-cards-unassigned"] }); onChanged();
    } catch (e) { pushToast(userFacingApiError(e, "Could not assign"), "error"); }
    finally { setBusy(false); }
  };
  const chip = (k: "all" | PerfumeContactViewStatus, label: string, n: number | undefined) => (
    <button key={k} type="button" onClick={() => { setStatus(k); setChecked([]); }} aria-pressed={status === k} data-testid={`perfume-cview-status-${k}`}
      className={`h-[30px] rounded-sm border px-3 text-xs ${status === k ? "border-[#14314F] bg-[#14314F] font-semibold text-white" : "border-[#C6D1DC] bg-[var(--surface-unselected)] text-[#1F2A44] hover:bg-[var(--surface-hover)]"}`}>
      {`${label} ${n == null ? "" : n.toLocaleString("en-US")}`}
    </button>
  );
  return (
    <div className="space-y-2 text-left" data-testid={`perfume-cview-${mode}`}>
      <p className="text-xs text-[#475569]">
        {mode === "leaked"
          ? "Every email that came from a leaked or shared list — one row per email — and where it sits now. Pending = no company name yet. Select one or several and assign them to a company."
          : "Every contact in one list, A–Z: each email on any company and each phone contact not on a company yet, with where it came from. Select one or several and assign them to a company."}
      </p>
      <div className="flex flex-wrap items-center gap-1">
        {lock ? null : <>{chip("all", "All", counts?.all)}{chip("pending", STATUS_LABEL.pending, counts?.pending)}{chip("lead", STATUS_LABEL.lead, counts?.lead)}
        {chip("approved", STATUS_LABEL.approved, counts?.approved)}{mode === "leaked" ? chip("removed", STATUS_LABEL.removed, counts?.removed) : null}</>}
        {mode === "all" && !lock ? (
          <span className="flex flex-wrap items-center gap-1" data-testid="perfume-cview-kind">
            {(["phone", "email", "all"] as const).map((k) => (
              <button key={k} type="button" onClick={() => { setKindF(k); setChecked([]); }} aria-pressed={kindF === k} data-testid={`perfume-cview-kind-${k}`}
                className={`h-[30px] rounded-sm border px-3 text-xs ${kindF === k ? "border-[#14314F] bg-[#14314F] font-semibold text-white" : "border-[#C6D1DC] bg-[var(--surface-unselected)] text-[#1F2A44] hover:bg-[var(--surface-hover)]"}`}>
                {KIND_LABEL[k]}
              </button>
            ))}
            <button type="button" onClick={() => { setKindF("phone"); setStatus("pending"); setChecked([]); }} aria-pressed={phoneView} data-testid="perfume-cview-phone-nocompany"
              className={`h-[30px] rounded-sm border px-3 text-xs ${phoneView ? "border-[#14314F] bg-[#14314F] font-semibold text-white" : "border-[#C6D1DC] bg-[var(--surface-unselected)] text-[#1F2A44] hover:bg-[var(--surface-hover)]"}`}>
              {`Phone contacts — no company ${phoneCards.data ? phoneCards.data.total.toLocaleString("en-US") : ""}`}
            </button>
          </span>
        ) : null}
        {mode === "all" ? (
          <SelectCombobox className={ctl} value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source" data-testid="perfume-cview-source">
            <option value="">Every source</option>
            {["Phone", "TIO email", "Leaked", "Research", "Excel"].map((s) => <option key={s} value={s}>{s}</option>)}
          </SelectCombobox>
        ) : null}
        <input type="search" className={`${ctl} min-w-[240px] flex-1`} placeholder="Search name, email, phone, company" aria-label="Search contacts" value={q} onChange={(e) => setQ(e.target.value)}
          data-testid="perfume-cview-search" />
      </div>
      {lock === "placed" ? null : <AssignCompanyPicker count={checked.length} busy={busy} withTitle onAssign={(id, name, as) => void assign(id, name, as)} testId="perfume-cview-assign" />}
      {lock !== "placed" ? null : <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={!undoEventIds.length || busy} onClick={() => void undoPeople()} data-testid="perfume-cview-undo">
        {`Undo ${undoEventIds.length ? undoEventIds.length.toLocaleString("en-US") + " " : ""}placement${undoEventIds.length === 1 ? "" : "s"}`}
      </Button>}
      {phoneView ? (
        <ParityTable<PerfumePhoneReviewRow> selectable selectedKeys={checked} onSelectionChange={setChecked}
          rows={phoneRows} rowKey={(r) => `phone_card:${r.id}`} loading={phoneCards.isLoading} storageKey="perfume-cview-phone-nocompany-v1"
          exportFilename="TIO phone contacts - no company" exportExcel sortKey="name" tableTestId="perfume-cview-phone-table"
          rowTestId={(r) => `perfume-cview-phone-row-${r.id}`}
          emptyText={phoneCards.isError ? "Couldn't load the phone contacts." : ql ? "No phone contact matches." : "Every phone contact is on a company."}
          columns={[
            { key: "name", label: "Name", sortable: true, render: (r) => <span className="font-semibold text-[#14314F]">{r.name ?? DASH}</span>, exportValue: (r) => r.name ?? "" },
            { key: "phones", label: "Phone", sortable: true, sortValue: (r) => r.phones[0] ?? "", render: (r) => r.phones.join(" · ") || DASH, exportValue: (r) => r.phones.join(", ") },
            { key: "company_text", label: "Company on the card", sortable: true, sortValue: (r) => r.company_text ?? "", render: (r) => r.company_text ?? DASH, exportValue: (r) => r.company_text ?? "" },
            { key: "emails", label: "Email on the card", sortable: true, sortValue: (r) => r.emails[0] ?? "", render: (r) => r.emails.join(" · ") || DASH, exportValue: (r) => r.emails.join(", ") },
            { key: "country", label: "Country", sortable: true, render: (r) => r.country ?? DASH, exportValue: (r) => r.country ?? "" },
            { key: "section", label: "Where it came from", sortable: true, sortValue: (r) => [r.section, r.books].filter(Boolean).join(" · "),
              render: (r) => [r.section, r.books].filter(Boolean).join(" · ") || DASH, exportValue: (r) => [r.section, r.books].filter(Boolean).join(" · ") },
          ]}
        />
      ) : <ParityTable<PerfumeContactViewRow> selectable selectedKeys={checked} onSelectionChange={setChecked}
        rows={rows} rowKey={keyOf} loading={list.isLoading} storageKey={`perfume-cview-${mode}-v1`}
        exportFilename={mode === "leaked" ? "TIO leaked emails" : "TIO all contacts"} exportExcel
        sortKey="name" emptyText={ql ? "No contact matches." : "Nothing in this view."}
        columns={[
          { key: "name", label: "Name", sortable: true, render: (r) => <span className="font-semibold text-[#14314F]">{r.name ?? DASH}</span>, exportValue: (r) => r.name ?? "" },
          { key: "email", label: "Email", sortable: true, render: (r) => r.email ?? DASH, exportValue: (r) => r.email ?? "" },
          // Owner 2026-11-29 15:56 CT: sort by the email's domain and check each one goes to the right company — a red mark when the
          // email's domain is not the company's own domain (free mailboxes like gmail never count as a company domain).
          { key: "email_domain", label: "@ Domain", sortable: true, sortValue: (r) => emailDomain(r.email) ?? "",
            render: (r) => { const d = emailDomain(r.email); if (!d) return DASH; const own = (r.company_domain ?? "").toLowerCase().replace(/^www\./, "");
              const off = !!own && own !== d && !FREE_MAIL.test(d);
              return <span className={`font-mono ${off ? "text-[#B91C1C]" : "text-[#334155]"}`} title={off ? `Company domain is @${own}` : undefined}>{`@${d}${off ? " ≠ @" + own : ""}`}</span>; },
            exportValue: (r) => emailDomain(r.email) ?? "" },
          { key: "phones", label: "Phone", sortable: true,
            sortValue: (r) => r.phones[0] ?? (r.company_id ? (companyPhones.get(r.company_id) ?? [])[0] : null) ?? "",
            exportValue: (r) => r.phones.length > 0 ? r.phones.join(", ") : (r.company_id ? (companyPhones.get(r.company_id) ?? []).join(", ") : ""),
            render: (r) => {
              if (r.phones.length > 0) {
                return <><span className="mr-1 rounded-sm bg-[#DCFCE7] px-1 text-section-header font-semibold uppercase text-[#166534]">assigned</span>{r.phones.join(" · ")}</>;
              }
              const rec = r.company_id ? companyPhones.get(r.company_id) : null;
              if (rec?.length) {
                return <><span className="mr-1 rounded-sm bg-[#FEF9C3] px-1 text-section-header font-semibold uppercase text-[#854D0E]">rec</span>{rec.join(" · ")}</>;
              }
              return <span className="text-gray-400">{DASH}</span>;
            }},
          { key: "company", label: "Company", sortable: true, render: (r) => r.company_id && !(r.company ?? "").includes("@")
            ? <button type="button" className="text-left text-[#1D4ED8] underline" onClick={() => onOpenCompany(r.company_id!)}>{r.company}</button> : (r.company ?? DASH),
            exportValue: (r) => r.company ?? "" },
          { key: "status", label: "Assigned", sortable: true, render: (r) => STATUS_LABEL[r.status], exportValue: (r) => STATUS_LABEL[r.status] },
          { key: "sources", label: "Source", sortable: true, render: (r) => r.sources.join(" · ") || DASH, exportValue: (r) => r.sources.join(", ") },
          ...(mode === "leaked" ? [
            { key: "lists", label: "Leaked list", sortable: true, render: (r: PerfumeContactViewRow) => r.lists ?? DASH, exportValue: (r: PerfumeContactViewRow) => r.lists ?? "" },
            { key: "senders", label: "Leaked by", sortable: true, render: (r: PerfumeContactViewRow) => r.senders ?? DASH, exportValue: (r: PerfumeContactViewRow) => r.senders ?? "" },
            { key: "first_leak_on", label: "Leak date", sortable: true, cellClass: "text-right tabular-nums", render: (r: PerfumeContactViewRow) => usDate(r.first_leak_on) },
          ] : []),
        ]}
      />}
    </div>
  );
}
