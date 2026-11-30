/**
 * One ScentsX journal entry inside the perfume workspace (Books › Journal entries › open=<id>). Owner 2026-11-29 22:52 CT "… the linkage":
 * every "JE" link in the TIO app opens HERE, never /accounting/journal-entries. Shows every line (account → its register), totals and
 * balance, void / reversal state (with links to the reversing / reversed entry) and the source documents that created it → their pages.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "../../components/Button";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { EntityLink } from "../../components/shared/EntityLink";
import { formatUsdCents } from "../../lib/money";
import { formatAccountDisplayLabel } from "../../lib/show-account-numbers";
import { getScentsxJournalEntry, type ScentsxJournalEntryPage } from "../../api/scentsx";
import { DASH, DocLink, usDate } from "./perfumeDocParts";
import { tr } from "./perfumeI18n";

type Line = ScentsxJournalEntryPage["lines"][number];

export function PerfumeJournalEntryPage({ id, onBack }: { id: string; onBack: () => void }) {
  const q = useQuery({ queryKey: ["scentsx", "je-page", id], queryFn: () => getScentsxJournalEntry(id) });
  if (q.isError) return <ListErrorState title={tr("scentsx.je.one_error", "Couldn't load the journal entry")} status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  if (!q.data) return <div className="text-xs text-left">{tr("common.loading", "Loading…")}</div>;
  const { entry: e, lines, sources } = q.data;
  return (
    <section className="space-y-3 rounded-[3px] border border-[#D8E0E8] bg-white p-3 text-left" data-testid="perfume-je-page">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" className="h-[30px] px-2 text-xs" onClick={onBack} data-testid="perfume-je-back">← {tr("scentsx.je.title", "Journal entries")}</Button>
        <div className="text-card-title">{`${tr("scentsx.je.one", "Journal entry")} · ${usDate(e.entry_date)}`}</div>
        <span className="text-xs">{e.voided ? `Voided${e.void_reason ? ` — ${e.void_reason}` : ""}` : e.status}</span>
        <span className={`text-xs font-semibold ${e.balanced ? "text-[#166534]" : "text-[#B91C1C]"}`} data-testid="perfume-je-balance">
          {e.balanced ? `Balanced · ${formatUsdCents(e.debit_cents)}` : `NOT balanced · Dr ${formatUsdCents(e.debit_cents)} / Cr ${formatUsdCents(e.credit_cents)}`}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs md:grid-cols-4">
        <div><div className="text-[#5B6B82]">Memo</div><div>{e.memo ?? DASH}</div></div>
        <div><div className="text-[#5B6B82]">Created</div><div>{`${e.created_at.slice(0, 16)}${e.created_by ? ` · ${e.created_by}` : ""}`}</div></div>
        <div><div className="text-[#5B6B82]">Created by</div><div data-testid="perfume-je-sources">{sources.length === 0 ? (e.source ?? "Manual entry") : sources.map((s, i) => (
          <span key={`${s.type}:${s.id}`}>{i ? " · " : ""}{s.path ? <Link className="font-semibold text-[#14314F] underline" to={s.path} data-testid={`perfume-je-source-${i}`}>{s.label}</Link> : s.label}</span>))}</div></div>
        <div><div className="text-[#5B6B82]">Reversal</div><div>
          {e.reversed_by_je_id ? <DocLink tab="journal" id={e.reversed_by_je_id} testId="perfume-je-reversed-by">Reversed by this entry</DocLink> : null}
          {e.reverses_je_id ? <DocLink tab="journal" id={e.reverses_je_id} testId="perfume-je-reverses">Reverses this entry</DocLink> : null}
          {!e.reversed_by_je_id && !e.reverses_je_id ? DASH : null}</div></div>
      </div>
      <ParityTable<Line> selectable rows={lines} rowKey={(l) => String(l.line_sequence)} storageKey="perfume-je-lines-v1" cardTitle title="Lines" emptyText="No lines."
        columns={[
          { className: "text-left", cellClass: "text-left", key: "account_name", label: "Account", render: (l) => (l.account_id
            ? <EntityLink kind="perfume_account" id={l.account_id} label={formatAccountDisplayLabel({ account_number: l.account_number, account_name: l.account_name ?? "" })} />
            : DASH), exportValue: (l) => l.account_name ?? "" },
          { className: "text-left", cellClass: "text-left", key: "description", label: "Description", render: (l) => l.description ?? "", exportValue: (l) => l.description ?? "" },
          { key: "debit_cents", label: "Debit", kind: "number", cellClass: "text-right tabular-nums", render: (l) => (l.debit_cents ? formatUsdCents(l.debit_cents) : ""), exportValue: (l) => l.debit_cents / 100 },
          { key: "credit_cents", label: "Credit", kind: "number", cellClass: "text-right tabular-nums", render: (l) => (l.credit_cents ? formatUsdCents(l.credit_cents) : ""), exportValue: (l) => l.credit_cents / 100 },
        ]} />
    </section>
  );
}
