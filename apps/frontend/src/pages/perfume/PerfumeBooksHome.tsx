/**
 * PERFUME — Books home (owner 2026-11-28 21:37 CT "every single module must follow the transp app format, a home page for each module with
 * kpis, relevant data, graphics"). ScentsX LLC's books at a glance, read from its chart of accounts' POSTED balances (GET
 * /api/v1/scentsx/accounts — the same numbers the Books tab and the statements show). Nothing typed, nothing stored. Balances are to date.
 * Grouping: cash = Checking / Savings / Cash on hand / Undeposited Funds subtypes; A/R, A/P, sales tax = the poster's role accounts;
 * inventory = Inventory subtype (1200 and its sub-accounts 1201–1216, 1290 in transit).
 */
import { useQuery } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { listScentsxAccounts, type ScentsxAccount } from "../../api/scentsx";
import { normalBalance } from "./PerfumeBooksPanel";
import { formatAccountDisplayLabel } from "../../lib/show-account-numbers";
import { EntityLink } from "../../components/shared/EntityLink";

const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const CASH = new Set(["Checking", "Savings", "CashOnHand", "Undeposited Funds"]);
const sum = (xs: ScentsxAccount[]) => xs.reduce((a, x) => a + normalBalance(x), 0);
const TYPE_LABEL: Record<string, string> = { Asset: "Assets", Liability: "Liabilities", Equity: "Equity", Income: "Income", OtherIncome: "Other income", CostOfGoodsSold: "Cost of goods sold", Expense: "Expenses", OtherExpense: "Other expense" };

export function PerfumeBooksHome() {
  const q = useQuery({ queryKey: ["scentsx", "accounts"], queryFn: listScentsxAccounts });
  if (q.isError) return <ListErrorState title="Couldn't load the books" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const a = q.data?.accounts ?? [];
  const role = (r: string) => a.filter((x) => (x.roles ?? []).includes(r));
  const type = (...t: string[]) => a.filter((x) => t.includes(x.account_type));
  const income = sum(type("Income")) + sum(type("OtherIncome"));
  const cogs = sum(type("CostOfGoodsSold"));
  const expense = sum(type("Expense")) + sum(type("OtherExpense"));
  const byType = Object.keys(TYPE_LABEL).map((t) => ({ type: TYPE_LABEL[t]!, cents: sum(type(t)) }));
  const live = a.filter((x) => normalBalance(x) !== 0).sort((x, y) => Math.abs(normalBalance(y)) - Math.abs(normalBalance(x)));
  const v = (cents: number) => (q.isLoading ? "…" : money(cents));
  return (
    <div className="space-y-4" data-testid="perfume-books-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <KpiCard label="Cash & bank" number={v(sum(a.filter((x) => CASH.has(x.account_subtype ?? ""))))} to="/perfume?tab=banking" />
        <KpiCard label="Accounts receivable" number={v(sum(role("ar_control")))} to="/perfume?tab=receivables" />
        <KpiCard label="Inventory" number={v(sum(a.filter((x) => x.account_subtype === "Inventory")))} to="/perfume?tab=valuation" />
        <KpiCard label="Accounts payable" number={v(sum(role("ap_control")))} to="/perfume?tab=payables" />
        <KpiCard label="Sales tax payable" number={v(sum(role("sales_tax_payable")))} to="/perfume?tab=salestax" />
        <KpiCard label="Income" number={v(income)} to="/perfume?tab=statements" />
        <KpiCard label="Cost of goods sold" number={v(cogs)} to="/perfume?tab=statements" />
        <KpiCard label="Gross profit" number={v(income - cogs)} to="/perfume?tab=statements" />
        <KpiCard label="Expenses" number={v(expense)} to="/perfume?tab=expenses" />
        <KpiCard label="Net income" number={v(income - cogs - expense)} to="/perfume?tab=statements" />
      </div>
      <section className="rounded-[3px] border border-[#D8E0E8] bg-white p-3">
        <div className="text-card-title mb-2">Balances by account type (posted, to date)</div>
        <div className="h-[240px]" data-testid="perfume-books-bytype">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={byType}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
              <XAxis dataKey="type" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} tickFormatter={(c: number) => money(c).replace(".00", "")} />
              <Tooltip formatter={(c) => money(Number(c))} />
              <Bar dataKey="cents" name="Balance">
                {byType.map((r) => <Cell key={r.type} fill={r.cents < 0 ? "#B91C1C" : "#1B2333"} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <ParityTable selectable
        cardTitle title={`Accounts with a balance (${live.length.toLocaleString("en-US")} of ${a.length.toLocaleString("en-US")})`}
        rows={live}
        rowKey={(x) => x.id}
        loading={q.isLoading}
        storageKey="perfume-books-home-accounts-v1"
        exportFilename="ScentsX accounts with a balance"
        exportExcel
        emptyText="No posted entries yet — every account is at $0.00 (the company opened at $0)."
        columns={[
          { key: "account_name", label: "Account", sortable: true, render: (x) => <EntityLink kind="perfume_account" id={x.id} label={formatAccountDisplayLabel({ account_number: x.account_number, account_name: x.account_name })} />, exportValue: (x) => formatAccountDisplayLabel({ account_number: x.account_number, account_name: x.account_name }) },
          { key: "account_type", label: "Type", sortable: true, render: (x) => TYPE_LABEL[x.account_type] ?? x.account_type },
          { key: "balance", label: "Posted balance", sortable: true, cellClass: "text-right tabular-nums", render: (x) => money(normalBalance(x)) },
        ]}
      />
    </div>
  );
}
