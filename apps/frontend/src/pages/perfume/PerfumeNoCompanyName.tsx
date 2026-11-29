/**
 * Owner 2026-11-28 16:40 CT: "as leads put only those emails without company name and I will add to profile or create vendors etc.
 * remember the filter combobox must already be wired. this way if i begin typing a vendor and it already exists i add to that company."
 *
 * One row per company whose name is only an email address. The Company box searches every company on file as you type:
 *  - pick one → "Add to <company>" merges this email's record into it (the person, its history and its origins go there);
 *  - type a name that is not on file → "Create company" names this record, with the role picked (vendor / customer / both).
 * Each change is a history row on the company (merge / renamed / role).
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { Combobox, SelectCombobox } from "../../components/Combobox";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { approvePerfumeContacts, getPerfumeNoCompanyName, listPerfumeContacts, mergeOnePerfumeDuplicate, renamePerfumeCompany, setPerfumeCompanyRole,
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
  const picked = options.find((o) => o.value === pick) ?? null;
  const addTo = async () => {
    if (!pick) return; setBusy(true);
    try { await mergeOnePerfumeDuplicate(pick, [row.id]); pushToast(`${row.email ?? row.name} added to ${picked?.label ?? "the company"}`, "success"); onDone(); }
    catch (e) { pushToast(userFacingApiError(e, "Could not add to the company"), "error"); }
    finally { setBusy(false); }
  };
  const create = async () => {
    const name = (newName ?? "").trim(); if (!name) return; setBusy(true);
    try {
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
    <div className="flex min-w-[360px] flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()} data-testid={`perfume-noname-cell-${row.id}`}>
      {newName == null ? (
        <>
          <div className="min-w-[220px] flex-1">
            <Combobox ariaLabel={`Company for ${row.email ?? row.name}`} dataTestId={`perfume-noname-company-${row.id}`} value={pick} onChange={setPick}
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
          <input className={`${ctl} min-w-[200px] flex-1`} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Company name" aria-label="New company name"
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

export function PerfumeNoCompanyName({ onChanged }: { onChanged: () => void }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["perfume", "no-company-name"], queryFn: getPerfumeNoCompanyName });
  const [q, setQ] = useState("");
  const done = () => { void qc.invalidateQueries({ queryKey: ["perfume", "no-company-name"] }); onChanged(); };
  if (list.error) return <ListErrorState title="Couldn't load the emails without a company name" status={0} message={(list.error as Error)?.message} onRetry={() => void list.refetch()} />;
  const ql = q.trim().toLowerCase();
  const rows = (list.data?.rows ?? []).filter((r) => !ql || [r.email, r.person, r.name, ...(r.phones ?? [])].some((x) => (x ?? "").toLowerCase().includes(ql)));
  return (
    <div className="space-y-2" data-testid="perfume-noname">
      <p className="text-xs text-[#475569]">
        {`${(list.data?.total ?? 0).toLocaleString("en-US")} emails have no company name. Type in the Company box: a company already on file shows as you type — pick it and Add. A new one: Create company.`}
      </p>
      <input type="search" className={`${ctl} w-full max-w-[420px]`} placeholder="Search email, name or phone" value={q} onChange={(e) => setQ(e.target.value)}
        aria-label="Search emails without a company name" data-testid="perfume-noname-search" />
      <ParityTable<PerfumeNoNameRow> selectable
        rows={rows}
        rowKey={(r) => r.id}
        loading={list.isLoading}
        storageKey="perfume-noname-v1"
        exportFilename="TIO emails without a company name"
        exportExcel
        emptyText={ql ? "No email matches." : "Every email has a company name."}
        columns={[
          { key: "email", label: "Email", sortable: true, render: (r) => <span className="font-semibold text-[#14314F]">{r.email ?? r.name}</span>, exportValue: (r) => r.email ?? r.name },
          { key: "person", label: "Name", sortable: true, render: (r) => r.person ?? DASH, exportValue: (r) => r.person ?? "" },
          { key: "phones", label: "Phone", sortable: true, render: (r) => (r.phones ?? [])[0] ?? DASH, exportValue: (r) => (r.phones ?? []).join(", ") },
          { key: "role", label: "Role now", sortable: true, render: (r) => r.role ?? DASH },
          { key: "how_started", label: "How it started", sortable: true, render: (r) => r.how_started ?? DASH },
          { key: "last_email_on", label: "Last email date", sortable: true, cellClass: "text-right tabular-nums", render: (r) => usDate(r.last_email_on) },
          { key: "company", label: "Company", sortable: false, render: (r) => <CompanyCell row={r} onDone={done} />, exportValue: () => "" },
        ]}
      />
    </div>
  );
}
