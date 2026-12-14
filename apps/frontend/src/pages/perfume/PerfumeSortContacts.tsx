/**
 * L.152 / L.152c — Sort contacts (owner 12-12-2026 13:50 + 14:11 CT; 14:27 CT "they are not clickable, i click and it does not look like
 * your design"). Built as the approved mockup: the queue on the left (click a contact to open it; tick several for bulk), the decision on
 * the right — 1 Who is this (a person / works at a company), 2 Company (search, or create; or a person like Amine at B&S) + Title,
 * 3 Role — then Approve / Skip for now / Not relevant. Approve opens the next one. Nothing is deleted: Not relevant → Deleted (Put back).
 */
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "../../components/Toast";
import { ListErrorState } from "../../components/ListErrorState";
import { userFacingApiError } from "../../lib/api-error-message";
import { applyPerfumeSort, getCompanyDuplicates, getPerfumeContact, getPerfumeSortQueue, listPerfumeContacts, mergeSortDuplicate, movePersonCompany, type CompanyDupPair, type PerfumeSortApply, type PerfumeSortRow } from "../../api/perfume";
import { AssignAsFields, type AssignAs } from "./PerfumeAssignCompany";
import { ResearchStrip } from "./PerfumeResearchQueue";
import { ParityTable } from "../../components/parity/ParityTable";

type Role = "customer" | "vendor" | "both";
/** L.179 (owner 12-13 13:35 CT "add one more role, trader … approve as customer"): Trader = a customer whose type is Trader. */
type Choice = Role | "trader";
const apiRole = (c: Choice): Role => (c === "trader" ? "customer" : c);
const typeOf = (c: Choice) => (c === "trader" ? { customer_type: "Trader" } : {});
type Who = "person" | "company";
type Target = { kind: "company"; id: string | null; name: string } | null;
/** L.156 (owner 14:59 CT): the contact person at that company is its own box — an existing person or a new name. */
type Contact = { mode: "none" } | { mode: "existing"; id: string; name: string } | { mode: "new"; name: string };
type Filter = "all" | "phone" | "email" | "leaked" | "research" | "not_relevant";
type Src = "phone" | "email" | "leaked" | "research";
type SortKey = "name" | "company" | "country" | "source" | "suggestion";
const SORT_LABEL: Record<SortKey, string> = { name: "Name", company: "Company", country: "Country", source: "Came from", suggestion: "Suggestion" };
/** ROUND 167.1 D3 (owner 16:38 CT): the same table toolbar as All contacts — gear with rows per page, pager, print, export. */
export const SORT_PAGE_SIZES = [25, 50, 100, 250, 500];
export const SORT_TABLE_KEY = "perfume-sort-contacts-v2";
const PAGE_SIZE_KEY = `${SORT_TABLE_KEY}:page-size`;
const savedPageSize = (): number => { try { const n = Number(window.localStorage.getItem(PAGE_SIZE_KEY)); return SORT_PAGE_SIZES.includes(n) ? n : 100; } catch { return 100; } };
const keyOf = (r: PerfumeSortRow) => `${r.kind}:${r.id}`;
const itemOf = (r: PerfumeSortRow) => ({ kind: r.kind, id: r.id });
const fmt = (n: number | undefined) => (n ?? 0).toLocaleString("en-US");
const input = "h-[38px] w-full rounded-md border border-[#C6D1DC] px-[10px] text-xs text-[#14314F]";
const pill = (on: boolean) => `h-[44px] rounded-md px-[18px] text-xs ${on ? "border-2 border-[#1F4E8C] bg-[#EEF4FB] font-semibold" : "border border-[#C6D1DC] bg-white"} text-[#14314F]`;

function suggestionLine(r: PerfumeSortRow): { text: string; cls: string } {
  const s = r.suggestion;
  if (s.kind === "not_relevant") return { text: `Suggestion: not relevant — ${s.reason}`, cls: "text-[#8A1F1F]" };
  if (s.kind === "individual") return { text: `Suggestion: individual ${s.role}${s.role === "vendor" ? " — " + s.reason : ""}`, cls: "text-[#1F6B3A]" };
  const dup = s.possible_duplicate ? ` — possible duplicate: "${s.possible_duplicate.company_name}"` : "";
  return { text: `Suggestion: ${s.company_id ? "" : "new company "}"${s.company_name}" (${s.role})${dup}`, cls: "text-[#1F4E8C]" };
}
/** What the decision panel starts with for one row: the app's suggestion. */
function preset(r: PerfumeSortRow): { who: Who; target: Target; role: Role } {
  const s = r.suggestion;
  if (s.kind === "company") return { who: "company", target: { kind: "company", id: s.company_id, name: s.company_name }, role: s.role };
  return { who: "person", target: null, role: s.kind === "individual" ? s.role : "customer" };
}
function acceptCall(rows: PerfumeSortRow[]): PerfumeSortApply {
  const s = rows[0]!.suggestion; const items = rows.map(itemOf);
  if (s.kind === "not_relevant") return { action: "not_relevant", items, reason: `Sort contacts: ${s.reason}` };
  if (s.kind === "individual") return { action: "approve", items, role: s.role, individual: true };
  return s.company_id ? { action: "approve", items, role: s.role, company_id: s.company_id } : { action: "approve", items, role: s.role, new_company: s.company_name };
}
const groupKey = (r: PerfumeSortRow) => { const s = r.suggestion; return s.kind === "company" ? `c:${s.company_id ?? s.company_name.toLowerCase()}:${s.role}` : s.kind; };
const hasSource = (r: PerfumeSortRow, f: Filter | Src) => r.sources.some((s) => s.toLowerCase().includes(f === "email" ? "email" : f));
/** The four places every lead comes from, in the owner's words (14:30 CT): Cel contacts, Emails, Leaked, Research. */
const SOURCE_LABEL: Record<string, { label: string; cls: string }> = {
  phone: { label: "Cel contacts", cls: "bg-[#E8F3EC] text-[#1F6B3A]" }, "tio email": { label: "Email", cls: "bg-[#EEF4FB] text-[#1F4E8C]" },
  leaked: { label: "Leaked", cls: "bg-[#FFF4E5] text-[#8A4208]" }, research: { label: "Research", cls: "bg-[#F1ECF8] text-[#5B3A8A]" },
  linkedin: { label: "LinkedIn", cls: "bg-[#E8F0FA] text-[#0A4A8F]" }, excel: { label: "Excel", cls: "bg-[#EEF2F6] text-[#3D4F63]" },
};
function SourceBadges({ r }: { r: PerfumeSortRow }) {
  return <span className="flex shrink-0 flex-wrap justify-end gap-1">{r.sources.map((s) => { const m = SOURCE_LABEL[s.toLowerCase()] ?? { label: s, cls: "bg-[#EEF2F6] text-[#3D4F63]" };
    return <span key={s} className={`rounded px-[6px] py-[1px] text-section-header font-semibold ${m.cls}`}>{m.label}</span>; })}</span>;
}

function CompanySearch({ target, setTarget }: { target: Target; setTarget: (t: Target) => void }) {
  const [text, setText] = useState(""); const [deb, setDeb] = useState("");
  useEffect(() => { const t = setTimeout(() => setDeb(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const cos = useQuery({ queryKey: ["perfume", "sort-company-search", deb], queryFn: () => listPerfumeContacts({ q: deb, stage: "all", limit: 8 }), enabled: deb.length >= 2 });
  const companies = (cos.data?.rows ?? []).filter((c) => !c.name.includes("@"));
  return (
    <div className="flex flex-col gap-1" data-testid="perfume-sort-target">
      {target ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-[#1F4E8C] bg-[#EEF4FB] px-3 py-2 text-xs font-semibold text-[#14314F]" data-testid="perfume-sort-target-picked">
          {target.id ? `Company: ${target.name}` : `New company: ${target.name}`}
          <button type="button" className="text-xs font-normal text-[#8A1F1F] underline" onClick={() => setTarget(null)} data-testid="perfume-sort-target-clear">change</button>
        </div>
      ) : null}
      <input type="search" className={input} placeholder="Type to search companies, or a new company name" value={text}
        onChange={(e) => setText(e.target.value)} aria-label="Search company" data-testid="perfume-sort-target-q" />
      {deb.length >= 2 ? (
        <div className="max-h-[220px] overflow-auto rounded-md border border-[#D8E0E8] bg-white text-xs" data-testid="perfume-sort-target-results">
          {companies.map((c) => (
            <button key={c.id} type="button" className="block w-full px-3 py-2 text-left hover:bg-[#EEF4FB]" data-testid={`perfume-sort-target-co-${c.id}`}
              onClick={() => { setTarget({ kind: "company", id: c.id, name: c.name }); setText(""); }}>
              <span className="font-semibold">{c.name}</span> <span className="text-xs text-[#5B6B7E]">{[c.role, c.city, c.country].filter(Boolean).join(" · ")}</span>
            </button>
          ))}
          <button type="button" className="block w-full border-t border-[#E3E9EF] px-3 py-2 text-left font-semibold text-[#1F4E8C] hover:bg-[#EEF4FB]"
            onClick={() => { setTarget({ kind: "company", id: null, name: deb }); setText(""); }} data-testid="perfume-sort-target-create">
            {`+ Create company "${deb}"`}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** L.155 (owner 14:51 CT "you did not get company info … the telephone numbers, website etc."): the picked company's file, at a glance. */
function CompanyInfo({ id }: { id: string }) {
  const q = useQuery({ queryKey: ["perfume", "contact", id], queryFn: () => getPerfumeContact(id), staleTime: 60_000 });
  if (!q.data?.company) return <div className="text-xs text-[#5B6B7E]">{q.isLoading ? "Loading the company…" : ""}</div>;
  const co = q.data.company as Record<string, unknown>;
  const str = (k: string) => (typeof co[k] === "string" && (co[k] as string).trim() ? (co[k] as string) : null);
  const address = [str("address"), str("city"), str("state"), str("zip"), str("country")].filter(Boolean).join(", ");
  const field = (label: string, v: string | null, href?: string | null) => (
    <div><div className="text-section-header font-semibold uppercase tracking-wide text-[#5B6B7E]">{label}</div>
      <div className="text-xs">{v ? (href ? <a href={href} target="_blank" rel="noreferrer">{v}</a> : v) : <span className="text-[#8A4208]">not found yet</span>}</div></div>
  );
  const web = str("website");
  return (
    <div className="grid grid-cols-1 gap-2 rounded-md border border-[#D8E0E8] bg-white p-3 sm:grid-cols-2" data-testid="perfume-sort-company-info">
      {field("Phone", str("phone") ?? str("phone_intl"))}
      {field("Website", web, web ? (web.startsWith("http") ? web : `https://${web}`) : null)}
      {field("Address", address || null)}
      {field("Role · status", [str("role"), co["approved_at"] ? "approved" : "lead", co["is_individual"] ? "individual" : null].filter(Boolean).join(" · "))}
      <div className="sm:col-span-2 text-xs text-[#3D4F63]">{`People on file: ${(q.data.people ?? []).map((p) => p.name ?? p.email).filter(Boolean).slice(0, 6).join(", ") || "none"}${(q.data.people ?? []).length > 6 ? ` +${q.data.people.length - 6}` : ""}`}</div>
    </div>
  );
}

/** The contact person at the picked company (owner 14:59 CT "assign to company and create a new contact person name"). People who
 *  already hold this kind of contact (an email when assigning an email; a phone when assigning a cel contact) are left out — no confusion. */
function ContactPerson({ companyId, value, onChange, hide }: { companyId: string | null; value: Contact; onChange: (c: Contact) => void; hide: { email: boolean; phone: boolean } }) {
  const q = useQuery({ queryKey: ["perfume", "contact", companyId], queryFn: () => getPerfumeContact(companyId!), enabled: Boolean(companyId), staleTime: 60_000 });
  const people = (q.data?.people ?? []).filter((p) => (p.name ?? "").trim() && !(hide.email && p.email) && !(hide.phone && (p.phones ?? []).length));
  const sel = value.mode === "existing" ? value.id : value.mode === "new" ? "__new" : "";
  return (
    <div className="flex flex-col gap-2" data-testid="perfume-sort-person">
      <label className="flex flex-col gap-1 text-xs font-semibold text-[#3D4F63]">Contact person
        <select className={input} value={sel} data-testid="perfume-sort-person-select"
          onChange={(e) => { const v = e.target.value; if (!v) onChange({ mode: "none" }); else if (v === "__new") onChange({ mode: "new", name: "" });
            else { const p = people.find((x) => x.id === v); onChange({ mode: "existing", id: v, name: p?.name ?? "" }); } }}>
          <option value="">— no specific person (the company only)</option>
          <option value="__new">+ New contact person…</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {value.mode === "new" ? (
        <input className={input} placeholder="Contact person's name (e.g. Contabilidad, or the person's name)" value={value.name} autoFocus
          onChange={(e) => onChange({ mode: "new", name: e.target.value })} aria-label="New contact person name" data-testid="perfume-sort-person-new" />
      ) : null}
    </div>
  );
}

/** A filter that drops down (owner 14:59 CT "should be drop down, not showing all, it looks messy and tight"); tick several. */
function MultiSelect({ id, label, options, value, onChange }: { id: string; label: string; options: Array<{ value: string; label: string; n: number }>;
  value: Set<string>; onChange: (v: Set<string>) => void }) {
  const [open, setOpen] = useState(false);
  const summary = value.size === 0 ? "All" : value.size === 1 ? options.find((o) => value.has(o.value))?.label ?? "1" : `${value.size} picked`;
  return (
    <div className="relative" data-testid={`perfume-sort-dd-${id}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} data-testid={`perfume-sort-dd-${id}-btn`}
        className={`flex h-[34px] items-center gap-2 rounded-md border px-3 text-xs ${value.size ? "border-[#1F4E8C] bg-[#EEF4FB] font-semibold" : "border-[#C6D1DC] bg-white"} text-[#14314F]`}>
        {`${label}: ${summary}`} <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className="absolute left-0 top-[38px] z-20 max-h-[320px] w-[260px] overflow-auto rounded-md border border-[#C6D1DC] bg-white p-2 shadow-lg">
          {options.map((o) => (
            <label key={o.value} className="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-[6px] text-xs hover:bg-[#EEF4FB]">
              <span className="flex items-center gap-2"><input type="checkbox" checked={value.has(o.value)} data-testid={`perfume-sort-filter-${o.value}`}
                onChange={() => { const n = new Set(value); if (n.has(o.value)) n.delete(o.value); else n.add(o.value); onChange(n); }} />{o.label}</span>
              <span className="text-[#5B6B7E]">{fmt(o.n)}</span>
            </label>
          ))}
          <div className="mt-1 flex justify-between border-t border-[#E3E9EF] pt-2 text-xs">
            <button type="button" className="text-[#8A1F1F] underline" onClick={() => onChange(new Set())}>Clear</button>
            <button type="button" className="font-semibold text-[#1F4E8C]" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 106.3(b): duplicate warning bar with Merge button — only shown when suggestion carries possible_duplicate. */
function DuplicateMergeBar({ keep, dup, onMerged }: { keep: string; dup: { company_id: string; company_name: string }; onMerged: () => void }) {
  const { pushToast } = useToast();
  const [busy, setBusy] = useState(false);
  const merge = async () => {
    setBusy(true);
    try {
      await mergeSortDuplicate(keep, dup.company_id);
      pushToast(`Merged "${dup.company_name}" into this company.`, "success");
      onMerged();
    } catch (e) {
      pushToast(userFacingApiError(e, "not merged"), "error");
    } finally { setBusy(false); }
  };
  return (
    <div className="flex items-center gap-3 rounded-md border border-[#D97706] bg-[#FFFBEB] px-3 py-2 text-xs font-semibold text-[#92400E]" data-testid="perfume-sort-dup-bar">
      <span>Possible duplicate: &ldquo;{dup.company_name}&rdquo;</span>
      <button type="button" disabled={busy} onClick={() => void merge()}
        className="ml-auto rounded bg-[#D97706] px-3 py-1 text-white hover:bg-[#B45309] disabled:opacity-50"
        data-testid="perfume-sort-dup-merge">
        {busy ? "Merging…" : "Merge duplicate"}
      </button>
    </div>
  );
}

/**
 * L.110.2 — persons saved as companies: each pair has a "Move" button that calls move-person,
 * merging the person-company into the real company and archiving it.
 * Sister companies (related_companies) are shown as informational only — never merged automatically.
 */
function PersonAsCompanySection() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const q = useQuery({ queryKey: ["perfume", "company-duplicates"], queryFn: getCompanyDuplicates, staleTime: 60_000 });
  const [busy, setBusy] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

  if (q.isLoading || q.isError || !q.data) return null;
  const personPairs = (q.data.pairs ?? []).filter(
    (p) => p.classification === "person_as_company" && p.person_side && !dismissed.has(`${p.a.id}:${p.b.id}`)
  );
  const relatedPairs = (q.data.pairs ?? []).filter(
    (p) => p.classification === "related_companies" && !dismissed.has(`${p.a.id}:${p.b.id}`)
  );
  if (!personPairs.length && !relatedPairs.length) return null;

  const move = async (p: CompanyDupPair) => {
    const personId = p.person_side === "a" ? p.a.id : p.b.id;
    const realId   = p.person_side === "a" ? p.b.id : p.a.id;
    const personName = p.person_side === "a" ? p.a.name : p.b.name;
    const realName   = p.person_side === "a" ? p.b.name : p.a.name;
    const key = `${p.a.id}:${p.b.id}`;
    setBusy(key);
    try {
      await movePersonCompany(personId, realId);
      pushToast(`Moved "${personName}" into "${realName}"`, "success");
      setDismissed((d) => new Set([...d, key]));
      void qc.invalidateQueries({ queryKey: ["perfume", "company-duplicates"] });
      void qc.invalidateQueries({ queryKey: ["perfume", "contacts"] });
    } catch (e) {
      pushToast(userFacingApiError(e, "not moved"), "error");
    } finally { setBusy(null); }
  };

  return (
    <div className="flex flex-col gap-3" data-testid="perfume-sort-person-as-company">
      {personPairs.length > 0 && (
        <div className="rounded-lg border border-[#D97706] bg-[#FFFBEB]">
          <div className="border-b border-[#FBBF24] px-4 py-[10px]">
            <span className="text-xs font-bold text-[#92400E]">{`${personPairs.length} person${personPairs.length !== 1 ? "s" : ""} saved as a company — click Move to reassign`}</span>
          </div>
          {personPairs.map((p) => {
            const personSide = p.person_side === "a" ? p.a : p.b;
            const realSide   = p.person_side === "a" ? p.b : p.a;
            const key = `${p.a.id}:${p.b.id}`;
            return (
              <div key={key} className="flex flex-wrap items-center gap-3 border-t border-[#FEF3C7] px-4 py-3 text-xs first:border-t-0" data-testid={`perfume-sort-pac-${p.a.id}`}>
                <span className="font-semibold text-[#92400E]">{personSide.name}</span>
                <span className="text-[#5B6B7E]">→</span>
                <span className="font-semibold text-[#14314F]">{realSide.name}</span>
                {realSide.phone && <span className="text-xs text-[#5B6B7E]">{realSide.phone}</span>}
                <button type="button" disabled={busy === key}
                  className="ml-auto h-[34px] rounded-md bg-[#D97706] px-4 text-xs font-semibold text-white hover:bg-[#B45309] disabled:opacity-50"
                  onClick={() => void move(p)} data-testid={`perfume-sort-pac-move-${p.a.id}`}>
                  {busy === key ? "Moving…" : "Move person → company"}
                </button>
                <button type="button" className="text-xs text-[#5B6B7E] underline"
                  onClick={() => setDismissed((d) => new Set([...d, key]))} data-testid={`perfume-sort-pac-dismiss-${p.a.id}`}>
                  Not a person
                </button>
              </div>
            );
          })}
        </div>
      )}
      {relatedPairs.length > 0 && (
        <div className="rounded-lg border border-[#D8E0E8] bg-white">
          <div className="border-b border-[#E3E9EF] px-4 py-[10px]">
            <span className="text-xs font-bold text-[#3D4F63]">{`${relatedPairs.length} related company pair${relatedPairs.length !== 1 ? "s" : ""} — same phone, different business`}</span>
            <span className="ml-2 text-xs text-[#5B6B7E]">(sister companies — not merged automatically)</span>
          </div>
          {relatedPairs.map((p) => {
            const key = `${p.a.id}:${p.b.id}`;
            return (
              <div key={key} className="flex flex-wrap items-center gap-3 border-t border-[#F0F4F8] px-4 py-3 text-xs first:border-t-0" data-testid={`perfume-sort-related-${p.a.id}`}>
                <span className="font-semibold">{p.a.name}</span>
                <span className="text-[#5B6B7E]">↔</span>
                <span className="font-semibold">{p.b.name}</span>
                {p.a.phone && <span className="text-xs text-[#5B6B7E]">{p.a.phone}</span>}
                <button type="button" className="ml-auto text-xs text-[#5B6B7E] underline"
                  onClick={() => setDismissed((d) => new Set([...d, key]))} data-testid={`perfume-sort-related-dismiss-${p.a.id}`}>
                  Dismiss
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PerfumeSortContacts() {
  const qc = useQueryClient();
  const { pushToast } = useToast();
  const q = useQuery({ queryKey: ["perfume", "sort-queue"], queryFn: getPerfumeSortQueue, staleTime: 30_000 });
  const tot = useQuery({ queryKey: ["perfume", "sort-totals"], queryFn: () => listPerfumeContacts({ limit: 1 }), staleTime: 30_000 });
  // Owner 14:32 CT: "multiple sorter, by name or company, or country etc, being able to select varios" — every chip group is multi-select
  // (none ticked = all), and two sort levels.
  const [srcs, setSrcs] = useState<Set<string>>(new Set());
  const [sugs, setSugs] = useState<Set<string>>(new Set());
  const [ctys, setCtys] = useState<Set<string>>(new Set());
  const [sort1, setSort1] = useState<SortKey>("name");
  const [sort2, setSort2] = useState<SortKey | "">("");
  const [desc, setDesc] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [PAGE, setPageSizeState] = useState<number>(savedPageSize);
  const setPageSize = (n: number) => { setPageSizeState(n); setPage(0); try { window.localStorage.setItem(PAGE_SIZE_KEY, String(n)); } catch { /* private mode: not remembered */ } };
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<Set<string>>(new Set());
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [currentKey, setCurrentKey] = useState<string | null>(null);
  const [who, setWho] = useState<Who>("person");
  const [target, setTarget] = useState<Target>(null);
  const [contact, setContact] = useState<Contact>({ mode: "none" });
  const [role, setRole] = useState<Choice>("customer");
  const [as, setAs] = useState<AssignAs>({ title_id: null, division: null });
  const [busy, setBusy] = useState(false);

  const left = useMemo(() => (q.data?.rows ?? []).filter((r) => !done.has(keyOf(r))), [q.data, done]);
  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    const sd = s.replace(/\D/g, "");
    const val = (r: PerfumeSortRow, k: SortKey) => (k === "name" ? r.name ?? r.email ?? "" : k === "company" ? r.company ?? "" : k === "country" ? r.country ?? "~"
      : k === "source" ? (r.sources[0] ?? "") : r.suggestion.kind).toLowerCase();
    const base = left
      .filter((r) => !srcs.size || [...srcs].some((f) => hasSource(r, f as Src)))
      .filter((r) => !sugs.size || sugs.has(r.suggestion.kind))
      .filter((r) => !ctys.size || ctys.has(r.country ?? "No country"))
      .filter((r) => !s || [r.name, r.email, r.company, r.country].some((x) => (x ?? "").toLowerCase().includes(s))
        || (sd.length >= 3 && (r.phones ?? []).some((p) => p.replace(/\D/g, "").includes(sd))))
      .sort((a, b) => { const x = val(a, sort1).localeCompare(val(b, sort1)) || (sort2 ? val(a, sort2).localeCompare(val(b, sort2)) : 0); return desc ? -x : x; });
    return [...base.filter((r) => !skipped.has(keyOf(r))), ...base.filter((r) => skipped.has(keyOf(r)))];
  }, [left, srcs, sugs, ctys, sort1, sort2, desc, search, skipped]);
  const countryCounts = useMemo(() => { const m = new Map<string, number>(); for (const r of left) { const c = r.country ?? "No country"; m.set(c, (m.get(c) ?? 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]); }, [left]);
  const shown = rows.slice(page * PAGE, page * PAGE + PAGE);
  const current = rows.find((r) => keyOf(r) === currentKey) ?? rows[0] ?? null;
  const bulk = rows.filter((r) => checked.has(keyOf(r)));
  const working = bulk.length >= 2 ? bulk : current ? [current] : [];

  // Opening a contact loads the app's suggestion into the three steps.
  useEffect(() => {
    if (!current || bulk.length >= 2) return;
    const p = preset(current); setWho(p.who); setTarget(p.target); setRole(p.role); setAs({ title_id: null, division: null }); setContact({ mode: "none" });
  }, [current?.id, bulk.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const next = (ks: string[]) => { const i = rows.findIndex((r) => keyOf(r) === ks[ks.length - 1]); const n = rows.slice(i + 1).find((r) => !ks.includes(keyOf(r))); setCurrentKey(n ? keyOf(n) : null); };
  const run = async (calls: Array<{ call: PerfumeSortApply; rows: PerfumeSortRow[] }>, label: string) => {
    setBusy(true); let ok = 0; const errs: string[] = []; const ks: string[] = [];
    for (const { call, rows: rs } of calls) {
      try { await applyPerfumeSort(call); ok += rs.length; ks.push(...rs.map(keyOf)); }
      catch (e) { errs.push(userFacingApiError(e, "not saved")); }
    }
    next(ks); setDone((d) => new Set([...d, ...ks])); setChecked(new Set()); setBusy(false);
    pushToast(errs.length ? `${label}: ${ok} saved, ${errs.length} not — ${errs[0]}` : `${label}: ${ok} saved`, errs.length ? "error" : "success");
    void qc.invalidateQueries({ queryKey: ["perfume", "contacts"] }); void tot.refetch();
  };
  const approve = () => {
    if (!working.length) return;
    const items = working.map(itemOf);
    let call: PerfumeSortApply | null = null;
    const ro = { role: apiRole(role), ...typeOf(role) };
    if (who === "person") call = { action: "approve", items, ...ro, individual: true };
    else if (target && contact.mode === "existing") call = { action: "approve", items, ...ro, person_id: contact.id, title_id: as.title_id };
    else if (target) {
      const personName = contact.mode === "new" ? contact.name.trim() : "";
      if (contact.mode === "new" && !personName) { pushToast("Type the contact person's name", "error"); return; }
      call = { action: "approve", items, ...ro, ...(target.id ? { company_id: target.id } : { new_company: target.name }), title_id: as.title_id,
        ...(personName ? { person_name: personName } : {}) };
    }
    if (!call) { pushToast("Pick the company (step 2) first", "error"); return; }
    void run([{ call, rows: working }], "Approved");
  };
  // L.159: link a phone contact and a person that are the same human — the phone goes onto the person (never offered again).
  const linkMatch = async (m: NonNullable<PerfumeSortRow["matches"]>[number]) => {
    if (!current) return;
    const card = current.kind === "phone_card" ? current.id : m.id;
    const person = current.kind === "person" ? current.id : m.id;
    const r: Role = current.role === "vendor" || current.role === "both" ? current.role : apiRole(role);
    setBusy(true);
    try {
      await applyPerfumeSort({ action: "approve", items: [{ kind: "phone_card", id: card }], role: r, person_id: person });
      setDone((d) => new Set([...d, `phone_card:${card}`]));
      if (current.kind === "phone_card") next([keyOf(current)]);
      pushToast(`Linked: ${m.name ?? "phone contact"} → ${current.name ?? current.email ?? "person"}`, "success");
    } catch (e) { pushToast(userFacingApiError(e, "not linked"), "error"); }
    finally { setBusy(false); }
  };
  const acceptSuggestions = () => {
    const groups = new Map<string, PerfumeSortRow[]>();
    for (const r of working) { const k = groupKey(r); groups.set(k, [...(groups.get(k) ?? []), r]); }
    void run([...groups.values()].map((g) => ({ call: acceptCall(g), rows: g })), "Accepted");
  };
  const notRelevant = () => working.length && void run([{ call: { action: "not_relevant", items: working.map(itemOf), reason: "Sort contacts: not relevant" }, rows: working }], "Set aside");
  const skip = () => { if (!current) return; setSkipped((s) => new Set([...s, keyOf(current)])); next([keyOf(current)]); };
  const toggle = (k: string) => setChecked((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const allShown = shown.length > 0 && shown.every((r) => checked.has(keyOf(r)));

  if (q.isError) return <ListErrorState title="Couldn't load the contacts to sort" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const counts = tot.data?.counts;
  const reset = () => { setPage(0); setChecked(new Set()); setCurrentKey(null); };
  const box = (label: string, n: number | undefined, sub: string, strong = false) => (
    <div className={`flex flex-col gap-1 rounded-lg bg-white px-4 py-[14px] ${strong ? "border-2 border-[#1F4E8C]" : "border border-[#D8E0E8]"}`}>
      <div className={`text-xs font-semibold ${strong ? "text-[#1F4E8C]" : "text-[#3D4F63]"}`}>{label}</div>
      <div className="text-page-title text-[#14314F]">{fmt(n)}</div>
      <div className="text-xs text-[#5B6B7E]">{sub}</div>
    </div>
  );
  const head = working.length >= 2 ? `${working.length} selected` : current ? (current.name ?? current.email ?? current.company ?? (current.phones ?? [])[0] ?? "Contact") : "";

  return (
    <div className="flex flex-col gap-4 bg-[#F4F6F9] p-1 text-[#14314F]" data-testid="perfume-sort-contacts">
      <div className="flex flex-col gap-1">
        <h2 className="m-0 text-page-title">Sort contacts</h2>
        <div className="text-xs text-[#3D4F63]">One record at a time: who is it, which company, what role — then approve.</div>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {box("To sort", left.length, "not approved yet", true)}
        {box("Customers", counts?.approved_customers, "approved · businesses and individuals")}
        {box("Vendors", counts?.approved_vendors, "approved")}
        {box("Not relevant", counts?.deleted, "set aside · can be put back")}
      </div>

      {/* ROUND 144.1: the research review lists open from here — Leads opens on this screen, and the Leads home that carried the strip is in no menu. */}
      <ResearchStrip />

      <PersonAsCompanySection />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" data-testid="perfume-sort-layout">
        <div className="flex min-w-0 flex-col rounded-lg border border-[#D8E0E8] bg-white">
          <div className="flex flex-col gap-[10px] border-b border-[#E3E9EF] p-3">
            <label className="flex flex-col gap-1 text-xs font-semibold text-[#3D4F63]">Search
              <input type="search" className={input} placeholder="Name, email, phone or company" value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(0); setCurrentKey(null); }} data-testid="perfume-sort-search" />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <MultiSelect id="came" label="Came from" value={srcs} onChange={(v) => { setSrcs(v); reset(); }} options={[
                { value: "phone", label: "Cel contacts", n: left.filter((r) => hasSource(r, "phone")).length },
                { value: "email", label: "Emails", n: left.filter((r) => hasSource(r, "email")).length },
                { value: "leaked", label: "Leaked", n: left.filter((r) => hasSource(r, "leaked")).length },
                { value: "research", label: "Research", n: left.filter((r) => hasSource(r, "research")).length },
                { value: "linkedin", label: "LinkedIn", n: left.filter((r) => hasSource(r, "linkedin" as Src)).length }]} />
              <MultiSelect id="sug" label="Suggestion" value={sugs} onChange={(v) => { setSugs(v); reset(); }} options={[
                { value: "company", label: "Company", n: left.filter((r) => r.suggestion.kind === "company").length },
                { value: "individual", label: "Individual", n: left.filter((r) => r.suggestion.kind === "individual").length },
                { value: "not_relevant", label: "Not relevant", n: left.filter((r) => r.suggestion.kind === "not_relevant").length }]} />
              <MultiSelect id="country" label="Country" value={ctys} onChange={(v) => { setCtys(v); reset(); }}
                options={countryCounts.map(([c, n]) => ({ value: c, label: c, n }))} />
              {srcs.size || sugs.size || ctys.size ? <button type="button" className="text-xs text-[#8A1F1F] underline" onClick={() => { setSrcs(new Set()); setSugs(new Set()); setCtys(new Set()); reset(); }} data-testid="perfume-sort-clear">Clear filters</button> : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#3D4F63]">
              Sort by
              <select className="h-[32px] rounded-md border border-[#C6D1DC] px-2" value={sort1} onChange={(e) => { setSort1(e.target.value as SortKey); reset(); }} aria-label="Sort by" data-testid="perfume-sort-sort1">
                {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
              </select>
              then
              <select className="h-[32px] rounded-md border border-[#C6D1DC] px-2" value={sort2} onChange={(e) => { setSort2(e.target.value as SortKey | ""); reset(); }} aria-label="Then by" data-testid="perfume-sort-sort2">
                <option value="">—</option>
                {(Object.keys(SORT_LABEL) as SortKey[]).filter((k) => k !== sort1).map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
              </select>
              <button type="button" className="h-[32px] rounded-md border border-[#C6D1DC] bg-white px-2" onClick={() => { setDesc((d) => !d); reset(); }} data-testid="perfume-sort-dir">{desc ? "Z → A" : "A → Z"}</button>
            </div>
            <label className="flex items-center gap-2 text-xs text-[#3D4F63]">
              <input type="checkbox" checked={allShown} data-testid="perfume-sort-select-page"
                onChange={() => setChecked((s) => { const n = new Set(s); for (const r of shown) { if (allShown) n.delete(keyOf(r)); else n.add(keyOf(r)); } return n; })} />
              {`Tick all ${fmt(shown.length)} on this page (to do many at once)`}
            </label>
          </div>
          {q.isLoading ? <div className="p-4 text-xs text-[#5B6B7E]">Loading…</div> : (
            <div className="flex flex-col" data-testid="perfume-sort-table">
              <ParityTable<PerfumeSortRow> selectable selectedKeys={[...checked]} onSelectionChange={(keys) => setChecked(new Set(keys))}
                rows={rows} rowKey={keyOf} storageKey={SORT_TABLE_KEY} tableTestId="perfume-sort-parity" gearButtonTestId="perfume-sort-gear"
                exportFilename="Sort contacts" exportExcel suppressToolbarSearch
                pageSizeOptions={SORT_PAGE_SIZES} pageSize={PAGE} onPageSizeChange={setPageSize}
                page={page + 1} onPageChange={(p) => setPage(Math.max(0, p - 1))}
                sortMode="external" sortKey={sort1} sortDirection={desc ? "desc" : "asc"}
                onSortChange={(k, d) => { if (k in SORT_LABEL) { setSort1(k as SortKey); setDesc(d === "desc"); reset(); } }}
                rowTestId={(r) => `perfume-sort-row-${r.id}`}
                rowClassName={(r) => (current && keyOf(current) === keyOf(r) ? "border-l-4 border-l-[#1F4E8C] bg-[#EEF4FB]" : checked.has(keyOf(r)) ? "bg-[#F7F9FB]" : "")}
                emptyText="Nothing left to sort."
                columns={[
                  { key: "name", label: "Contact", sortable: true, className: "text-left", cellClass: "text-left",
                    exportValue: (r) => r.name ?? r.email ?? r.company ?? (r.phones ?? [])[0] ?? "",
                    render: (r) => { const k = keyOf(r); const s = suggestionLine(r); return (
                      <span className="flex items-start gap-2">
                        <input type="checkbox" className="mt-1" aria-label={`Tick ${r.name ?? r.email ?? "contact"}`} checked={checked.has(k)} onChange={() => toggle(k)} data-testid={`perfume-sort-tick-${r.id}`} />
                        <button type="button" className="flex min-w-0 flex-1 flex-col gap-[3px] text-left" onClick={() => { setChecked(new Set()); setCurrentKey(k); }} data-testid={`perfume-sort-open-${r.id}`}>
                          <span className="flex justify-between gap-2"><span className="truncate text-xs font-semibold">{r.name ?? r.email ?? r.company ?? (r.phones ?? [])[0] ?? "—"}</span>
                            <SourceBadges r={r} /></span>
                          <span className="truncate text-xs text-[#3D4F63]">{[r.email, (r.phones ?? [])[0], r.company && r.company !== r.name ? `on ${r.company}` : null, r.country].filter(Boolean).join(" · ")}</span>
                          <span className={`text-xs font-semibold ${s.cls}`}>{s.text}</span>
                        </button>
                      </span>
                    ); } },
                  { key: "company", label: "Company", sortable: true, render: (r) => r.company ?? "—", exportValue: (r) => r.company ?? "" },
                  { key: "country", label: "Country", sortable: true, render: (r) => r.country ?? "—", exportValue: (r) => r.country ?? "" },
                  { key: "source", label: "Came from", sortable: true, render: (r) => r.sources.map((x) => SOURCE_LABEL[x.toLowerCase()]?.label ?? x).join(", "),
                    exportValue: (r) => r.sources.map((x) => SOURCE_LABEL[x.toLowerCase()]?.label ?? x).join(", ") },
                  { key: "suggestion", label: "Suggestion", sortable: true, render: (r) => suggestionLine(r).text, exportValue: (r) => suggestionLine(r).text },
                ]}
              />
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-[18px] rounded-lg border border-[#D8E0E8] bg-white p-5 lg:sticky lg:top-4 lg:self-start" data-testid="perfume-sort-panel">
          {!working.length ? <div className="text-xs text-[#5B6B7E]">Nothing left to sort here.</div> : (<>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="m-0 text-page-title" data-testid="perfume-sort-current">{head}</h3>
              <div className="text-xs text-[#5B6B7E]">{working.length >= 2 ? "Bulk: the same choice for every ticked contact" : `Came from: ${(current?.sources ?? []).map((x) => SOURCE_LABEL[x.toLowerCase()]?.label ?? x).join(", ") || "—"}`}</div>
            </div>
            {working.length === 1 && current ? <div className={`text-xs font-semibold ${suggestionLine(current).cls}`}>{`${suggestionLine(current).text} — ${current.suggestion.reason}`}</div> : null}
            {working.length === 1 && current?.suggestion.kind === "company" && current.suggestion.possible_duplicate ? (
              <DuplicateMergeBar keep={current.suggestion.company_id!} dup={current.suggestion.possible_duplicate} onMerged={() => qc.invalidateQueries({ queryKey: ["perfume-sort-queue"] })} />
            ) : null}

            <div className="flex flex-col gap-2">
              <div className="text-xs font-bold">1 · Who is this?</div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={pill(who === "person")} onClick={() => setWho("person")} data-testid="perfume-sort-who-person">A person (no company)</button>
                <button type="button" className={pill(who === "company")} onClick={() => setWho("company")} data-testid="perfume-sort-who-company">Works at a company</button>
              </div>
            </div>

            {who === "company" ? (
              <div className="flex flex-col gap-2 rounded-md border border-dashed border-[#C6D1DC] bg-[#F7F9FB] p-3">
                <div className="text-xs font-bold">2 · Company</div>
                <CompanySearch target={target} setTarget={(t) => { setTarget(t); setContact({ mode: "none" }); }} />
                {target?.id ? <CompanyInfo id={target.id} /> : null}
                {target ? <ContactPerson companyId={target.id} value={contact} onChange={setContact}
                  hide={{ email: working.some((r) => r.kind === "person" && !!r.email), phone: working.some((r) => r.kind === "phone_card") }} /> : null}
                {target ? <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#3D4F63]">Title <AssignAsFields value={as} onChange={setAs} testId="perfume-sort-as" /></div> : null}
              </div>
            ) : null}

            <div className="flex flex-col gap-2">
              <div className="text-xs font-bold">{who === "company" ? "3 · Role" : "2 · Role"}</div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Role">
                {(["customer", "vendor", "both", "trader"] as const).map((r) => (
                  <button key={r} type="button" className={`${pill(role === r)} capitalize`} onClick={() => setRole(r)} aria-pressed={role === r} data-testid={`perfume-sort-role-${r}`}>{r}</button>
                ))}
              </div>
            </div>

            {working.length === 1 && current && (current.matches ?? []).length ? (
              <div className="flex flex-col gap-2 rounded-md border border-[#1F6B3A] bg-[#F3FAF5] p-3" data-testid="perfume-sort-matches">
                <div className="text-xs font-bold text-[#1F6B3A]">{current.kind === "person" ? "Same person in your phone contacts?" : "Same person already on file?"}</div>
                {(current.matches ?? []).filter((m) => !done.has(`${m.kind}:${m.id}`)).map((m) => (
                  <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span><span className="font-semibold">{m.name ?? "—"}</span> <span className="text-xs text-[#3D4F63]">{m.detail}</span> <span className="text-xs text-[#5B6B7E]">({m.why})</span></span>
                    <button type="button" disabled={busy} data-testid={`perfume-sort-link-${m.id}`}
                      className="h-[36px] rounded-md border border-[#1F6B3A] bg-white px-3 text-xs font-semibold text-[#1F6B3A]"
                      onClick={() => void linkMatch(m)}>{current.kind === "person" ? "Add its phone to this person" : "This is that person"}</button>
                  </div>
                ))}
              </div>
            ) : null}

            {working.length === 1 && current ? (
              <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                <div><div className="text-xs font-semibold text-[#3D4F63]">Email</div><div>{current.email ?? "—"}</div></div>
                <div><div className="text-xs font-semibold text-[#3D4F63]">Phone</div><div>{(current.phones ?? []).join(", ") || "—"}</div></div>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2 border-t border-[#E3E9EF] pt-4">
              <button type="button" disabled={busy} onClick={approve} data-testid="perfume-sort-save"
                className="h-[46px] rounded-md bg-[#1F4E8C] px-[22px] text-xs font-bold text-white disabled:opacity-50">
                {`Approve ${working.length >= 2 ? fmt(working.length) + " " : ""}as ${role}`}
              </button>
              {working.length >= 2 ? (
                <button type="button" disabled={busy} onClick={acceptSuggestions} data-testid="perfume-sort-accept"
                  className="h-[46px] rounded-md border border-[#1F6B3A] bg-white px-[18px] text-xs font-semibold text-[#1F6B3A]">Accept each one's suggestion</button>
              ) : (
                <button type="button" disabled={busy} onClick={skip} data-testid="perfume-sort-skip"
                  className="h-[46px] rounded-md border border-[#C6D1DC] bg-white px-[18px] text-xs">Skip for now</button>
              )}
              <button type="button" disabled={busy} onClick={notRelevant} data-testid="perfume-sort-notrelevant"
                className="h-[46px] rounded-md border border-[#E6C9C9] bg-white px-[18px] text-xs text-[#8A1F1F]">Not relevant</button>
            </div>
            <div className="text-xs text-[#5B6B7E]">Approve moves it to Customers / Vendors and opens the next one. Nothing is ever deleted: "Not relevant" can be put back.</div>
          </>)}
        </div>
      </div>
    </div>
  );
}
