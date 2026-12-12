/**
 * L.152 — Sort contacts (owner 12-12-2026 13:50 + 14:11 CT): ONE screen replaces the Leads tabs (Approve, Telephone contacts, Emails,
 * Leaked emails, Research). "fast so i can just click click save"; "a multiple selector … categorize as vendors or customers or both";
 * "boxes linked and searchable … creator if no company"; "a number i can assign to amine from bs".
 * Each row shows the app's suggestion and why. ✓ accepts it; select many and "Accept suggestions" does them all; or pick a target
 * (Individual / a company — searchable, or create it — / a person) and a role, then Save. "Not relevant" goes to Deleted (Put back).
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { useToast } from "../../components/Toast";
import { ListErrorState } from "../../components/ListErrorState";
import { userFacingApiError } from "../../lib/api-error-message";
import { applyPerfumeSort, getPerfumeContactPicker, getPerfumeSortQueue, listPerfumeContacts, type PerfumeSortApply, type PerfumeSortRow } from "../../api/perfume";
import { AssignAsFields, type AssignAs } from "./PerfumeAssignCompany";
import { ctl } from "./perfumeDocParts";

type Role = "customer" | "vendor" | "both";
type Target = { kind: "individual" } | { kind: "company"; id: string | null; name: string } | { kind: "person"; id: string; name: string } | null;
type Filter = "all" | "not_relevant" | "individual" | "company";
const PAGE = 200;
const keyOf = (r: PerfumeSortRow) => `${r.kind}:${r.id}`;
const itemOf = (r: PerfumeSortRow) => ({ kind: r.kind, id: r.id });

function suggestionText(r: PerfumeSortRow): { text: string; cls: string } {
  const s = r.suggestion;
  if (s.kind === "not_relevant") return { text: "Not relevant", cls: "text-[#8A1F1F]" };
  if (s.kind === "individual") return { text: "Individual customer", cls: "text-[#1F6B3A]" };
  return { text: `${s.company_id ? "" : "New: "}${s.company_name} · ${s.role}`, cls: "text-[#1F4E8C]" };
}

/** The apply call that accepts a group of rows sharing one suggestion. */
function acceptCall(rows: PerfumeSortRow[]): PerfumeSortApply {
  const s = rows[0]!.suggestion; const items = rows.map(itemOf);
  if (s.kind === "not_relevant") return { action: "not_relevant", items, reason: `Sort contacts: ${s.reason}` };
  if (s.kind === "individual") return { action: "approve", items, role: "customer", individual: true };
  return s.company_id ? { action: "approve", items, role: s.role, company_id: s.company_id } : { action: "approve", items, role: s.role, new_company: s.company_name };
}
const groupKey = (r: PerfumeSortRow) => {
  const s = r.suggestion;
  return s.kind === "company" ? `c:${s.company_id ?? s.company_name.toLowerCase()}:${s.role}` : s.kind;
};

function TargetPicker({ target, setTarget }: { target: Target; setTarget: (t: Target) => void }) {
  const [text, setText] = useState(""); const [deb, setDeb] = useState("");
  useEffect(() => { const t = setTimeout(() => setDeb(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const cos = useQuery({ queryKey: ["perfume", "sort-company-search", deb], queryFn: () => listPerfumeContacts({ q: deb, stage: "all", limit: 8 }), enabled: deb.length >= 2 });
  const ppl = useQuery({ queryKey: ["perfume", "sort-person-search", deb], queryFn: () => getPerfumeContactPicker({ q: deb, source: "people", limit: 8 }), enabled: deb.length >= 2 });
  const companies = (cos.data?.rows ?? []).filter((c) => !c.name.includes("@"));
  const people = (ppl.data?.people ?? []).filter((p) => p.name || p.email);
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1" data-testid="perfume-sort-target">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setTarget({ kind: "individual" })} data-testid="perfume-sort-target-individual"
          className={`h-[36px] rounded-sm border px-3 text-xs font-semibold ${target?.kind === "individual" ? "border-[#1F4E8C] bg-[#EEF4FB]" : "border-[#C6D1DC] bg-white"}`}>
          Individual (no company)
        </button>
        <input type="search" className={`${ctl} h-[36px] min-w-[220px] flex-1`} placeholder="…or type a company or a person" value={text}
          onChange={(e) => setText(e.target.value)} aria-label="Search company or person" data-testid="perfume-sort-target-q" />
      </div>
      {target && target.kind !== "individual" ? (
        <div className="text-xs font-semibold text-[#14314F]" data-testid="perfume-sort-target-picked">
          {`${target.kind === "person" ? "Person" : target.id ? "Company" : "New company"}: ${target.name}`}
          <button type="button" className="ml-2 text-[#8A1F1F] underline" onClick={() => setTarget(null)}>clear</button>
        </div>
      ) : null}
      {deb.length >= 2 ? (
        <div className="max-h-[220px] overflow-auto rounded-sm border border-[#D8E0E8] bg-white text-xs" data-testid="perfume-sort-target-results">
          {companies.map((c) => (
            <button key={c.id} type="button" className="block w-full px-2 py-1 text-left hover:bg-[var(--surface-hover)]" data-testid={`perfume-sort-target-co-${c.id}`}
              onClick={() => { setTarget({ kind: "company", id: c.id, name: c.name }); setText(""); }}>
              <span className="font-semibold">{c.name}</span> <span className="text-[#5B6B7E]">{[c.role, c.city, c.country].filter(Boolean).join(" · ")}</span>
            </button>
          ))}
          {people.map((p) => (
            <button key={p.id} type="button" className="block w-full px-2 py-1 text-left hover:bg-[var(--surface-hover)]" data-testid={`perfume-sort-target-person-${p.id}`}
              onClick={() => { setTarget({ kind: "person", id: p.id, name: `${p.name ?? p.email} — ${p.company}` }); setText(""); }}>
              <span className="font-semibold">{`Person: ${p.name ?? p.email}`}</span> <span className="text-[#5B6B7E]">{p.company}</span>
            </button>
          ))}
          <button type="button" className="block w-full border-t border-[#E3E9EF] px-2 py-1 text-left font-semibold text-[#1F4E8C] hover:bg-[var(--surface-hover)]"
            onClick={() => { setTarget({ kind: "company", id: null, name: deb }); setText(""); }} data-testid="perfume-sort-target-create">
            {`+ Create company "${deb}"`}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function PerfumeSortContacts() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const q = useQuery({ queryKey: ["perfume", "sort-queue"], queryFn: getPerfumeSortQueue, staleTime: 30_000 });
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState<Target>(null);
  const [role, setRole] = useState<Role>("customer");
  const [as, setAs] = useState<AssignAs>({ title_id: null, division: null });
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (q.data?.rows ?? []).filter((r) => !done.has(keyOf(r)))
      .filter((r) => filter === "all" || r.suggestion.kind === filter)
      .filter((r) => !s || [r.name, r.email, r.company, ...(r.phones ?? [])].some((x) => (x ?? "").toLowerCase().includes(s)));
  }, [q.data, filter, search, done]);
  const shown = rows.slice(page * PAGE, page * PAGE + PAGE);
  const picked = rows.filter((r) => sel.has(keyOf(r)));
  const counts = useMemo(() => {
    const left = (q.data?.rows ?? []).filter((r) => !done.has(keyOf(r)));
    return { all: left.length, not_relevant: left.filter((r) => r.suggestion.kind === "not_relevant").length,
      individual: left.filter((r) => r.suggestion.kind === "individual").length, company: left.filter((r) => r.suggestion.kind === "company").length };
  }, [q.data, done]);

  const run = async (calls: Array<{ call: PerfumeSortApply; rows: PerfumeSortRow[] }>, label: string) => {
    setBusy(true); let ok = 0; const errs: string[] = [];
    for (const { call, rows: rs } of calls) {
      try { await applyPerfumeSort(call); ok += rs.length; setDone((d) => new Set([...d, ...rs.map(keyOf)])); }
      catch (e) { errs.push(userFacingApiError(e, "not saved")); }
    }
    setBusy(false); setSel(new Set());
    pushToast(errs.length ? `${label}: ${ok} saved, ${errs.length} not — ${errs[0]}` : `${label}: ${ok} saved`, errs.length ? "error" : "success");
    void qc.invalidateQueries({ queryKey: ["perfume", "contacts"] });
  };
  const accept = (rs: PerfumeSortRow[]) => {
    const groups = new Map<string, PerfumeSortRow[]>();
    for (const r of rs) { const k = groupKey(r); groups.set(k, [...(groups.get(k) ?? []), r]); }
    const calls = [...groups.values()].flatMap((g) => { const out = []; for (let i = 0; i < g.length; i += 500) out.push({ call: acceptCall(g.slice(i, i + 500)), rows: g.slice(i, i + 500) }); return out; });
    void run(calls, "Accepted");
  };
  const saveManual = () => {
    if (!target || !picked.length) return;
    const items = picked.map(itemOf);
    const call: PerfumeSortApply = target.kind === "individual" ? { action: "approve", items, role, individual: true }
      : target.kind === "person" ? { action: "approve", items, role, person_id: target.id, title_id: as.title_id }
      : target.id ? { action: "approve", items, role, company_id: target.id, title_id: as.title_id }
      : { action: "approve", items, role, new_company: target.name, title_id: as.title_id };
    void run([{ call, rows: picked }], "Saved");
  };
  const notRelevant = (rs: PerfumeSortRow[]) => void run([{ call: { action: "not_relevant", items: rs.map(itemOf), reason: "Sort contacts: not relevant (by hand)" }, rows: rs }], "Set aside");
  const toggle = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const allShown = shown.length > 0 && shown.every((r) => sel.has(keyOf(r)));

  if (q.isError) return <ListErrorState title="Couldn't load the contacts to sort" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const chip = (f: Filter, label: string, n: number) => (
    <button key={f} type="button" onClick={() => { setFilter(f); setPage(0); setSel(new Set()); }} data-testid={`perfume-sort-filter-${f}`}
      className={`h-[32px] rounded-full px-3 text-xs font-semibold ${filter === f ? "bg-[#14314F] text-white" : "bg-[#EEF2F6] text-[#14314F]"}`}>
      {`${label} ${n.toLocaleString("en-US")}`}
    </button>
  );
  return (
    <div className="space-y-3 text-xs" data-testid="perfume-sort-contacts">
      <div>
        <h2 className="m-0 text-lg font-bold text-[#14314F]">Sort contacts</h2>
        <p className="m-0 text-[#3D4F63]">Every contact not approved yet, with the app's suggestion. ✓ accepts it. Or select many, pick who they belong to and a role, and Save. Nothing is deleted — "Not relevant" goes to Deleted (Put back).</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {chip("all", "To sort", counts.all)}{chip("company", "Suggested company", counts.company)}{chip("individual", "Suggested individual", counts.individual)}{chip("not_relevant", "Suggested not relevant", counts.not_relevant)}
        <input type="search" className={`${ctl} h-[32px] min-w-[220px] flex-1`} placeholder="Search name, email, phone, company" value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(0); }} aria-label="Search contacts to sort" data-testid="perfume-sort-search" />
      </div>

      <div className="sticky top-0 z-10 flex flex-wrap items-start gap-3 rounded-sm border border-[#C6D1DC] bg-white p-2 shadow-sm" data-testid="perfume-sort-bar">
        <div className="flex flex-col gap-1">
          <div className="font-semibold text-[#14314F]" data-testid="perfume-sort-selected">{`${picked.length.toLocaleString("en-US")} selected`}</div>
          <div className="flex flex-wrap gap-1">
            <Button type="button" className="h-[36px] px-3 text-xs" disabled={busy || !picked.length} onClick={() => accept(picked)} data-testid="perfume-sort-accept">Accept suggestions</Button>
            <Button type="button" variant="secondary" className="h-[36px] px-3 text-xs" disabled={busy || !picked.length} onClick={() => notRelevant(picked)} data-testid="perfume-sort-notrelevant">Not relevant</Button>
          </div>
        </div>
        <TargetPicker target={target} setTarget={setTarget} />
        <div className="flex flex-col gap-1">
          <div className="flex gap-1" role="group" aria-label="Role">
            {(["customer", "vendor", "both"] as const).map((r) => (
              <button key={r} type="button" onClick={() => setRole(r)} data-testid={`perfume-sort-role-${r}`} aria-pressed={role === r}
                className={`h-[36px] rounded-sm border px-3 text-xs font-semibold capitalize ${role === r ? "border-[#1F4E8C] bg-[#EEF4FB]" : "border-[#C6D1DC] bg-white"}`}>{r}</button>
            ))}
          </div>
          {target && target.kind !== "individual" ? <AssignAsFields value={as} onChange={setAs} testId="perfume-sort-as" /> : null}
          <Button type="button" className="h-[36px] px-3 text-xs" disabled={busy || !picked.length || !target} onClick={saveManual} data-testid="perfume-sort-save">
            {`Save ${picked.length ? picked.length.toLocaleString("en-US") + " " : ""}as ${role}`}
          </Button>
        </div>
      </div>

      {q.isLoading ? <div className="text-[#5B6B7E]">Loading…</div> : (
        <div className="overflow-x-auto rounded-sm border border-[#D8E0E8] bg-white">
          <table className="w-full min-w-[900px] border-collapse text-left" data-testid="perfume-sort-table">
            <thead className="bg-[#F4F6F9] text-[#3D4F63]">
              <tr>
                <th className="w-[36px] p-2"><input type="checkbox" aria-label="Select all on this page" checked={allShown} data-testid="perfume-sort-select-page"
                  onChange={() => setSel((s) => { const n = new Set(s); for (const r of shown) { if (allShown) n.delete(keyOf(r)); else n.add(keyOf(r)); } return n; })} /></th>
                <th className="p-2">Name</th><th className="p-2">Email</th><th className="p-2">Phone</th><th className="p-2">Now on</th><th className="p-2">Suggestion — why</th><th className="w-[120px] p-2">Quick</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => { const s = suggestionText(r); const k = keyOf(r); return (
                <tr key={k} className={`border-t border-[#E3E9EF] ${sel.has(k) ? "bg-[#EEF4FB]" : ""}`} data-testid={`perfume-sort-row-${r.id}`}>
                  <td className="p-2"><input type="checkbox" aria-label={`Select ${r.name ?? r.email ?? "contact"}`} checked={sel.has(k)} onChange={() => toggle(k)} /></td>
                  <td className="p-2 font-semibold text-[#14314F]">{r.name ?? "—"}<div className="font-normal text-[#5B6B7E]">{r.sources.join(" · ")}</div></td>
                  <td className="p-2">{r.email ?? ""}</td>
                  <td className="p-2">{(r.phones ?? []).slice(0, 2).join(", ")}</td>
                  <td className="p-2">{r.company ?? ""}</td>
                  <td className="p-2"><span className={`font-semibold ${s.cls}`}>{s.text}</span><div className="text-[#5B6B7E]">{r.suggestion.reason}</div></td>
                  <td className="p-2">
                    <div className="flex gap-1">
                      <button type="button" disabled={busy} onClick={() => accept([r])} aria-label={`Accept suggestion for ${r.name ?? r.email ?? "contact"}`} data-testid={`perfume-sort-ok-${r.id}`}
                        className="h-[32px] w-[40px] rounded-sm border border-[#1F6B3A] bg-white font-bold text-[#1F6B3A]">✓</button>
                      <button type="button" disabled={busy} onClick={() => notRelevant([r])} aria-label={`Not relevant: ${r.name ?? r.email ?? "contact"}`} data-testid={`perfume-sort-x-${r.id}`}
                        className="h-[32px] w-[40px] rounded-sm border border-[#E6C9C9] bg-white font-bold text-[#8A1F1F]">✕</button>
                    </div>
                  </td>
                </tr>
              ); })}
            </tbody>
          </table>
          <div className="flex items-center justify-between gap-2 border-t border-[#E3E9EF] p-2 text-[#5B6B7E]">
            <span>{`${rows.length ? page * PAGE + 1 : 0}–${Math.min(rows.length, page * PAGE + PAGE)} of ${rows.length.toLocaleString("en-US")}`}</span>
            <div className="flex gap-1">
              <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" disabled={(page + 1) * PAGE >= rows.length} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
