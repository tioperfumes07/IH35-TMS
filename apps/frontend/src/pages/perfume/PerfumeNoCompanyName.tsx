/**
 * Owner 2026-11-28 16:40 CT: "as leads put only those emails without company name and I will add to profile or create vendors etc.
 * remember the filter combobox must already be wired. this way if i begin typing a vendor and it already exists i add to that company."
 *
 * One row per company whose name is only an email address. The Company box searches every company on file as you type:
 *  - pick one → "Add to <company>" merges this email's record into it (the person, its history and its origins go there);
 *  - type a name that is not on file → "Create company" names this record, with the role picked (vendor / customer / both).
 * Each change is a history row on the company (merge / renamed / role).
 */
import { Link } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Combobox, SelectCombobox } from "../../components/Combobox";
import { ParityTable } from "../../components/parity/ParityTable";
import { createPlacedCompany, PerfumeBulkPlace } from "./PerfumeBulkPlace";
import { SetupStep, type SetupStepProps } from "./PerfumeCreateCompany";
import { ListErrorState } from "../../components/ListErrorState";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { approvePerfumeContacts, createPerfumeCompany, deletePerfumeNoCompanyName, getPerfumeNoCompanyName, getPerfumeNoCompanyNameRecs, listPerfumeContacts, mergeOnePerfumeDuplicate, movePerfumePerson, renamePerfumeCompany, setPerfumeCompanyRole,
  type PerfumeNoNameRow } from "../../api/perfume";

const DASH = "—";
const ctl = "h-[34px] rounded-sm border border-[#C6D1DC] bg-white px-2 text-xs";
const usDate = (d: string | null | undefined) => (d ? `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}` : DASH);
type Role = "vendor" | "customer" | "both";

function CompanyCell({ row, onDone }: { row: PerfumeNoNameRow; onDone: () => void }) {
  const { pushToast } = useToast();
  const [text, setText] = useState("");
  const [deb, setDeb] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  const [newName, setNewName] = useState<string | null>(null);
  const [role, setRole] = useState<Role>(row.role ?? "vendor");
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => setDeb(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const found = useQuery({ queryKey: ["perfume", "no-name-company-search", deb], queryFn: () => listPerfumeContacts({ q: deb, stage: "all", limit: 25 }), enabled: deb.length >= 2 });
  const options = useMemo(() => (found.data?.rows ?? []).filter((c) => c.id !== row.id && !c.name.includes("@"))
    .map((c) => ({ value: c.id, label: c.name, sublabel: [c.role, c.city, c.state, c.country].filter(Boolean).join(" · ") })), [found.data, row.id]);
  // The company picked is remembered WITH its name at the moment it is picked: picking puts the name in the box, the box's search
  // then re-runs on that text and the option list can change under it — the button / toast must still name the company chosen.
  const [pickedLabel, setPickedLabel] = useState<string | null>(null);
  const onPick = (v: string | null) => { setPick(v); setPickedLabel(v ? (options.find((o) => o.value === v)?.label ?? null) : null); };
  const picked = pick ? (options.find((o) => o.value === pick) ?? (pickedLabel ? { value: pick, label: pickedLabel } : null)) : null;
  // A provider-named company ("Bellsouth" with 4 unrelated people) never moves whole: only this row's person goes to the company picked.
  const attach = (companyId: string) => (row.shared_provider && row.person_id ? movePerfumePerson(row.person_id, companyId) : mergeOnePerfumeDuplicate(companyId, [row.id]));
  const addTo = async () => {
    if (!pick) return; setBusy(true);
    try { await attach(pick); pushToast(`${row.email ?? row.name} added to ${picked?.label ?? "the company"}`, "success"); onDone(); }
    catch (e) { pushToast(userFacingApiError(e, "Could not add to the company"), "error"); }
    finally { setBusy(false); }
  };
  const create = async () => {
    const name = (newName ?? "").trim(); if (!name) return; setBusy(true);
    try {
      if (row.shared_provider && row.person_id) {
        // Only this person: a new company of its own (the provider-named company keeps its other people for the owner to place).
        const r = await createPerfumeCompany({ company: { name, role, source: "Created in app", status: "active" }, people: [],
          origins: [{ how: "Created in app", source: "Leads · Emails without a company name" }] });
        if (!r.id) throw new Error("Not created");
        await movePerfumePerson(row.person_id, r.id);
        pushToast(r.existed ? `${name} is already on file — ${row.email ?? "the contact"} added to it` : `Created ${name} with ${row.email ?? "the contact"}`, "success"); onDone();
        return;
      }
      await renamePerfumeCompany(row.id, name);
      if (role !== row.role) await setPerfumeCompanyRole(row.id, { role });
      // Owner 2026-11-28 19:19 CT: "I CREATED COMPANY AND THE EMAIL WAS REMOVED, BUT THE COMPANY I DO NOT SEE IN CUSTOMERS OR VENDORS" —
      // creating it here IS the owner confirming it: approved in the role picked, so it leaves Leads and shows under Vendors / Customers.
      await approvePerfumeContacts([row.id], role);
      pushToast(`Created ${name} — now in ${role === "customer" ? "Customers" : role === "vendor" ? "Vendors" : "Vendors and Customers"}`, "success"); onDone();
    } catch (e) { pushToast(userFacingApiError(e, "Could not create the company"), "error"); }
    finally { setBusy(false); }
  };
  return (
    // Owner 2026-11-30 09:49 CT ("the add to company button is not visible ... i asked for autoadjust"): the box takes the first line and the
    // buttons wrap under it, so the whole cell fits its column at any window width — nothing is cut off, nothing needs a zoom-out.
    <div className="flex w-full min-w-0 flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()} data-testid={`perfume-noname-cell-${row.id}`}>
      {newName == null ? (
        <>
          <div className="w-full min-w-0">
            <Combobox ariaLabel={`Company for ${row.email ?? row.name}`} dataTestId={`perfume-noname-company-${row.id}`} value={pick} onChange={onPick}
              onSearch={setText} options={options} loading={found.isFetching} placeholder="Type a company on file…" allowClear clearCommittedOnEdit
              allowAddNew={{ label: "Create company", onAdd: (qtext) => setNewName(qtext || text) }} />
          </div>
          <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" disabled={!pick || busy} onClick={() => void addTo()} data-testid={`perfume-noname-add-${row.id}`}>
            {picked ? `Add to ${picked.label}` : "Add to company"}
          </Button>
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={busy} onClick={() => setNewName(text)} data-testid={`perfume-noname-new-${row.id}`}>New company</Button>
        </>
      ) : (
        <>
          <input className={`${ctl} w-full min-w-0`} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Company name" aria-label="New company name"
            data-testid={`perfume-noname-newname-${row.id}`} autoFocus />
          <SelectCombobox className={ctl} value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Role" data-testid={`perfume-noname-role-${row.id}`}>
            <option value="vendor">Vendor</option><option value="customer">Customer</option><option value="both">Vendor + customer</option>
          </SelectCombobox>
          <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" disabled={!newName.trim() || busy} onClick={() => void create()} data-testid={`perfume-noname-create-${row.id}`}>Create company</Button>
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={busy} onClick={() => setNewName(null)}>Cancel</Button>
        </>
      )}
    </div>
  );
}

/** The recommendation for a row — the owner presses it to confirm; nothing is assigned without that click. */
function RecommendedCell({ row, onDone, loading }: { row: PerfumeNoNameRow; onDone: () => void; loading?: boolean }) {
  const { pushToast } = useToast();
  const [busy, setBusy] = useState(false);
  if (!row.rec_company_id || !row.rec_company) return <span className="text-[#64748B]">{loading ? "Finding…" : DASH}</span>;
  const go = async () => {
    setBusy(true);
    try {
      if (row.shared_provider && row.person_id) await movePerfumePerson(row.person_id, row.rec_company_id!);
      else await mergeOnePerfumeDuplicate(row.rec_company_id!, [row.id]);
      pushToast(`${row.email ?? row.name} added to ${row.rec_company}`, "success"); onDone();
    } catch (e) { pushToast(userFacingApiError(e, "Could not add to the company"), "error"); } finally { setBusy(false); }
  };
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" onClick={(e) => e.stopPropagation()}>
      <Link to={`/perfume?tab=contacts&open=${row.rec_company_id}`} className="font-semibold text-[#14314F] underline hover:text-[#16A34A]"
        title={`Open ${row.rec_company}'s profile`} onClick={(e) => e.stopPropagation()} data-testid={`perfume-noname-rec-open-${row.person_id ?? row.id}`}>{row.rec_company}</Link>
      <span className="tabular-nums text-[#64748B]">{Math.round((row.rec_score ?? 0) * 100)}% match</span>
      <Button type="button" variant="secondary" className="h-[28px] px-2 text-xs" disabled={busy} onClick={() => void go()} data-testid={`perfume-noname-rec-${row.person_id ?? row.id}`}>Add to {row.rec_company}</Button>
    </span>
  );
}

export function PerfumeNoCompanyName({ onChanged }: { onChanged: () => void }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["perfume", "no-company-name"], queryFn: getPerfumeNoCompanyName });
  // Owner 2026-11-30 09:49 CT ("it took about a minute, i need speed"): the recommendations are their own read, loaded once — placing one
  // email does not recompute the others' recommendations; the pending list reloads alone.
  const recs = useQuery({ queryKey: ["perfume", "no-company-name-recs"], queryFn: getPerfumeNoCompanyNameRecs, staleTime: 10 * 60_000 });
  const [q, setQ] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [setupProps, setSetupProps] = useState<SetupStepProps | null>(null);
  const { pushToast } = useToast();
  const keyOf = (r: { id: string; person_id: string | null }) => `${r.id}-${r.person_id ?? ""}`;
  // The rows just placed leave Pending at once (the server already moved them); the list then reloads in the background to confirm.
  const done = (placed: string[] = []) => {
    if (placed.length) {
      qc.setQueryData<{ total: number; rows: PerfumeNoNameRow[] }>(["perfume", "no-company-name"], (old) => old
        ? { total: Math.max(0, old.total - placed.length), rows: old.rows.filter((r) => !placed.includes(keyOf(r))) } : old);
    }
    setChecked([]); void qc.invalidateQueries({ queryKey: ["perfume", "no-company-name"], exact: true }); onChanged();
  };
  // A provider-named company never moves whole: only the row's person goes (same rule as the row's own Add).
  const attachAll = async (companyId: string) => {
    const picked = (list.data?.rows ?? []).filter((r) => checked.includes(keyOf(r)));
    let n = 0;
    for (const r of picked) { if (r.shared_provider && r.person_id) await movePerfumePerson(r.person_id, companyId); else await mergeOnePerfumeDuplicate(companyId, [r.id]); n += 1; }
    return n;
  };
  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    const placed = [...checked];
    try { pushToast(await fn(), "success"); done(placed); } catch (e) { pushToast(userFacingApiError(e, "Not done"), "error"); } finally { setBusy(false); }
  };
  if (list.error) return <ListErrorState title="Couldn't load the emails without a company name" status={0} message={(list.error as Error)?.message} onRetry={() => void list.refetch()} />;
  const ql = q.trim().toLowerCase();
  const recBy = new Map((recs.data?.rows ?? []).map((r) => [keyOf(r), r]));
  const rows = (list.data?.rows ?? []).map((r) => { const x = recBy.get(keyOf(r)); return x ? { ...r, rec_company_id: x.rec_company_id, rec_company: x.rec_company, rec_score: x.rec_score } : r; })
    .filter((r) => !ql || [r.email, r.person, r.name, ...(r.phones ?? [])].some((x) => (x ?? "").toLowerCase().includes(ql)));
  return (
    <div className="space-y-2" data-testid="perfume-noname">
      <p className="text-xs text-[#475569]">
        {`${(list.data?.total ?? 0).toLocaleString("en-US")} emails have no company name. Recommended = the closest company on file (you confirm with Add — nothing is assigned on its own). Or type in the Company box: a company already on file shows as you type — pick it and Add. A new one: Create company.`}
      </p>
      <input type="search" className={`${ctl} w-full max-w-[420px]`} placeholder="Search email, name or phone" value={q} onChange={(e) => setQ(e.target.value)}
        aria-label="Search emails without a company name" data-testid="perfume-noname-search" />
      <PerfumeBulkPlace count={checked.length} busy={busy} testId="perfume-noname-place"
        onAssign={(companyId, companyName) => void run(async () => `${(await attachAll(companyId)).toLocaleString("en-US")} added to ${companyName}`)}
        onCreate={(name, role) => void run(async () => {
          const co = await createPlacedCompany(name, role, "Leads · Emails without a company name");
          const n = await attachAll(co.id);
          if (!co.existed && (role === "vendor" || role === "customer" || role === "both")) setSetupProps({ id: co.id, name, role, email: null, phone: null });
          return `${co.existed ? `${name} is already on file — ` : `Created ${name} — `}${n.toLocaleString("en-US")} added`;
        })} />
      {checked.length ? (
        <Button type="button" variant="danger" className="h-[34px] px-3 text-xs" disabled={busy}
          onClick={() => void run(async () => {
            const entries = rows.filter((r) => checked.includes(keyOf(r))).map((r) => ({ id: r.id, person_id: r.person_id, shared_provider: r.shared_provider }));
            const r = await deletePerfumeNoCompanyName(entries);
            return `${r.deleted.toLocaleString("en-US")} deleted`;
          })} data-testid="perfume-noname-delete">
          {`Delete ${checked.length.toLocaleString("en-US")} selected`}
        </Button>
      ) : null}
      <ParityTable<PerfumeNoNameRow> selectable selectedKeys={checked} onSelectionChange={setChecked}
        rows={rows}
        rowKey={keyOf}
        loading={list.isLoading}
        storageKey="perfume-noname-v2"
        exportFilename="TIO emails without a company name"
        exportExcel
        emptyText={ql ? "No email matches." : "Every email has a company name."}
        columns={[
          { key: "email", label: "Email", sortable: true, render: (r) => (
            <span><span className="font-semibold text-[#14314F]">{r.email ?? r.name}</span>
              {r.shared_provider ? <span className="ml-1 text-[#B45309]" title={`Filed under "${r.name}" — the mail provider, not a company`}>· filed under {r.name}</span> : null}</span>
          ), exportValue: (r) => r.email ?? r.name },
          { key: "person", label: "Name", sortable: true, render: (r) => r.person ?? DASH, exportValue: (r) => r.person ?? "" },
          { key: "phones", label: "Phone", sortable: true, render: (r) => (r.phones ?? [])[0] ?? DASH, exportValue: (r) => (r.phones ?? []).join(", ") },
          { key: "role", label: "Role now", sortable: true, render: (r) => r.role ?? DASH },
          { key: "how_started", label: "How it started", sortable: true, render: (r) => r.how_started ?? DASH },
          { key: "last_email_on", label: "Last email date", sortable: true, cellClass: "text-right tabular-nums", render: (r) => usDate(r.last_email_on) },
          { key: "rec_company", label: "Recommended", sortable: true, minWidth: 200, cellClass: "whitespace-normal", render: (r) => <RecommendedCell row={r} loading={recs.isLoading} onDone={() => done([keyOf(r)])} />, exportValue: (r) => r.rec_company ?? "" },
          { key: "company", label: "Company", sortable: false, minWidth: 250, cellClass: "whitespace-normal", render: (r) => <CompanyCell row={r} onDone={() => done([keyOf(r)])} />, exportValue: () => "" },
        ]}
      />
      {setupProps ? <SetupStep s={setupProps} onDone={() => setSetupProps(null)} /> : null}
    </div>
  );
}
