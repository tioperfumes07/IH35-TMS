/**
 * TIO Perfumes · Contacts · Duplicate recommendations — owner 2026-11-27 17:17 CT: "AN AUTOMATICATE DUPLICATE DETECTOR ENGINE AND
 * RECOMENDATIONS … AND WE JSUT CONFIRM". The engine (backend duplicate-detector.service.ts) runs after every import / merge and when this
 * opens; each pair shows both companies side by side, why they look the same, and which one stays (switchable). Confirm merges (the other
 * becomes a location); Not a duplicate is remembered and never suggested again.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { ParityTable } from "../../components/parity/ParityTable";
import { useToast } from "../../components/Toast";
import { ListErrorState } from "../../components/ListErrorState";
import { userFacingApiError } from "../../lib/api-error-message";
import { confirmPerfumeDuplicates, dismissPerfumeDuplicates, getPerfumeDupRecommendations, linkPerfumeDuplicatesAsSisters, type PerfumeDupCard, type PerfumeDupRec } from "../../api/perfume";
import { PerfumeMergesToday, PerfumeSisterProposals } from "./PerfumeCompanyRelations";
import { tr } from "./perfumeI18n";
import { MultiSelectDropdown } from "../../components/forms/MultiSelectDropdown";
import { ctl, DocLink, usDate } from "./perfumeDocParts";
import { useSearchParams } from "react-router-dom";
import { SelectCombobox } from "../../components/Combobox";

/** Owner 2026-11-28 13:57 CT: a company opened from Customers stays in Customers (its profile page), never sent to All leads. */
function HereTab() { const [p] = useSearchParams(); return p.get("tab") ?? "contacts"; }

const REASON: Record<string, string> = { same_name: "Same name", similar_name: "Similar name", same_phone: "Same phone", same_domain: "Same website / e-mail domain", same_address: "Same address",
  same_contact_email: "Same contact e-mail", same_contact_similar_domain: "Same contact, near-same domain", same_core_name: "Same name without notes / alias", same_brand_initials: "Same brand initials (vendors)",
  same_contact_name: "Same person (a phone contact made its own company)", same_contact_phone: "Same contact phone", same_brand: "Same brand (initials / branch domain)" };
const where = (c: PerfumeDupCard) => [c.city, c.state].filter(Boolean).join(", ");
const Side = ({ c, stays }: { c: PerfumeDupCard; stays: boolean }) => (
  <div className={stays ? "font-semibold" : ""}>
    <DocLink tab={HereTab()} id={c.id}>{c.name}</DocLink>
    <div className="text-section-header font-normal text-[#64748B]">{[c.role, where(c), c.phone, c.domain, c.people ? `${c.people} people` : null].filter(Boolean).join(" · ") || "—"}</div>
  </div>
);

export function PerfumeDupRecommendations({ onDone }: { onDone: () => void }) {
  const { pushToast } = useToast();
  const q = useQuery({ queryKey: ["perfume", "dup-recs"], queryFn: getPerfumeDupRecommendations });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [keep, setKeep] = useState<Record<string, "a" | "b">>({});
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string[]>([]);
  const [find, setFind] = useState("");
  const all = q.data?.rows ?? [];
  // Owner 18:21 CT: narrow to one kind of match (e.g. "Same contact e-mail") or a name, then select all on the page and merge.
  const rows = all.filter((r) => (!why.length || r.reasons.some((x) => why.includes(x)))
    && (!find.trim() || `${r.a.name} ${r.b.name}`.toLowerCase().includes(find.trim().toLowerCase())));
  const whyOpts = Object.entries(all.reduce<Record<string, number>>((m, r) => { for (const x of r.reasons) m[x] = (m[x] ?? 0) + 1; return m; }, {}))
    .map(([k, n]) => ({ value: k, label: `${REASON[k] ?? k} (${n.toLocaleString("en-US")})` }));
  const ids = useMemo(() => rows.filter((r) => picked.has(r.id)).map((r) => r.id), [rows, picked]);
  const act = async (kind: "confirm" | "dismiss" | "sister") => {
    setBusy(true);
    try {
      if (kind === "sister") { const r = await linkPerfumeDuplicatesAsSisters(ids); pushToast(`${r.linked} linked as sister companies — both stay, never suggested as duplicates again`, "success"); }
      else if (kind === "confirm") { const r = await confirmPerfumeDuplicates(ids, keep); pushToast(`${r.merged} merged — one company each, the other kept as its location`, "success"); }
      else { const r = await dismissPerfumeDuplicates(ids); pushToast(`${r.dismissed} marked "not a duplicate" — never suggested again`, "success"); }
      setPicked(new Set()); await q.refetch(); onDone();
    } catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); } finally { setBusy(false); }
  };
  // Owner 2026-11-28 17:17 CT: review one pair at a time — both companies side by side, pick which stays, Merge / Not the same / Skip.
  const [oneByOne, setOneByOne] = useState(true);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const queue = rows.filter((r) => !skipped.has(r.id));
  const cur = queue[0] ?? null;
  const decideOne = async (kind: "confirm" | "dismiss" | "sister") => {
    if (!cur) return;
    setBusy(true);
    try {
      if (kind === "sister") { await linkPerfumeDuplicatesAsSisters([cur.id]); pushToast(`${cur.a.name} / ${cur.b.name}: linked as sister companies — both stay`, "success"); }
      else if (kind === "confirm") { await confirmPerfumeDuplicates([cur.id], { [cur.id]: keep[cur.id] ?? cur.keep }); pushToast(`Merged — ${(keep[cur.id] ?? cur.keep) === "a" ? cur.a.name : cur.b.name} stays, all data kept`, "success"); }
      else { await dismissPerfumeDuplicates([cur.id]); pushToast(`${cur.a.name} / ${cur.b.name}: not the same — never suggested again`, "success"); }
      await q.refetch(); onDone();
    } catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); } finally { setBusy(false); }
  };
  if (oneByOne && !q.isError) {
    const stays = cur ? (keep[cur.id] ?? cur.keep) : "a";
    const Card = ({ c, side }: { c: PerfumeDupCard; side: "a" | "b" }) => (
      <label className={`block cursor-pointer space-y-1 rounded-[3px] border p-3 ${stays === side ? "border-[#14314F] bg-[#EEF4FB]" : "border-[#D8E0E8] bg-[var(--surface-unselected)]"}`} data-testid={`perfume-duprec-one-${side}`}>
        <span className="flex items-center gap-2">
          <input type="radio" name="perfume-duprec-stays" checked={stays === side} onChange={() => cur && setKeep({ ...keep, [cur.id]: side })} aria-label={`${c.name} stays`} />
          <span className="text-card-title">{c.name}</span>{stays === side ? <span className="text-xs font-semibold text-[#14314F]">stays</span> : null}
        </span>
        <span className="block text-xs text-[#334155]">{[c.role, where(c)].filter(Boolean).join(" · ") || "—"}</span>
        <span className="block text-xs text-[#334155]">{[c.phone, c.domain].filter(Boolean).join(" · ") || "no phone / website"}</span>
        <span className="block text-xs text-[#64748B]">{`${c.people ?? 0} people`}</span>
        <span className="block text-xs"><DocLink tab={HereTab()} id={c.id}>Open profile</DocLink></span>
      </label>
    );
    return (
      <section className="space-y-3 rounded-[3px] border border-[#D8E0E8] bg-white p-3" data-testid="perfume-dup-recs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-card-title">{`Similar names · ${(q.data?.open ?? 0).toLocaleString("en-US")} to review${skipped.size ? ` · ${skipped.size} skipped` : ""}`}</div>
          <div className="flex flex-wrap items-center gap-2">
            <input type="search" className={`${ctl} w-[220px]`} aria-label="Find a company in the pairs" placeholder="Find a company" value={find} onChange={(e) => setFind(e.target.value)} />
            <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setOneByOne(false)} data-testid="perfume-duprec-show-list">Show all as a list</Button>
          </div>
        </div>
        <PerfumeSisterProposals />
        <PerfumeMergesToday />
        {q.isLoading ? <div className="text-xs text-[#64748B]">Loading…</div> : !cur ? (
          <div className="text-xs text-[#14532D]" data-testid="perfume-duprec-done">{skipped.size ? "Only skipped pairs are left — reload to see them again." : "Nothing left to review — every company is one record."}</div>
        ) : (
          <div className="space-y-2" data-testid="perfume-duprec-one">
            <div className="text-xs text-[#475569]">{`Why: ${cur.reasons.map((x) => REASON[x] ?? x).join(" · ")} · match ${Math.round(cur.score * 100)}%. Pick the one that stays — merging keeps every person, phone, email, note and history.`}</div>
            <div className="grid gap-3 md:grid-cols-2"><Card c={cur.a} side="a" /><Card c={cur.b} side="b" /></div>
            {cur.first_action === "sister" ? <div className="text-xs text-[#92400E]" data-testid="perfume-duprec-one-sister-hint">Different names or different own e-mail domains: these look like sister companies (same owner or group), not one company recorded twice. Sister companies are never merged.</div> : null}
            <div className="flex flex-wrap gap-2">
              {cur.first_action === "sister" ? <Button type="button" className="h-[34px] px-3 text-xs" disabled={busy} onClick={() => void decideOne("sister")} data-testid="perfume-duprec-one-sister">They are sister companies — link, do not merge</Button> : null}
              <Button type="button" variant={cur.first_action === "sister" ? "secondary" : undefined} className="h-[34px] px-3 text-xs" disabled={busy} onClick={() => void decideOne("confirm")} data-testid="perfume-duprec-one-merge">Merge</Button>
              {cur.first_action !== "sister" ? <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={busy} onClick={() => void decideOne("sister")} data-testid="perfume-duprec-one-sister">They are sister companies — link, do not merge</Button> : null}
              <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={busy} onClick={() => void decideOne("dismiss")} data-testid="perfume-duprec-one-not">Not the same</Button>
              <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={busy} onClick={() => setSkipped(new Set([...skipped, cur.id]))} data-testid="perfume-duprec-one-skip">Skip</Button>
              <span className="self-center text-xs text-[#64748B]">{`${queue.length.toLocaleString("en-US")} left`}</span>
            </div>
          </div>
        )}
      </section>
    );
  }
  return (
    <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3" data-testid="perfume-dup-recs" aria-label={tr("perfume.duprec.title", "Duplicate recommendations")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-card-title">{`${tr("perfume.duprec.title", "Duplicate recommendations")}${q.data ? ` · ${q.data.open.toLocaleString("en-US")} ${tr("perfume.duprec.open", "to review")}` : ""}`}</div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setOneByOne(true)} data-testid="perfume-duprec-show-one">Review one at a time</Button>
          <Button type="button" className="h-[34px] px-3 text-xs" disabled={busy || !ids.length} onClick={() => void act("sister")} data-testid="perfume-duprec-sister">{`Link as sister companies (${ids.length})`}</Button>
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={busy || !ids.length} onClick={() => void act("confirm")} data-testid="perfume-duprec-confirm">{`${tr("perfume.duprec.confirm", "Confirm — merge")} (${ids.length})`}</Button>
          <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" disabled={busy || !ids.length} onClick={() => void act("dismiss")} data-testid="perfume-duprec-dismiss">{`${tr("perfume.duprec.dismiss", "Not a duplicate")} (${ids.length})`}</Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <MultiSelectDropdown label={tr("perfume.duprec.why", "Why")} allLabel="Every reason" options={whyOpts} selected={why} onChange={setWhy} data-testid="perfume-duprec-why" />
        <input type="search" className={`${ctl} w-[260px]`} aria-label={tr("perfume.duprec.find", "Find a company")} placeholder={tr("perfume.duprec.find_ph", "Find a company")} value={find} onChange={(e) => setFind(e.target.value)} />
        <span>{`${rows.length.toLocaleString("en-US")} ${tr("perfume.duprec.shown", "shown")}`}</span>
      </div>
      {q.isError ? <ListErrorState title={tr("perfume.duprec.error", "Couldn't load the recommendations")} status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} /> : (
        <ParityTable<PerfumeDupRec>
          rows={rows} rowKey={(r) => r.id} selectable selectedKeys={[...picked]} onSelectionChange={(k) => setPicked(new Set(k))} loading={q.isLoading} storageKey="perfume-dup-recs-v1" exportFilename="TIO duplicate recommendations" exportExcel
          emptyText="No duplicates found — every company is one record."
          columns={[
            { className: "text-left", cellClass: "text-left", key: "a", label: "Company A", render: (r) => <Side c={r.a} stays={(keep[r.id] ?? r.keep) === "a"} />, exportValue: (r) => r.a.name },
            { className: "text-left", cellClass: "text-left", key: "b", label: "Company B", render: (r) => <Side c={r.b} stays={(keep[r.id] ?? r.keep) === "b"} />, exportValue: (r) => r.b.name },
            { key: "first_action", label: "Looks like", sortable: true, render: (r) => (r.first_action === "sister" ? "Sister companies" : "Same company"), exportValue: (r) => r.first_action ?? "" },
            { className: "text-left", cellClass: "text-left", key: "reasons", sortable: true, label: "Why", render: (r) => r.reasons.map((x) => REASON[x] ?? x).join(" · "), exportValue: (r) => r.reasons.join(", ") },
            { key: "score", label: "Match", kind: "number", sortable: true, cellClass: "text-right tabular-nums", render: (r) => `${Math.round(r.score * 100)}%`, exportValue: (r) => r.score },
            { key: "keep", label: "Stays", render: (r) => (
              <SelectCombobox className="h-8 rounded-sm border border-[#C6D1DC] px-1 text-xs" aria-label={`Company that stays for ${r.a.name}`} value={keep[r.id] ?? r.keep} onChange={(e) => setKeep({ ...keep, [r.id]: e.target.value as "a" | "b" })}>
                <option value="a">A</option><option value="b">B</option>
              </SelectCombobox>), exportValue: (r) => (keep[r.id] ?? r.keep).toUpperCase() },
            { key: "first_seen_date", label: "Found", sortable: true, cellClass: "text-right tabular-nums", render: (r) => usDate(r.first_seen_at.slice(0, 10)), exportValue: (r) => r.first_seen_at.slice(0, 10) },
          ]}
        />
      )}
    </section>
  );
}
