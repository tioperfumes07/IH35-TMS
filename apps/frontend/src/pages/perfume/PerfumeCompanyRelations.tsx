/**
 * ROUND 168.3 — sister companies are NEVER merged. Owner 12-14-2026 16:38 CT: "sister companies are not merged into one, they are
 * sister companies." The company card shows its sister / same-owner / same-group companies (both stay live with their own people);
 * "Add sister company" links one by name. The engine's proposals wait here for Link / Not related. PerfumeMergesToday lists every
 * company merge of today with both names, so the owner can say which were sisters and put one back.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { decidePerfumeRelation, decidePerfumeRelations, getPerfumeRelationProposals, getPerfumeCompanyRelations, getPerfumeMergesOfDay, linkPerfumeCompanies, listPerfumeContacts, undoPerfumeEmailPlacements,
  voidPerfumeRelation, type PerfumeRelationKind } from "../../api/perfume";
import { ctl, DocLink } from "./perfumeDocParts";
import { SelectCombobox } from "../../components/Combobox";

export const RELATION_LABEL: Record<PerfumeRelationKind, string> = { sister: "Sister company", same_owner: "Same owner", same_group: "Same group", parent: "Parent company", subsidiary: "Subsidiary" };

export function PerfumeCompanyRelations({ companyId, tab = "contacts" }: { companyId: string; tab?: string }) {
  const { pushToast } = useToast();
  const q = useQuery({ queryKey: ["perfume", "company-relations", companyId], queryFn: () => getPerfumeCompanyRelations(companyId) });
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState("");
  const [kind, setKind] = useState<PerfumeRelationKind>("sister");
  const [busy, setBusy] = useState(false);
  const hits = useQuery({
    queryKey: ["perfume", "relation-search", find], enabled: adding && find.trim().length >= 2,
    queryFn: () => listPerfumeContacts({ q: find.trim(), role: "all", stage: "all", limit: 8 }),
  });
  const run = async (f: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await f(); pushToast(ok, "success"); await q.refetch(); } catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); } finally { setBusy(false); }
  };
  const rows = q.data?.rows ?? [];
  const linked = rows.filter((r) => r.status === "linked"), proposed = rows.filter((r) => r.status === "proposed");
  return (
    <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3" data-testid="perfume-company-relations">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-section-header">Sister companies / same owner</div>
        <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" onClick={() => setAdding(!adding)} data-testid="perfume-relations-add">{adding ? "Close" : "Add sister company"}</Button>
      </div>
      {q.isLoading ? <div className="text-xs text-[#64748B]">Loading…</div> : !rows.length ? <div className="text-xs text-[#64748B]">None linked. Sister companies are linked here — never merged.</div> : null}
      {linked.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-xs" data-testid="perfume-relation-row">
          <span><DocLink tab={tab} id={r.other_id}>{r.other_name}</DocLink>{` · ${RELATION_LABEL[r.kind]}${[r.other_city, r.other_country].filter(Boolean).length ? ` · ${[r.other_city, r.other_country].filter(Boolean).join(", ")}` : ""}${r.note ? ` · ${r.note}` : ""}`}</span>
          <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" disabled={busy} onClick={() => void run(() => voidPerfumeRelation(r.id), `${r.other_name} unlinked`)} data-testid="perfume-relation-remove">Remove link</Button>
        </div>
      ))}
      {proposed.length ? <div className="text-xs font-semibold text-[#92400E]">Suggested by the research engine — you decide</div> : null}
      {proposed.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 text-xs" data-testid="perfume-relation-proposed">
          <span><DocLink tab={tab} id={r.other_id}>{r.other_name}</DocLink>{` · ${RELATION_LABEL[r.kind]}?${r.evidence ? ` · ${r.evidence}` : ""}`}</span>
          <span className="flex gap-2">
            <Button type="button" className="h-[26px] px-2 text-xs" disabled={busy} onClick={() => void run(() => decidePerfumeRelation(r.id, "link"), `Linked with ${r.other_name}`)} data-testid="perfume-relation-accept">Link</Button>
            <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" disabled={busy} onClick={() => void run(() => decidePerfumeRelation(r.id, "decline"), "Not related — noted")} data-testid="perfume-relation-decline">Not related</Button>
          </span>
        </div>
      ))}
      {adding ? (
        <div className="space-y-2" data-testid="perfume-relations-search">
          <div className="flex flex-wrap gap-2">
            <input type="search" className={`${ctl} w-[240px]`} aria-label="Find the sister company by name" placeholder="Company name" value={find} onChange={(e) => setFind(e.target.value)} />
            <SelectCombobox className="h-8 rounded-sm border border-[#C6D1DC] px-1 text-xs" aria-label="How they are related" value={kind} onChange={(e) => setKind(e.target.value as PerfumeRelationKind)}>
              {(Object.keys(RELATION_LABEL) as PerfumeRelationKind[]).map((k) => <option key={k} value={k}>{RELATION_LABEL[k]}</option>)}
            </SelectCombobox>
          </div>
          {(hits.data?.rows ?? []).filter((h) => h.id !== companyId).map((h) => (
            <div key={h.id} className="flex items-center justify-between gap-2 text-xs">
              <span>{`${h.name}${[h.city, h.country].filter(Boolean).length ? ` · ${[h.city, h.country].filter(Boolean).join(", ")}` : ""}`}</span>
              <Button type="button" className="h-[26px] px-2 text-xs" disabled={busy} onClick={() => void run(() => linkPerfumeCompanies(companyId, h.id, kind), `Linked with ${h.name} — both stay`)} data-testid="perfume-relation-link">Link</Button>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** Every company merge of today, both names — the owner says which were sisters; Put back gives the company and its people back. */
export function PerfumeMergesToday() {
  const { pushToast } = useToast();
  const [open, setOpen] = useState(false);
  // ROUND 172.3d: any day can be reviewed (the owner reviews 12-14 after midnight) — empty = today in Chicago.
  const [day, setDay] = useState("");
  const q = useQuery({ queryKey: ["perfume", "merges-today", day], queryFn: () => getPerfumeMergesOfDay(day || undefined) });
  const [busy, setBusy] = useState(false);
  const rows = q.data?.rows ?? [];
  const putBack = async (eventId: string, name: string) => {
    setBusy(true);
    try {
      const r = await undoPerfumeEmailPlacements([eventId]);
      pushToast(r.undone ? `${name} put back as its own company, with its people` : "Could not be put back (its people moved since)", r.undone ? "success" : "error");
      await q.refetch();
    } catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-[3px] border border-[#E5E7EB] p-2 text-xs" data-testid="perfume-merges-today">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="font-semibold text-[#14314F]" onClick={() => setOpen(!open)}>{`Merged ${day ? "on" : "today"}${q.data ? ` (${q.data.day})` : ""}: ${rows.length} — ${open ? "hide" : "review which were sister companies"}`}</button>
        <input type="date" className={`${ctl} w-[140px]`} aria-label="Day of the merges" value={day} onChange={(e) => setDay(e.target.value)} data-testid="perfume-merges-day" />
      </div>
      {open ? (
        <table className="mt-2 w-full">
          <thead><tr className="text-section-header"><th className="text-center">Time</th><th className="text-center">Merged company</th><th className="text-center">Into</th><th className="text-center">People</th><th className="text-center">Why</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.event_id} data-testid="perfume-merge-row">
                <td>{r.merged_at}</td>
                <td>{`${r.merged_name}${r.merged_city ? ` · ${r.merged_city}` : ""}`}</td>
                <td>{r.into_name ? <DocLink tab="contacts" id={r.into_id}>{r.into_name}</DocLink> : "—"}</td>
                <td className="text-right tabular-nums">{r.people}</td>
                <td>{r.reason ?? ""}</td>
                <td>{r.can_put_back ? <Button type="button" variant="secondary" className="h-[24px] px-2 text-xs" disabled={busy} onClick={() => void putBack(r.event_id, r.merged_name)} data-testid="perfume-merge-put-back">Put back</Button> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}

/** ROUND 174.3 (L10): the sister companies the engine found (a shared phone, person or own domain), all in one list. Link keeps both
 *  companies live with their own people — nothing is merged. Not related records the owner's no. */
export function PerfumeSisterProposals() {
  const { pushToast } = useToast();
  const q = useQuery({ queryKey: ["perfume", "relation-proposals"], queryFn: () => getPerfumeRelationProposals() });
  const [busy, setBusy] = useState(false);
  const rows = q.data?.rows ?? [];
  const decide = async (ids: string[], decision: "link" | "decline") => {
    setBusy(true);
    try {
      const r = await decidePerfumeRelations(ids, decision);
      pushToast(decision === "link" ? `${r.decided} linked as sister companies — nothing merged` : `${r.decided} marked not related`, "success");
      await q.refetch();
    } catch (e) { pushToast(userFacingApiError(e, "Not saved"), "error"); } finally { setBusy(false); }
  };
  if (!rows.length) return null;
  return (
    <div className="space-y-2 rounded-[3px] border border-[#E5E7EB] p-2 text-xs" data-testid="perfume-sister-proposals">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-[#14314F]">{`Sister companies to link: ${rows.length} — link, never merge`}</span>
        <Button type="button" className="h-[26px] px-2 text-xs" disabled={busy} onClick={() => void decide(rows.map((r) => r.id), "link")} data-testid="perfume-sister-link-all">{`Link all ${rows.length}`}</Button>
      </div>
      <table className="w-full">
        <thead><tr className="text-section-header"><th className="text-center">Company</th><th className="text-center">Sister company</th><th className="text-center">Why</th><th /></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-testid="perfume-sister-proposal">
              <td><DocLink tab="contacts" id={r.a_id}>{r.a_name}</DocLink>{r.a_city ? ` · ${r.a_city}` : ""}</td>
              <td><DocLink tab="contacts" id={r.b_id}>{r.b_name}</DocLink>{r.b_city ? ` · ${r.b_city}` : ""}</td>
              <td>{r.evidence ?? ""}</td>
              <td className="whitespace-nowrap">
                <Button type="button" className="h-[24px] px-2 text-xs" disabled={busy} onClick={() => void decide([r.id], "link")} data-testid="perfume-sister-link">Link</Button>{" "}
                <Button type="button" variant="secondary" className="h-[24px] px-2 text-xs" disabled={busy} onClick={() => void decide([r.id], "decline")} data-testid="perfume-sister-decline">Not related</Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
