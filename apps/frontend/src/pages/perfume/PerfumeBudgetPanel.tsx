/**
 * SCENTSX Budgets — QBO Advanced parity (L.60.1).
 * One budget per fiscal year; entry grid + copy-from-actuals + spread-evenly.
 * Budget vs Actual: month / YTD, $ and %, drill to account register.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/Button";
import { ListErrorState } from "../../components/ListErrorState";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import {
  listScentsxBudgets, getScentsxBudget, createScentsxBudget, setScentsxBudgetLines,
  voidScentsxBudget, copyScentsxBudgetFromActuals, spreadScentsxBudgetEvenly,
  getScentsxBudgetVsActual, listScentsxAccounts, downloadScentsxBudgetVsActualXlsx,
  type ScentsxBudgetLine, type ScentsxBudgetVsActual,
} from "../../api/scentsx";
import { tr } from "./perfumeI18n";
import { formatAccountDisplayLabel } from "../../lib/show-account-numbers";

const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const pct = (v: number | null) => v === null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CURRENT_YEAR = new Date().getFullYear();

/** Main budget panel — list of budgets + detail view. */
export function PerfumeBudgetPanel() {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<"edit" | "vsactual">("edit");
  const list = useQuery({ queryKey: ["scentsx", "budgets"], queryFn: listScentsxBudgets });
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [creating, setCreating] = useState(false);
  const [newYear, setNewYear] = useState(String(CURRENT_YEAR + 1));
  const [newName, setNewName] = useState("Annual Budget");

  const doCreate = async () => {
    const yr = parseInt(newYear, 10);
    if (isNaN(yr) || yr < 2000 || yr > 2100) { pushToast("Enter a year between 2000 and 2100", "error"); return; }
    try {
      const { id } = await createScentsxBudget({ fiscal_year: yr, name: newName });
      await qc.invalidateQueries({ queryKey: ["scentsx", "budgets"] });
      setSelectedId(id);
      setCreating(false);
      setView("edit");
      pushToast(`Budget for ${yr} created`, "success");
    } catch (e) { pushToast(userFacingApiError(e, "Could not create budget"), "error"); }
  };

  if (list.isError) return <ListErrorState title="Couldn't load budgets" status={0} message={(list.error as Error)?.message} onRetry={() => void list.refetch()} />;

  return (
    <div className="space-y-3" data-testid="scentsx-budgets-panel">
      {/* Header: list + create */}
      <div className="flex items-center gap-2 rounded-[3px] border border-[#E5E7EB] bg-white px-3 py-2 text-xs">
        <span className="font-semibold text-[#111827]">{tr("scentsx.budgets.title", "Budgets")}</span>
        <div className="ml-2 flex flex-wrap gap-1">
          {(list.data?.budgets ?? []).map((b) => (
            <button key={b.id} type="button" onClick={() => { setSelectedId(b.id); setCreating(false); }}
              className={`rounded px-2 py-0.5 ${selectedId === b.id ? "bg-[#1B2333] text-white" : "border border-[#E5E7EB] text-[#374151] hover:bg-[#F9FAFB]"} ${b.voided_at ? "line-through opacity-50" : ""}`}
              data-testid={`budget-select-${b.fiscal_year}`}>
              {b.fiscal_year} · {b.name}
            </button>
          ))}
        </div>
        {!creating && (
          <Button type="button" variant="secondary" className="ml-auto h-[26px] px-2 text-xs" onClick={() => { setCreating(true); setSelectedId(null); }} data-testid="budget-new-btn">
            + New budget
          </Button>
        )}
      </div>

      {/* New budget form */}
      {creating && (
        <div className="flex items-center gap-2 rounded-[3px] border border-[#E5E7EB] bg-white px-3 py-2 text-xs">
          <span className="text-[#374151]">Fiscal year:</span>
          <input type="number" value={newYear} onChange={(e) => setNewYear(e.target.value)} className="w-20 rounded border border-[#E5E7EB] px-1.5 py-0.5 text-xs" min={2000} max={2100} data-testid="budget-new-year" />
          <span className="text-[#374151]">Name:</span>
          <input type="text" value={newName} onChange={(e) => setNewName(e.target.value)} className="w-48 rounded border border-[#E5E7EB] px-1.5 py-0.5 text-xs" maxLength={200} data-testid="budget-new-name" />
          <Button type="button" className="h-[26px] px-2 text-xs" onClick={() => void doCreate()} data-testid="budget-create-btn">Create</Button>
          <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={() => setCreating(false)}>Cancel</Button>
        </div>
      )}

      {/* Budget detail */}
      {selectedId && (
        <>
          <div className="flex gap-1">
            <button type="button" onClick={() => setView("edit")} className={`rounded-t px-3 py-1 text-xs font-semibold ${view === "edit" ? "bg-white border border-b-0 border-[#E5E7EB]" : "text-[#6B7280] hover:text-[#111827]"}`} data-testid="budget-tab-edit">Entry grid</button>
            <button type="button" onClick={() => setView("vsactual")} className={`rounded-t px-3 py-1 text-xs font-semibold ${view === "vsactual" ? "bg-white border border-b-0 border-[#E5E7EB]" : "text-[#6B7280] hover:text-[#111827]"}`} data-testid="budget-tab-vsactual">Budget vs Actual</button>
          </div>
          {view === "edit" ? <BudgetEntryGrid budgetId={selectedId} onVoided={() => setSelectedId(null)} /> : <BudgetVsActualView budgetId={selectedId} />}
        </>
      )}
    </div>
  );
}

/** Entry grid for editing a budget's monthly amounts per account. */
function BudgetEntryGrid({ budgetId, onVoided }: { budgetId: string; onVoided: () => void }) {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["scentsx", "budget", budgetId], queryFn: () => getScentsxBudget(budgetId) });
  // Local edits: account:month → cents
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const [pick, setPick] = useState("");
  const [voiding, setVoiding] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const chart = useQuery({ queryKey: ["scentsx", "accounts"], queryFn: listScentsxAccounts });

  if (q.isError) return <ListErrorState title="Couldn't load budget" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  if (!q.data) return <div className="text-xs text-[#6B7280] p-3">Loading…</div>;

  const { header, lines } = q.data.budget;
  if (header.voided_at) return <div className="rounded-[3px] border border-[#FEE2E2] bg-[#FFF5F5] p-3 text-xs text-[#B91C1C]">This budget was voided.</div>;

  // Build lookup: accountId:month → amount_cents
  const existing = new Map<string, number>(lines.map((l: ScentsxBudgetLine) => [`${l.account_id}:${l.month}`, l.amount_cents]));
  // All accounts in this budget
  const onFile = [...new Map(lines.map((l: ScentsxBudgetLine) => [l.account_id, l])).values()];
  // Accounts added from the chart of accounts that have no saved cells yet (QBO: add any account row to the budget grid).
  const chartAccts = chart.data?.accounts ?? [];
  const extra = added
    .filter((id) => !onFile.some((l) => l.account_id === id))
    .map((id) => chartAccts.find((a) => a.id === id))
    .filter((a): a is NonNullable<typeof a> => Boolean(a))
    .map((a) => ({ ...a, account_id: a.id } as unknown as ScentsxBudgetLine));
  const accts = [...onFile, ...extra];
  const pickable = chartAccts.filter((a) => !accts.some((l) => l.account_id === a.id));

  const getCell = (accountId: string, month: number) => {
    const k = `${accountId}:${month}`;
    return k in edits ? edits[k]! : String((existing.get(k) ?? 0) / 100);
  };
  const setCell = (accountId: string, month: number, v: string) =>
    setEdits((prev) => ({ ...prev, [`${accountId}:${month}`]: v }));

  const rowTotal = (accountId: string) => Array.from({ length: 12 }, (_, i) => {
    const v = parseFloat(getCell(accountId, i + 1));
    return isNaN(v) ? 0 : Math.round(v * 100);
  }).reduce((a, b) => a + b, 0);
  /** Year total of one budget row (renders dollars, never the account id). */
  const yearTotalOf = (row: { account_id: string }) => rowTotal(row.account_id);

  const doSave = async () => {
    const linesMod = Object.entries(edits).map(([k, v]) => {
      const [accountId, mo] = k.split(":");
      return { account_id: accountId!, month: parseInt(mo!, 10), amount_cents: Math.round(parseFloat(v) * 100 || 0) };
    });
    if (!linesMod.length) { pushToast("No changes to save", "info"); return; }
    setSaving(true);
    try {
      await setScentsxBudgetLines(budgetId, linesMod);
      await qc.invalidateQueries({ queryKey: ["scentsx", "budget", budgetId] });
      setEdits({});
      pushToast("Budget saved", "success");
    } catch (e) { pushToast(userFacingApiError(e, "Save failed"), "error"); } finally { setSaving(false); }
  };

  const doCopyActuals = async () => {
    try {
      const { copied } = await copyScentsxBudgetFromActuals(budgetId);
      await qc.invalidateQueries({ queryKey: ["scentsx", "budget", budgetId] });
      setEdits({});
      pushToast(`Copied ${copied} actuals into budget`, "success");
    } catch (e) { pushToast(userFacingApiError(e, "Copy failed"), "error"); }
  };

  const doSpreadEvenly = async (accountId: string) => {
    const total = rowTotal(accountId);
    if (!total) { pushToast("Enter an annual total first (edit any cell, then spread)", "info"); return; }
    try {
      await spreadScentsxBudgetEvenly(budgetId, accountId, total);
      await qc.invalidateQueries({ queryKey: ["scentsx", "budget", budgetId] });
      setEdits((prev) => { const n = { ...prev }; for (let m = 1; m <= 12; m++) delete n[`${accountId}:${m}`]; return n; });
      pushToast("Spread evenly across 12 months", "success");
    } catch (e) { pushToast(userFacingApiError(e, "Spread failed"), "error"); }
  };

  const doVoid = async () => {
    const reason = voidReason.trim();
    if (!reason) { pushToast("Type why this budget is voided", "error"); return; }
    try {
      await voidScentsxBudget(budgetId, reason);
      await qc.invalidateQueries({ queryKey: ["scentsx", "budgets"] });
      pushToast("Budget voided", "success");
      onVoided();
    } catch (e) { pushToast(userFacingApiError(e, "Void failed"), "error"); }
  };

  return (
    <div className="rounded-[3px] border border-[#E5E7EB] bg-white" data-testid="budget-entry-grid">
      <div className="flex items-center gap-2 border-b border-[#E5E7EB] px-3 py-2">
        <span className="text-section-header font-bold uppercase text-[#4B5563]">{header.name} · {header.fiscal_year}</span>
        <span className="text-xs text-[#6B7280]">{accts.length} account(s) · {lines.length} cell(s)</span>
        <div className="ml-auto flex gap-1">
          <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={() => void doCopyActuals()} data-testid="budget-copy-actuals">Copy from actuals</Button>
          <Button type="button" className="h-[26px] px-2 text-xs" onClick={() => void doSave()} disabled={!Object.keys(edits).length || saving} data-testid="budget-save">Save changes</Button>
          <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs text-[#B91C1C]" onClick={() => setVoiding((v) => !v)} data-testid="budget-void">Void</Button>
        </div>
      </div>
      {voiding ? (
        <div className="flex items-center gap-2 border-b border-[#E5E7EB] bg-[#FFF5F5] px-3 py-2 text-xs">
          <label htmlFor="budget-void-reason" className="font-semibold text-[#B91C1C]">Void reason</label>
          <input id="budget-void-reason" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} className="h-[26px] flex-1 rounded-[3px] border border-[#E5E7EB] bg-[#F9FAFB] px-2" data-testid="budget-void-reason" />
          <Button type="button" className="h-[26px] px-2 text-xs" onClick={() => void doVoid()} data-testid="budget-void-confirm">Void budget</Button>
        </div>
      ) : null}
      <div className="flex items-center gap-2 border-b border-[#E5E7EB] px-3 py-2 text-xs">
        <label htmlFor="budget-add-account" className="font-semibold text-[#4B5563]">Add account</label>
        <select id="budget-add-account" value={pick} onChange={(e) => setPick(e.target.value)} className="h-[26px] min-w-[260px] rounded-[3px] border border-[#E5E7EB] bg-[#F9FAFB] px-2" data-testid="budget-add-account">
          <option value="">Choose an account…</option>
          {pickable.map((a) => <option key={a.id} value={a.id}>{formatAccountDisplayLabel(a, { showNumber: false })} ({a.account_type})</option>)}
        </select>
        <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" disabled={!pick} onClick={() => { setAdded((p) => [...p, pick]); setPick(""); }} data-testid="budget-add-account-btn">Add row</Button>
      </div>
      {accts.length === 0 ? (
        <div className="p-4 text-center text-xs text-[#6B7280]">
          No accounts in this budget yet.{" "}
          <button type="button" className="text-[#14314F] underline" onClick={() => void doCopyActuals()} data-testid="budget-copy-actuals-empty">
            Copy from actuals
          </button>{" "}
          to populate it, or pick an account in Add account above.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB]">
                <th className="px-3 py-1.5 text-left text-section-header font-bold uppercase text-[#4B5563]">Account</th>
                {MONTHS.map((m) => <th key={m} className="px-1.5 py-1.5 text-right text-section-header font-bold uppercase text-[#4B5563] min-w-[80px]">{m}</th>)}
                <th className="px-3 py-1.5 text-right text-section-header font-bold uppercase text-[#4B5563]">Total</th>
                <th className="px-2 py-1.5 text-center text-section-header font-bold uppercase text-[#4B5563]">Spread</th>
              </tr>
            </thead>
            <tbody>
              {accts.map((a: ScentsxBudgetLine) => (
                <tr key={a.account_id} className="border-b border-[#F3F4F6] last:border-0 hover:bg-[#F9FAFB]">
                  <td className="px-3 py-1 font-medium text-[#111827] whitespace-nowrap">
                    <a href={`/perfume?tab=books&account=${encodeURIComponent(a.account_id)}`} className="text-[#14314F] underline">{a.account_name}</a>
                  </td>
                  {Array.from({ length: 12 }, (_, i) => (
                    <td key={i} className="px-0.5 py-0.5">
                      <input
                        type="number"
                        step="0.01"
                        value={getCell(a.account_id, i + 1)}
                        onChange={(e) => setCell(a.account_id, i + 1, e.target.value)}
                        className="w-full rounded border border-[#E5E7EB] px-1 py-0.5 text-right tabular-nums text-xs focus:border-[#1B2333] focus:outline-none"
                        data-testid={`budget-cell-${a.account_id}-${i + 1}`}
                      />
                    </td>
                  ))}
                  <td className="px-3 py-1 text-right tabular-nums font-semibold text-[#111827]">
                    {money(yearTotalOf(a))}
                  </td>
                  <td className="px-2 py-1 text-center">
                    <button type="button" className="text-section-header text-[#14314F] underline"
                      onClick={() => void doSpreadEvenly(a.account_id)}
                      title="Spread current total evenly across 12 months"
                      data-testid={`budget-spread-${a.account_id}`}>
                      ÷12
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Budget vs Actual comparison: month columns + YTD, $ variance + % variance. */
function BudgetVsActualView({ budgetId }: { budgetId: string }) {
  const { pushToast } = useToast();
  const q = useQuery({ queryKey: ["scentsx", "budget-vs-actual", budgetId], queryFn: () => getScentsxBudgetVsActual(budgetId) });
  const [month, setMonth] = useState<number | null>(null); // null = show all months

  if (q.isError) return <ListErrorState title="Couldn't load Budget vs Actual" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  if (!q.data) return <div className="text-xs text-[#6B7280] p-3">Loading…</div>;

  const { report } = q.data;
  const { rows } = report as { rows: ScentsxBudgetVsActual["rows"] };

  return (
    <div className="rounded-[3px] border border-[#E5E7EB] bg-white" data-testid="budget-vs-actual">
      <div className="flex items-center gap-2 border-b border-[#E5E7EB] px-3 py-2">
        <span className="text-section-header font-bold uppercase text-[#4B5563]">
          Budget vs Actual · {report.name} · {report.fiscal_year}
        </span>
        <span className="ml-1 text-xs text-[#6B7280]">as of {report.as_of}</span>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-xs text-[#6B7280]">Month:</span>
          <select value={month ?? "ytd"} onChange={(e) => setMonth(e.target.value === "ytd" ? null : parseInt(e.target.value, 10))}
            className="rounded border border-[#E5E7EB] px-1.5 py-0.5 text-xs" data-testid="bva-month-select">
            <option value="ytd">YTD</option>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
          <Button type="button" variant="secondary" className="h-[26px] px-2 text-xs" onClick={() => { downloadScentsxBudgetVsActualXlsx(budgetId).catch((e) => pushToast(userFacingApiError(e, "Export failed"), "error")); }} data-testid="bva-export-xlsx">Export Excel</Button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[#E5E7EB]">
              <th className="px-3 py-1.5 text-left text-section-header font-bold uppercase text-[#4B5563]">Account</th>
              <th className="px-3 py-1.5 text-right text-section-header font-bold uppercase text-[#4B5563]">Budget</th>
              <th className="px-3 py-1.5 text-right text-section-header font-bold uppercase text-[#4B5563]">Actual</th>
              <th className="px-3 py-1.5 text-right text-section-header font-bold uppercase text-[#4B5563]">$ Variance</th>
              <th className="px-3 py-1.5 text-right text-section-header font-bold uppercase text-[#4B5563]">% Variance</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const bud = month !== null ? (r.budget_by_month[month - 1] ?? 0) : r.budget_ytd;
              const act = month !== null ? (r.actual_by_month[month - 1] ?? 0) : r.actual_ytd;
              const diff = act - bud;
              const diffPct = bud !== 0 ? Math.round((diff / bud) * 10000) / 100 : null;
              return (
                <tr key={r.account_id} className="border-b border-[#F3F4F6] last:border-0 hover:bg-[#F9FAFB]">
                  <td className="px-3 py-1.5 font-medium text-[#111827]">
                    <a href={`/perfume?tab=books&account=${encodeURIComponent(r.account_id)}`} className="text-[#14314F] underline" data-testid={`bva-acct-${r.account_id}`}>{r.account_name}</a>
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-[#374151]" data-testid={`bva-budget-${r.account_id}`}>{money(bud)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-[#374151]" data-testid={`bva-actual-${r.account_id}`}>{money(act)}</td>
                  <td className={`px-3 py-1.5 text-right tabular-nums font-semibold ${diff === 0 ? "text-[#374151]" : diff > 0 ? "text-[#15803D]" : "text-[#B91C1C]"}`}
                    data-testid={`bva-var-${r.account_id}`}>{diff >= 0 ? "+" : ""}{money(diff)}</td>
                  <td className={`px-3 py-1.5 text-right tabular-nums ${diff === 0 ? "text-[#374151]" : diff > 0 ? "text-[#15803D]" : "text-[#B91C1C]"}`}
                    data-testid={`bva-pct-${r.account_id}`}>{pct(diffPct)}</td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr><td colSpan={5} className="px-3 py-4 text-center text-[#6B7280]">No budget lines yet. Add entries in the Entry grid tab.</td></tr>
            )}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t border-[#E5E7EB] bg-[#F9FAFB]">
                <td className="px-3 py-1.5 font-semibold text-[#111827]">Total</td>
                {(["budget_ytd", "actual_ytd"] as const).map((k) => {
                  const total = rows.reduce((s, r) => s + (month !== null ? (k === "budget_ytd" ? (r.budget_by_month[month - 1] ?? 0) : (r.actual_by_month[month - 1] ?? 0)) : r[k]), 0);
                  return <td key={k} className="px-3 py-1.5 text-right tabular-nums font-semibold">{money(total)}</td>;
                })}
                {(() => {
                  const totBud = rows.reduce((s, r) => s + (month !== null ? (r.budget_by_month[month - 1] ?? 0) : r.budget_ytd), 0);
                  const totAct = rows.reduce((s, r) => s + (month !== null ? (r.actual_by_month[month - 1] ?? 0) : r.actual_ytd), 0);
                  const totDiff = totAct - totBud;
                  const totPct = totBud !== 0 ? Math.round((totDiff / totBud) * 10000) / 100 : null;
                  return (
                    <>
                      <td className={`px-3 py-1.5 text-right tabular-nums font-semibold ${totDiff >= 0 ? "text-[#15803D]" : "text-[#B91C1C]"}`}>{totDiff >= 0 ? "+" : ""}{money(totDiff)}</td>
                      <td className={`px-3 py-1.5 text-right tabular-nums font-semibold ${totDiff >= 0 ? "text-[#15803D]" : "text-[#B91C1C]"}`}>{pct(totPct)}</td>
                    </>
                  );
                })()}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
