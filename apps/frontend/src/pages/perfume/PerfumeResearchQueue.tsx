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
import { decidePerfumeResearchCandidate, getPerfumeResearchCards, getPerfumeResearchQueue, getPerfumeResearchSummary, type PerfumeResearchCard,
  type PerfumeResearchCardLine, type PerfumeResearchQueueRow } from "../../api/perfume";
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

const GROUP: Record<string, string> = { address: "Address", phone: "Phone", website: "Website", facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn",
  people: "Person", other: "Other" };
const MISSING: Record<string, string> = { phone: "phone", address: "address", website: "website", person: "a named person" };
const lineLabel = (l: PerfumeResearchCardLine) => (l.group === "other" || l.group === "people" ? l.kinds.map((k) => FIELD[k] ?? k).join(" / ") : GROUP[l.group] ?? l.group);

/**
 * ROUND 167.1 (owner 12-14: "you put different lines for address, that is stupid"): one card per company. The address parts are ONE
 * line written as an address, with the address on file beside it; then phones, website, social pages, people. Accept all / Reject all
 * decide the card — one POST per value behind it, the existing decide route. A value equal to the one on file never reaches this screen.
 */
export function PerfumeResearchCards({ onChanged }: { onChanged?: () => void }) {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 250); return () => clearTimeout(t); }, [text]);
  const [busy, setBusy] = useState<string | null>(null);
  const [askReplace, setAskReplace] = useState<{ card: PerfumeResearchCard; lines: PerfumeResearchCardLine[] } | null>(null);
  const list = useQuery({ queryKey: ["perfume", "research-cards", q], queryFn: () => getPerfumeResearchCards({ q: q || undefined, limit: 500 }) });
  const refresh = async () => { await list.refetch(); void qc.invalidateQueries({ queryKey: ["perfume", "research-summary"] }); onChanged?.(); };
  const key = (c: PerfumeResearchCard) => c.company_id ?? c.company ?? "none";
  /** One POST per candidate behind the lines. */
  const run = async (card: PerfumeResearchCard, lines: PerfumeResearchCardLine[], body: { decision: "applied" | "rejected"; reason?: string; overwrite?: boolean }, done: string) => {
    setBusy(key(card)); let failed = 0;
    for (const l of lines) for (const id of l.candidate_ids) {
      try { await decidePerfumeResearchCandidate(id, body); } catch { failed += 1; }
    }
    setBusy(null);
    pushToast(failed ? `${done} — ${failed} value(s) not done` : done, failed ? "error" : "success");
    await refresh();
  };
  const accept = (card: PerfumeResearchCard, lines: PerfumeResearchCardLine[]) => {
    const ok = lines.filter((l) => l.can_apply);
    if (!ok.length) { pushToast("These values are not company fields — add them on the profile", "error"); return; }
    if (ok.some((l) => l.conflict)) { setAskReplace({ card, lines: ok }); return; }
    void run(card, ok, { decision: "applied" }, `Accepted on ${card.company ?? "the company"}`);
  };
  const reject = (card: PerfumeResearchCard, lines: PerfumeResearchCardLine[]) =>
    void run(card, lines, { decision: "rejected", reason: "rejected by the owner on the card" }, `Rejected — kept under Rejected`);
  if (list.isError) return <ListErrorState title="Couldn't load the research values" status={0} message={(list.error as Error)?.message} onRetry={() => void list.refetch()} />;
  const d = list.data;
  const th = "px-2 py-1 text-center text-[11px] font-bold uppercase text-[#4B5563]";
  return (
    <div className="space-y-2" data-testid="perfume-research-queued">
      <p className="text-left text-xs text-[#475569]">
        One card per company, strongest first. Accept all fills blank fields; where a field already has a different value you see both before anything is replaced. A value that is the same as the one on file is never asked.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${ctl} w-[280px]`} placeholder="Search company or value" value={text} onChange={(e) => setText(e.target.value)} aria-label="Search company or value" data-testid="perfume-research-queued-search" />
        <span className="text-xs font-semibold text-[#14314F]" data-testid="perfume-research-cards-count">
          {d ? `${d.cards_total.toLocaleString("en-US")} companies (${d.values_total.toLocaleString("en-US")} values)` : ""}
        </span>
      </div>
      {list.isLoading ? <div className="text-xs text-[#64748B]">Loading…</div> : null}
      {d && !d.cards.length ? <div className="text-xs text-[#64748B]">No values waiting for your review.</div> : null}
      {(d?.cards ?? []).map((card) => (
        <section key={key(card)} className="rounded-[4px] border border-[#E5E7EB] bg-white p-2 text-xs" data-testid={`perfume-research-card-${card.company_id ?? "none"}`}>
          <div className="mb-1 flex flex-wrap items-center gap-2">
            {card.company_id ? <a className="font-semibold text-[#14314F] underline" href={`/perfume?tab=contacts&open=${card.company_id}`}>{card.company ?? DASH}</a> : <span className="font-semibold">{card.company ?? DASH}</span>}
            <span className="text-[#64748B]">{`score ${card.score ?? DASH} · ${card.values} value${card.values === 1 ? "" : "s"}`}{card.missing.length ? ` · missing ${card.missing.map((m) => MISSING[m] ?? m).join(", ")}` : ""}</span>
            <span className="ml-auto inline-flex gap-2">
              <Button type="button" variant="primary" className="h-[24px] px-2 text-xs" disabled={busy === key(card)} data-testid={`perfume-research-accept-all-${card.company_id ?? "none"}`}
                onClick={() => accept(card, card.lines)}>Accept all</Button>
              <Button type="button" variant="secondary" className="h-[24px] px-2 text-xs" disabled={busy === key(card)} data-testid={`perfume-research-reject-all-${card.company_id ?? "none"}`}
                onClick={() => reject(card, card.lines)}>Reject all</Button>
            </span>
          </div>
          <table className="w-full border-collapse">
            <thead><tr className="border-b border-[#E5E7EB]"><th className={th}>Field</th><th className={th}>Found</th><th className={th}>On file</th><th className={th}>Source</th><th className={th}>Score</th><th className={th}>Decision</th></tr></thead>
            <tbody>
              {card.lines.map((l) => (
                <tr key={l.candidate_ids.join(",")} className="border-b border-[#E5E7EB] last:border-b-0" data-testid={`perfume-research-line-${l.group}`}>
                  <td className="px-2 py-1 text-left">{lineLabel(l)}</td>
                  <td className="px-2 py-1 text-left font-semibold">{l.found}</td>
                  <td className="px-2 py-1 text-left">{l.on_file ?? DASH}</td>
                  <td className="px-2 py-1 text-left">{l.sources.map((s, i) => (/^https?:\/\//i.test(s.source_url)
                    ? <a key={i} className="mr-1 underline" href={s.source_url} target="_blank" rel="noopener noreferrer">{SOURCE[s.source_type] ?? s.source_type}</a>
                    : <span key={i} className="mr-1">{SOURCE[s.source_type] ?? s.source_type}</span>))}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{l.score ?? DASH}</td>
                  <td className="px-2 py-1 text-left">
                    <span className="inline-flex gap-1">
                      <button type="button" className="rounded-[4px] border border-[#E5E7EB] px-1 text-[#16A34A] disabled:opacity-40" title={l.can_apply ? "Accept this value" : "Not a company field — add it on the profile"}
                        disabled={busy === key(card) || !l.can_apply} aria-label={`Accept ${lineLabel(l)}`} data-testid={`perfume-research-line-accept-${l.candidate_ids[0]}`}
                        onClick={() => accept(card, [l])}>✓</button>
                      <button type="button" className="rounded-[4px] border border-[#E5E7EB] px-1 text-[#B91C1C] disabled:opacity-40" title="Reject this value"
                        disabled={busy === key(card)} aria-label={`Reject ${lineLabel(l)}`} data-testid={`perfume-research-line-reject-${l.candidate_ids[0]}`}
                        onClick={() => reject(card, [l])}>✗</button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      {d ? <div className="text-xs text-[#64748B]">{`Showing ${d.cards.length.toLocaleString("en-US")} of ${d.cards_total.toLocaleString("en-US")} companies`}</div> : null}
      {askReplace ? (
        <Modal open onClose={() => setAskReplace(null)} title="Some fields already have a value" size="sm" data-testid="perfume-research-replace-modal">
          <div className="space-y-3 text-xs">
            <p className="font-semibold">{askReplace.card.company ?? "The company"}</p>
            {askReplace.lines.filter((l) => l.conflict).map((l) => (
              <p key={l.candidate_ids.join(",")}>{`${lineLabel(l)} — on file: `}<span className="font-semibold">{l.on_file ?? DASH}</span>{" · found: "}<span className="font-semibold">{l.found}</span></p>
            ))}
            <p>Replacing keeps each value on file in the ledger row's reason, so it is not lost.</p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" className="h-[34px] px-3 text-xs" onClick={() => setAskReplace(null)}>Keep the values on file</Button>
              <Button type="button" variant="primary" className="h-[34px] px-3 text-xs" data-testid="perfume-research-replace-confirm"
                onClick={() => { const { card, lines } = askReplace; setAskReplace(null); void run(card, lines, { decision: "applied", overwrite: true }, `Replaced on ${card.company ?? "the company"}`); }}>Replace</Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

export function PerfumeResearchQueue({ mode, onChanged }: { mode: "queued" | "rejected"; onChanged?: () => void }) {
  if (mode === "queued") return <PerfumeResearchCards onChanged={onChanged} />;
  return <PerfumeResearchTable mode={mode} onChanged={onChanged} />;
}

function PerfumeResearchTable({ mode, onChanged }: { mode: "queued" | "rejected"; onChanged?: () => void }) {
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
