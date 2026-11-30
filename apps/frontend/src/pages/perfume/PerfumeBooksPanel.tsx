/**
 * SCENTSX-BOOKS — ScentsX LLC's books inside the TIO Perfumes workspace (owner 2026-11-26 20:13 CT "Own company, same
 * engine"; 20:16 CT "complete wiring to ledgers liabilities assets"). Shows the company, its chart of accounts with the
 * role each account plays for the poster, and each account's posted balance.
 * TABLE_DATE_OMIT: a chart of accounts lists accounts, not dated events — the balance is "all posted entries to date". Read-only: accounts are added through the
 * chart migration / Accounting; journal entries come from the posting engine, never typed here.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useCompanyContext } from "../../contexts/CompanyContext";
import { switchIdentityCompany } from "../../api/identity";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { KpiCard } from "../../components/layout/KpiCard";
import { getScentsxAccountRegister, getScentsxBudgetYtdKpi, getScentsxCompany, getScentsxPendingMoves, type ScentsxRegisterLine, listScentsxAccounts, postScentsxPendingMoves, type ScentsxAccount } from "../../api/scentsx";
import { Button } from "../../components/Button";
import { useToast } from "../../components/Toast";
import { userFacingApiError } from "../../lib/api-error-message";
import { tr } from "./perfumeI18n";
import { ScentsxDepositsPanel } from "./ScentsxDepositsPanel";
import { ScentsxDailyReportPanel } from "./ScentsxDailyReportPanel";
import { ScentsxSalesReport } from "./ScentsxSalesReport";
import { ScentsxItemAccountsBlock } from "./ScentsxItemAccounts";
import { ScentsxItemBooks } from "./ScentsxItemBooks";
import { PerfumeConcCheck } from "./PerfumeConcCheck";
import { getScentsxSubledgerTieOut, type ScentsxSubledgerTieRow } from "../../api/scentsx";
import { formatAccountDisplayLabel } from "../../lib/show-account-numbers";
import { useShowAccountNumbers } from "../../lib/useShowAccountNumbers";

const DASH = "—";
const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Map a register line's source_transaction_type + id → the right accounting page (forward AND reverse drill). */
function scentsxSourceRoute(type: string | null, id: string | null, jeId: string | null): string {
  const t = (type ?? "").toLowerCase();
  if (t === "invoice" && id) return `/perfume?tab=invoices&open=${encodeURIComponent(id)}`;
  if (t === "customer_payment" && id) return `/perfume?tab=receivables`;
  // Owner 2026-11-29 22:52 CT: a ScentsX bill opens in the perfume Bills page (lines, PO, payments, transaction journal).
  if (t === "bill" && id) return `/perfume?tab=bills&open=${encodeURIComponent(id)}`;
  // A bill payment opens its journal entry inside perfume — that page links the bill (lines, PO, every payment).
  if (t === "bill_payment" && jeId) return `/perfume?tab=journal&open=${encodeURIComponent(jeId)}`;
  if (t === "credit_memo" && id) return `/perfume?tab=receivables`;
  if (t === "bank_deposit" && id) return `/banking/deposits/${id}`;
  if (t === "expense") return jeId ? `/perfume?tab=journal&open=${encodeURIComponent(jeId)}` : "/perfume?tab=expenses";
  if (t === "perfume_stock_move") return "/perfume?tab=moves";
  if ((t === "journal_entry" || t === "manual_je") && id) return `/perfume?tab=journal&open=${encodeURIComponent(id)}`;
  if (jeId) return `/perfume?tab=journal&open=${encodeURIComponent(jeId)}`;
  return "/perfume?tab=journal";
}
const DEBIT_NORMAL = new Set(["Asset", "Expense", "CostOfGoodsSold", "OtherExpense"]);
/** Balance on the account's normal side (debit-normal for assets and expenses, credit-normal otherwise). */
export const normalBalance = (a: Pick<ScentsxAccount, "account_type" | "debit_cents" | "credit_cents">) =>
  DEBIT_NORMAL.has(a.account_type) ? Number(a.debit_cents) - Number(a.credit_cents) : Number(a.credit_cents) - Number(a.debit_cents);

export function PerfumeBooksPanel() {
  const co = useQuery({ queryKey: ["scentsx", "company"], queryFn: getScentsxCompany });
  const accts = useQuery({ queryKey: ["scentsx", "accounts"], queryFn: listScentsxAccounts });
  const [showNumbers, setShowNumbers] = useShowAccountNumbers();
  const [openAcct, setOpenAcct] = useState<ScentsxAccount | null>(null);
  // Reverse route: /perfume?tab=books&account=<id> (Budget vs Actual, budget grid) opens that account's register.
  const wantAcct = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("account") : null;
  const [wantHandled, setWantHandled] = useState(false);
  if (!wantHandled && wantAcct && accts.data && !openAcct) {
    const hit = accts.data.accounts.find((a) => a.id === wantAcct);
    setWantHandled(true);
    if (hit) setOpenAcct(hit);
  }
  const { selectedCompanyId, setSelectedCompany } = useCompanyContext();
  const queryClient = useQueryClient();
  const onScentsx = Boolean(co.data && selectedCompanyId === co.data.company.id);
  const openScentsxBooks = async () => {
    const id = co.data?.company.id;
    if (!id) return;
    try {
      await switchIdentityCompany({ target_company_id: id, confirm: true });
      setSelectedCompany(id);
      await queryClient.invalidateQueries();
    } catch (e) { pushToast(userFacingApiError(e, "Could not open ScentsX's books"), "error"); }
  };
  const pending = useQuery({ queryKey: ["scentsx", "pending-moves"], queryFn: getScentsxPendingMoves });
  const budgetKpi = useQuery({ queryKey: ["scentsx", "budget-ytd-kpi"], queryFn: getScentsxBudgetYtdKpi });
  const { pushToast } = useToast();
  const postNow = async () => {
    try {
      const { result } = await postScentsxPendingMoves();
      if (result.failed.length) pushToast(`${result.posted} posted · ${result.failed.length} failed: ${result.failed[0]!.error}`, "error");
      else pushToast(`${result.posted} stock move(s) posted to the books`, "success");
      void pending.refetch(); void accts.refetch();
    } catch (e) { pushToast(userFacingApiError(e, "Not posted"), "error"); }
  };
  if (co.isError) return <ListErrorState title={tr("scentsx.books.error", "Couldn't load ScentsX's books")} status={0} message={(co.error as Error)?.message} onRetry={() => void co.refetch()} />;
  const c = co.data?.company;
  // The EIN is a tax number printed as text, not a record to open — so it is not an EntityLink.
  const ein = c?.tax_id ?? null;
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <div className="space-y-3" data-testid="scentsx-books-panel">
      <div className="rounded-[3px] border border-[#D8E0E8] bg-white p-3 text-xs">
        <div className="text-card-title">{c ? `${c.legal_name} · ${c.short_name ?? ""}` : "…"}</div>
        <div className="mt-1 text-[#64748B]">{tr("scentsx.books.note", "Its own company in the accounting engine — its books never mix with USMCA, Transportation or Trucking.")}</div>
        <div className="mt-1">{tr("scentsx.books.ein", "EIN")}: {ein ?? tr("scentsx.books.ein_missing", "not entered yet")}</div>
      </div>
      <div className="flex flex-wrap items-center gap-2 rounded-[3px] border border-[#D8E0E8] bg-white p-2 text-xs" data-testid="scentsx-books-pages">
        {onScentsx ? (
          <>
            <span className="font-semibold">{tr("scentsx.books.pages", "ScentsX books")}:</span>
            {/* Every ScentsX book page lives INSIDE the perfume workspace (owner 22:52 CT "the linkage"). */}
            {([["receivables", "Invoices & receivables"], ["bills", "Bills"], ["payables", "Payables"], ["journal", "Journal entries"], ["gl", "General ledger"],
              ["statements", "Profit & loss · Balance sheet · Trial balance"], ["salestax", "Sales tax"], ["banking", "Banking"]] as const).map(([tab, label]) => (
              <Link key={tab} to={`/perfume?tab=${tab}`} className="text-[#14314F] underline">{tr(`scentsx.books.page_${tab}`, label)}</Link>
            ))}
          </>
        ) : (
          <>
            <span className="text-[#64748B]">{tr("scentsx.books.not_selected", "The Accounting pages are showing another company.")}</span>
            <Button type="button" className="h-[28px] px-2 text-xs" onClick={() => void openScentsxBooks()} disabled={!co.data} data-testid="scentsx-books-use">
              {tr("scentsx.books.use", "Open ScentsX's books")}</Button>
          </>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-6">
        <KpiCard label={tr("scentsx.books.kpi_accounts", "Accounts")} number={String(c?.accounts ?? 0)} onClick={() => jump("scentsx-chart")} />
        <KpiCard label={tr("scentsx.books.kpi_roles", "Poster roles bound")} number={String(c?.roles ?? 0)} onClick={() => jump("scentsx-chart")} />
        <KpiCard label={tr("scentsx.books.kpi_periods", "Accounting periods")} number={String(c?.periods ?? 0)} onClick={() => jump("scentsx-chart")} />
        <KpiCard label={tr("scentsx.books.kpi_customers", "Customers linked")} number={String(c?.customers_linked ?? 0)} to="/perfume?tab=customers" />
        <KpiCard label={tr("scentsx.books.kpi_vendors", "Vendors linked")} number={String(c?.vendors_linked ?? 0)} to="/perfume?tab=vendors" />
        {budgetKpi.data?.kpi ? (
          <KpiCard
            label={tr("scentsx.books.kpi_budget", `FY${budgetKpi.data.kpi.fiscal_year} net income YTD · budget ${money(budgetKpi.data.kpi.budget_ytd_cents)}`)}
            number={money(budgetKpi.data.kpi.actual_ytd_cents)}
            to="/perfume?tab=budgets"
            data-testid="scentsx-books-kpi-budget"
          />
        ) : (
          <KpiCard label={tr("scentsx.books.kpi_budget_none", "Budget vs Actual — no budget this year, make one")} number="—" to="/perfume?tab=budgets" />
        )}
      </div>
      <div className="flex items-center gap-2 rounded-[3px] border border-[#D8E0E8] bg-white p-2 text-xs" data-testid="scentsx-books-pending">
        <span>{tr("scentsx.books.pending", "Stock moves not yet in the books")}: <b className="tabular-nums">{pending.isError ? "?" : (pending.data?.pending ?? 0).toLocaleString()}</b></span>
        <span className="text-[#64748B]">{tr("scentsx.books.pending_note", "Each receipt, shipment, transfer, count and write-down posts automatically every 5 minutes.")}</span>
        <Button type="button" variant="secondary" className="ml-auto h-[30px] px-3 text-xs" disabled={!pending.data?.pending} onClick={() => void postNow()} data-testid="scentsx-books-post-now">
          {tr("scentsx.books.post_now", "Post now")}</Button>
      </div>
      <SubledgerTieOut showNumbers={showNumbers} />
      <ScentsxDailyReportPanel />
      <ScentsxDepositsPanel />
      <ScentsxItemAccountsBlock />
      <ScentsxItemBooks />
      <PerfumeConcCheck />
      <ScentsxSalesReport />
      {c && c.periods === 0 ? (
        <div className="rounded-[3px] border border-[#F59E0B] bg-[#FFFBEB] p-2 text-xs" data-testid="scentsx-books-no-period">
          {tr("scentsx.books.no_period", "No accounting periods are set up yet, so no month can be closed or locked. Entries still post by date; the books start date and the opening balances are yours to enter.")}
        </div>
      ) : null}
      <div id="scentsx-chart" className="space-y-1">
        <label className="flex items-center gap-1 text-xs text-[#64748B]">
          <input type="checkbox" checked={showNumbers} onChange={(e) => setShowNumbers(e.target.checked)} data-testid="scentsx-books-show-numbers" />
          {tr("scentsx.books.show_numbers", "Show account numbers")}
        </label>
        {accts.isError ? (
          <ListErrorState title={tr("scentsx.books.chart_error", "Couldn't load the chart of accounts")} status={0} message={(accts.error as Error)?.message} onRetry={() => void accts.refetch()} />
        ) : (
          <ParityTable<ScentsxAccount> selectable
            cardTitle title={tr("scentsx.books.chart", "Chart of accounts")}
            rows={accts.data?.accounts ?? []}
            rowKey={(a) => a.id}
            loading={accts.isLoading}
            storageKey="scentsx-chart-v1"
            exportFilename="ScentsX chart of accounts"
            exportExcel
            emptyText="No accounts."
            columns={[
              { key: "account_name", label: "Account", sortable: true, render: (a) => (
                <span className={a.parent_account_id ? "pl-4" : ""} data-testid={a.parent_account_id ? `scentsx-books-sub-${a.id}` : undefined}>
                  {a.parent_account_id ? <span aria-hidden="true" className="text-[#64748B]">{"↳ "}</span> : null}
                  <button type="button" className="font-semibold text-[#14314F] underline" onClick={() => setOpenAcct(openAcct?.id === a.id ? null : a)} data-testid={`scentsx-books-acct-${a.id}`}>
                    {formatAccountDisplayLabel(a, { showNumber: showNumbers })}</button>
                </span>) },
              // QuickBooks "Is sub-account of": the parent each sub-account rolls up to (owner 11-27 22:05 CT inventory / COGS by category).
              { key: "parent", label: "Sub-account of", sortable: true, render: (a) => {
                const p = a.parent_account_id ? accts.data?.accounts?.find((x) => x.id === a.parent_account_id) : null;
                return p ? formatAccountDisplayLabel(p, { showNumber: showNumbers }) : DASH;
              }, exportValue: (a) => accts.data?.accounts?.find((x) => x.id === a.parent_account_id)?.account_name ?? "" },
              { key: "account_type", label: "Type", sortable: true },
              { key: "account_subtype", label: "Detail type", sortable: true, render: (a) => a.account_subtype ?? DASH },
              { key: "roles", label: "Poster role", sortable: true, render: (a) => (a.roles.length ? a.roles.join(", ") : DASH) },
              { key: "balance", label: "Posted balance", sortable: true, cellClass: "text-right tabular-nums", render: (a) => money(normalBalance(a)) },
            ]}
          />
        )}
      </div>
      {openAcct ? <AccountRegister account={openAcct} label={formatAccountDisplayLabel(openAcct, { showNumber: showNumbers })} /> : null}
    </div>
  );
}

/** The opened account's register — every posted ScentsX line on it, from the same journal the reports read. */
function AccountRegister({ account, label }: { account: ScentsxAccount; label: string }) {
  const reg = useQuery({ queryKey: ["scentsx", "register", account.id], queryFn: () => getScentsxAccountRegister(account.id) });
  if (reg.isError) return <ListErrorState title={tr("scentsx.books.reg_error", "Couldn't load the register")} status={0} message={(reg.error as Error)?.message} onRetry={() => void reg.refetch()} />;
  return (
    <ParityTable<ScentsxRegisterLine> selectable
      cardTitle title={`${tr("scentsx.books.register", "Register")} · ${label}`}
      rows={reg.data?.lines ?? []}
      rowKey={(l) => l.posting_id}
      loading={reg.isLoading}
      storageKey="scentsx-register-v1"
      exportFilename={`ScentsX register ${account.account_name}`}
      exportExcel
      emptyText="Nothing posted to this account yet."
      columns={[
        { key: "entry_date", label: "Entry date", sortable: true, render: (l) => new Date(`${l.entry_date}T12:00:00`).toLocaleDateString("en-US") },
        { key: "memo", label: "Memo", sortable: true, render: (l) => l.memo ?? DASH },
        { key: "source_transaction_type", label: "From", sortable: true, render: (l) => {
            const label = (l.source_transaction_type ?? "journal entry").replace(/_/g, " ");
            const route = scentsxSourceRoute(l.source_transaction_type, l.source_transaction_id, l.journal_entry_id);
            return <Link className="underline text-[#14314F]" to={route}>{label}</Link>;
          }, exportValue: (l) => (l.source_transaction_type ?? "journal entry").replace(/_/g, " ") },
        { key: "debit", label: "Debit", sortable: true, cellClass: "text-right tabular-nums", render: (l) => (l.debit_or_credit === "debit" ? money(Number(l.amount_cents)) : "") },
        { key: "credit", label: "Credit", sortable: true, cellClass: "text-right tabular-nums", render: (l) => (l.debit_or_credit === "credit" ? money(Number(l.amount_cents)) : "") },
      ]}
    />
  );
}

const SUB_LINK: Record<string, string> = {
  ar: "/perfume?tab=receivables",
  ap: "/perfume?tab=payables",
  inventory: "/perfume?tab=moves",
  sales_tax: "/perfume?tab=salestax",
  deposits: "/perfume?tab=banking",
  loans: "/perfume?tab=loans",
};

/** Month-end control: GL balance vs independent sub-ledger for all 6 key balance-sheet accounts. */
function SubledgerTieOut({ showNumbers }: { showNumbers: boolean }) {
  const q = useQuery({ queryKey: ["scentsx", "subledger-tieout"], queryFn: getScentsxSubledgerTieOut });
  if (q.isError) return <ListErrorState title={tr("scentsx.books.tieout_err", "Couldn't load the tie-out")} status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  if (!q.data) return null;
  const { as_of, rows, all_tie } = q.data.tie_out;
  return (
    <div className="rounded-[3px] border border-[#E5E7EB] bg-white" data-testid="scentsx-books-subledger-tieout">
      <div className="flex items-center gap-2 border-b border-[#E5E7EB] px-3 py-2">
        <span className="text-section-header font-bold uppercase tracking-wide text-[#4B5563]">
          {tr("scentsx.books.tieout_title", "Sub-ledger tie-out")} · {as_of}
        </span>
        <span className={`ml-auto text-xs font-semibold ${all_tie ? "text-[#16A34A]" : "text-[#B91C1C]"}`}
          data-testid="scentsx-books-tieout-status">
          {all_tie ? tr("scentsx.books.tieout_all_ok", "All accounts tie") : tr("scentsx.books.tieout_gap", "Discrepancy found")}
        </span>
      </div>
      <ParityTable<ScentsxSubledgerTieRow> selectable
        rows={rows} rowKey={(r) => r.key} storageKey="scentsx-subledger-tieout-v1" exportFilename="ScentsX sub-ledger tie-out"
        columns={[
          { key: "account_name", label: "Account", className: "text-left", cellClass: "text-left font-medium",
            render: (r) => formatAccountDisplayLabel({ account_number: r.account_number ?? "", account_name: r.account_name }, { showNumber: showNumbers }), exportValue: (r) => r.account_name },
          { key: "gl_cents", label: "GL Balance", kind: "number", cellClass: "text-right tabular-nums",
            render: (r) => <Link className="text-[#14314F] underline" to="/perfume?tab=statements" data-testid={`scentsx-tieout-gl-${r.key}`}>{money(r.gl_cents)}</Link>, exportValue: (r) => r.gl_cents / 100 },
          { key: "subledger_cents", label: "Sub-ledger", kind: "number", cellClass: "text-right tabular-nums",
            render: (r) => <Link className="text-[#14314F] underline" to={SUB_LINK[r.key] ?? "#"} data-testid={`scentsx-tieout-sub-${r.key}`}>{money(r.subledger_cents)}</Link>, exportValue: (r) => r.subledger_cents / 100 },
          { key: "difference_cents", label: "Difference", kind: "number", cellClass: "text-right tabular-nums",
            render: (r) => <span className={r.ties ? "text-[#15803D]" : "font-semibold text-[#B91C1C]"} data-testid={`scentsx-tieout-diff-${r.key}`}>{r.ties ? DASH : money(r.difference_cents)}</span>, exportValue: (r) => r.difference_cents / 100 },
          { key: "ties", label: "Status", render: (r) => (
            <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-section-header font-semibold uppercase ${r.ties ? "bg-[#DCFCE7] text-[#15803D]" : "bg-[#FEE2E2] text-[#B91C1C]"}`}
              data-testid={`scentsx-tieout-badge-${r.key}`}>{r.ties ? tr("scentsx.books.tie", "Tie") : tr("scentsx.books.gap", "Gap")}</span>
          ), exportValue: (r) => (r.ties ? "Tie" : "Gap") },
        ]}
      />
    </div>
  );
}

