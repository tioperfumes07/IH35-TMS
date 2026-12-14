/**
 * PERFUME — Contacts › "Needs your eye" and "Rejected" (ROUND 136.1, Contact Match Engine PR-D; design 12-13-2026 §6).
 * Every value research found is kept in the ledger. The ones the engine could not decide wait here for the owner:
 *   · Needs your eye — highest score first: company, field, found value, value on file, source link, reason, Apply / Reject.
 *     Apply fills a blank field only. When the field already has a value the app shows both and asks before replacing; the
 *     replaced value is kept in the reason of the ledger row, so nothing is lost.
 *   · Rejected — read-only, with the reason and Re-open (back to Needs your eye).
 * ResearchStrip is the six-number summary shown on the Leads home.
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "../../api/client";
import { decidePerfumeResearchCandidate, getPerfumeResearchQueue, getPerfumeResearchSummary, type PerfumeResearchQueueRow } from "../../api/perfume";
import { Button } from "../../components/Button";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { Modal } from "../../components/Modal";
import { ParityTable } from "../../components/parity/ParityTable";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { ctl, DASH } from "./perfumeDocParts";

const FIELD: Record<string, string> = { phone: "Phone", address: "Address", city: "City", state: "State", country: "Country", website: "Website", facebook: "Facebook",
  instagram: "Instagram", linkedin: "LinkedIn", person_name: "Person name", person_title: "Person title", company_name: "Company name", belongs_to_company: "Belongs to company" };
const SOURCE: Record<string, string> = { own_site: "Own site", own_social: "Own social page", tenant_page: "Mall / exhibitor page", registry: "Official registry", linkedin: "LinkedIn",
  owner_mail: "Your mail", owner_phone_card: "Your phone card", owner_ruling: "Your ruling", search_summary: "Search summary", directory: "Directory", people_search: "People search", press: "Press", import: "Import" };
const num = (v: number | null | undefined) => (v == null ? DASH : v.toLocaleString("en-US"));

export function PerfumeResearchQueue({ mode, onChanged }: { mode: "queued" | "rejected"; onChanged?: () => void }) {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const [busy, setBusy] = useState<string | null>(null);
  const [askReject, setAskReject] = useState<PerfumeResearchQueueRow | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [askReplace, setAskReplace] = useState<{ row: PerfumeResearchQueueRow; onFile: string } | null>(null);
  const list = useQuery({ queryKey: ["perfume", "research-queue", mode, q], queryFn: () => getPerfumeResearchQueue({ decision: mode, q: q || undefined, limit: 500 }) });
  const refresh = async () => { await list.refetch(); void qc.invalidateQueries({ queryKey: ["perfume", "research-summary"] }); onChanged?.(); };
  const decide = async (row: PerfumeResearchQueueRow, body: { decision: "applied" | "rejected" | "queued"; reason?: string; overwrite?: boolean }, done: string) => {
    setBusy(row.id);
    try { await decidePerfumeResearchCandidate(row.id, body); pushToast(done, "success"); await refresh(); }
    catch (e) {
      const data = e instanceof ApiError ? (e.data as { error?: string; on_file?: string | null } | null) : null;
      if (e instanceof ApiError && e.status === 409 && data?.error === "field_not_blank") setAskReplace({ row, onFile: data.on_file ?? "" });
      else pushToast(userFacingApiError(e, "Not done"), "error");
    } finally { setBusy(null); }
  };
  if (list.isError) return <ListErrorState title="Couldn't load the research values" status={0} message={(list.error as Error)?.message} onRetry={() => void list.refetch()} />;
  const left = { className: "text-left", cellClass: "text-left" } as const;
  return (
    <div className="space-y-2" data-testid={`perfume-research-${mode}`}>
      <p className="text-left text-xs text-[#475569]">
        {mode === "queued"
          ? "Values research found that need your decision, strongest first. Apply fills a blank field only; if the field already has a value you see both before anything is replaced."
          : "Values set aside, each with its reason. Nothing is deleted — Re-open sends a value back to Needs your eye."}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${ctl} w-[280px]`} placeholder="Search company or value" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search company or value" data-testid={`perfume-research-${mode}-search`} />
      </div>
      <ParityTable<PerfumeResearchQueueRow> selectable
        rows={list.data?.rows ?? []} rowKey={(r) => r.id} loading={list.isLoading} storageKey={`perfume-research-${mode}-v1`}
        exportFilename={mode === "queued" ? "Research - needs your eye" : "Research - rejected"} exportExcel
        emptyText={mode === "queued" ? "No values waiting for your review." : "No rejected values."}
        columns={[
          { key: "company", label: "Company", sortable: true, ...left,
            render: (r) => (r.company_id ? <a className="font-semibold text-[#14314F] underline" href={`/perfume?tab=contacts&open=${r.company_id}`}>{r.company ?? DASH}</a> : DASH), exportValue: (r) => r.company ?? "" },
          { key: "kind", label: "Field", sortable: true, ...left, render: (r) => FIELD[r.kind] ?? r.kind, exportValue: (r) => FIELD[r.kind] ?? r.kind },
          { key: "value", label: "Found value", sortable: true, ...left, render: (r) => <span className="font-semibold">{r.value}</span>, exportValue: (r) => r.value },
          { key: "on_file", label: "Value on file", sortable: true, ...left, render: (r) => r.on_file ?? DASH, exportValue: (r) => r.on_file ?? "" },
          { key: "source_type", label: "Source", sortable: true, ...left,
            render: (r) => (/^https?:\/\//i.test(r.source_url) ? <a className="underline" href={r.source_url} target="_blank" rel="noopener noreferrer">{SOURCE[r.source_type] ?? r.source_type}</a> : (SOURCE[r.source_type] ?? r.source_type)),
            exportValue: (r) => r.source_url || (SOURCE[r.source_type] ?? r.source_type) },
          { key: "score", label: "Score", sortable: true, cellClass: "text-right tabular-nums", render: (r) => (r.score == null ? DASH : String(r.score)), exportValue: (r) => (r.score == null ? "" : String(r.score)) },
          { key: "reason", label: "Reason", sortable: true, ...left, render: (r) => r.reason ?? DASH, exportValue: (r) => r.reason ?? "" },
          { key: "found_at", label: "Found", sortable: true, cellClass: "text-right tabular-nums", render: (r) => new Date(r.found_at).toLocaleDateString("en-US"), exportValue: (r) => r.found_at },
          { key: "actions", label: "Decision", sortable: true, ...left,
            render: (r) => (mode === "queued" ? (
              <span className="inline-flex items-center gap-2">
                <Button type="button" variant="primary" className="h-[24px] px-2 text-xs" disabled={busy === r.id || !r.can_apply} data-testid={`perfume-research-apply-${r.id}`}
                  title={r.can_apply ? "Write this value into the company's blank field" : "This kind of value is not a company field"}
                  onClick={() => void decide(r, { decision: "applied" }, `${FIELD[r.kind] ?? r.kind} applied to ${r.company ?? "the company"}`)}>Apply</Button>
                <Button type="button" variant="secondary" className="h-[24px] px-2 text-xs" disabled={busy === r.id} data-testid={`perfume-research-reject-${r.id}`}
                  onClick={() => { setRejectReason(""); setAskReject(r); }}>Reject</Button>
              </span>
            ) : (
              <Button type="button" variant="secondary" className="h-[24px] px-2 text-xs" disabled={busy === r.id} data-testid={`perfume-research-reopen-${r.id}`}
                onClick={() => void decide(r, { decision: "queued", reason: r.reason ?? undefined }, "Re-opened — it is back in Needs your eye")}>Re-open</Button>
            )) },
        ]}
      />
      <div className="text-xs text-[#64748B]">{list.data ? `Showing ${list.data.rows.length.toLocaleString("en-US")} of ${list.data.total.toLocaleString("en-US")}` : ""}</div>
      {askReject ? (
        <Modal open onClose={() => setAskReject(null)} title="Reject this value?" size="sm" data-testid="perfume-research-reject-modal">
          <div className="space-y-3 text-xs">
            <p>{`${FIELD[askReject.kind] ?? askReject.kind}: ${askReject.value} — ${askReject.company ?? ""}. It moves to Rejected with your reason and can be re-opened.`}</p>
            <input className={`${ctl} w-full`} placeholder="Reason (optional)" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} aria-label="Reason" data-testid="perfume-research-reject-reason" />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setAskReject(null)}>Cancel</Button>
              <Button type="button" variant="danger" className="h-[34px] px-3 text-xs" data-testid="perfume-research-reject-confirm"
                onClick={() => { const row = askReject; setAskReject(null); void decide(row, { decision: "rejected", reason: rejectReason.trim() || undefined }, "Rejected — kept under Rejected"); }}>Reject</Button>
            </div>
          </div>
        </Modal>
      ) : null}
      {askReplace ? (
        <Modal open onClose={() => setAskReplace(null)} title="This field already has a value" size="sm" data-testid="perfume-research-replace-modal">
          <div className="space-y-3 text-xs">
            <p>{`${askReplace.row.company ?? "The company"} — ${FIELD[askReplace.row.kind] ?? askReplace.row.kind}`}</p>
            <p>On file: <span className="font-semibold">{askReplace.onFile}</span></p>
            <p>Found: <span className="font-semibold">{askReplace.row.value}</span></p>
            <p>Replacing keeps the value on file in this row's reason, so it is not lost.</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setAskReplace(null)}>Keep the value on file</Button>
              <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" data-testid="perfume-research-replace-confirm"
                onClick={() => { const { row } = askReplace; setAskReplace(null); void decide(row, { decision: "applied", overwrite: true }, `${FIELD[row.kind] ?? row.kind} replaced on ${row.company ?? "the company"}`); }}>Replace</Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

/** The six research numbers on the Leads home (GET /research/summary); each value tile opens its tab. */
export function ResearchStrip() {
  const s = useQuery({ queryKey: ["perfume", "research-summary"], queryFn: getPerfumeResearchSummary });
  if (s.isError) return <ListErrorState title="Couldn't load the research numbers" status={0} message={(s.error as Error)?.message} onRetry={() => void s.refetch()} />;
  const d = s.data?.by_decision; const c = s.data?.companies;
  return (
    <section className="space-y-2" data-testid="perfume-research-strip" aria-label="Contact research">
      <div className="text-card-title">Contact research</div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
        <KpiCard label="Values applied" number={num(d?.applied)} disabled disabledReason="A count only — there is no list for this number yet" />
        <KpiCard label="Needs your eye" number={num(d?.queued)} to="/perfume?tab=contacts&sub=needseye" />
        <KpiCard label="Values rejected" number={num(d?.rejected)} to="/perfume?tab=contacts&sub=rejectedfinds" />
        <KpiCard label="Companies found" number={num(c?.found)} disabled disabledReason="A count only — there is no list for this number yet" />
        <KpiCard label="Companies not public" number={num(c?.not_public)} disabled disabledReason="A count only — there is no list for this number yet" />
        <KpiCard label="Companies not finished" number={num(c?.not_finished)} disabled disabledReason="A count only — there is no list for this number yet" />
      </div>
    </section>
  );
}
