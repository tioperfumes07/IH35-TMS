/**
 * L.43.1 — Sales by customer by month. Source: perfume.customer_purchase_history (period_kind month) + ScentsX books
 * when they exist (separate "ScentsX books" column). USD and MXN always in separate queries — never mixed.
 * Each customer name is an EntityLink to the customer profile.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { getPerfumeSalesByMonth, type PerfumeByMonthRow } from "../../api/perfume";
import { DASH, DocLink } from "./perfumeDocParts";
import { tr } from "./perfumeI18n";
import { SelectCombobox } from "../../components/Combobox";

const fmt = (c: number, cur: string) => (c / 100).toLocaleString("en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 });
const shortMonth = (m: string) => new Date(`${m}-02`).toLocaleString("en-US", { month: "short" });

export function PerfumeSalesByMonthPanel() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [cur, setCur] = useState<"USD" | "MXN">("USD");
  const q = useQuery({ queryKey: ["perfume", "sales-by-month", year, cur], queryFn: () => getPerfumeSalesByMonth(year, cur) });
  if (q.isError) return <ListErrorState title={tr("perfume.sbm.error", "Couldn't load sales by month")} status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const months: string[] = d?.months ?? Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
  const withBooks = cur === "USD" && (d?.rows ?? []).some((r) => r.total_books > 0);

  const cols = [
    {
      className: "text-left min-w-[160px]", cellClass: "text-left", key: "customer", label: "Customer", sortable: true,
      render: (r: PerfumeByMonthRow) => (r.company_id ? <DocLink tab="customers" id={r.company_id}>{r.customer}</DocLink> : <span className="text-gray-500 italic">{r.customer}</span>),
      exportValue: (r: PerfumeByMonthRow) => r.customer,
    },
    ...months.map((m) => ({
      key: m, label: shortMonth(m), kind: "number" as const, sortable: true as const,
      cellClass: "text-right tabular-nums",
      render: (r: PerfumeByMonthRow) => { const v = r.amounts[m]; return v ? fmt(v, cur) : DASH; },
      exportValue: (r: PerfumeByMonthRow) => (r.amounts[m] ?? 0) / 100,
    })),
    ...(withBooks ? [{ key: "last_period", label: "Last period", sortable: true as const, cellClass: "text-right tabular-nums", render: (r: { last_period?: string | null; key: string }) => (r.key === "TOTAL" ? "" : r.last_period ?? "—"), exportValue: (r: { last_period?: string | null }) => r.last_period ?? "" },
    {
      key: "total_books", label: "ScentsX books", kind: "number" as const, sortable: true as const,
      cellClass: "text-right tabular-nums text-[#166534]",
      render: (r: PerfumeByMonthRow) => (r.total_books ? fmt(r.total_books, "USD") : DASH),
      exportValue: (r: PerfumeByMonthRow) => r.total_books / 100,
    }] : []),
    {
      key: "total", label: "Total", kind: "number" as const, sortable: true as const,
      cellClass: "text-right tabular-nums font-semibold",
      render: (r: PerfumeByMonthRow) => fmt(r.total, cur),
      exportValue: (r: PerfumeByMonthRow) => r.total / 100,
    },
  ];

  const ctl = "h-[28px] rounded-sm border border-[#C6D1DC] px-1 text-xs";
  const years = Array.from({ length: 8 }, (_, i) => thisYear - 7 + i + 1).reverse();

  return (
    <div className="space-y-3" data-testid="perfume-sales-by-month-panel">
      <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3">
        <div className="flex flex-wrap items-end gap-2 text-xs">
          <div className="text-card-title">{tr("perfume.sbm.title", "Sales by customer by month")}</div>
          <label>{tr("perfume.sbm.year", "Year")}
            <SelectCombobox className={`${ctl} block`} value={year} onChange={(e) => setYear(Number(e.target.value))} data-testid="perfume-sbm-year">
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </SelectCombobox>
          </label>
          <label>{tr("perfume.sbm.currency", "Currency")}
            <SelectCombobox className={`${ctl} block`} value={cur} onChange={(e) => setCur(e.target.value as "USD" | "MXN")} data-testid="perfume-sbm-currency">
              <option value="USD">{"USD — USA store + ScentsX"}</option><option value="MXN">{"MXN — Mexico"}</option>
            </SelectCombobox>
          </label>
          <span className="text-[#64748B]">{cur === "MXN" ? tr("perfume.sbm.mxn_note", "Mexico customers — annual data, no monthly breakdown.") : tr("perfume.sbm.usd_note", "USA store monthly purchases. 'ScentsX books' = issued invoices from TIO's own system.")}</span>
        </div>
        <ParityTable<PerfumeByMonthRow> selectable
          rows={d?.rows ?? []} rowKey={(r) => r.key} loading={q.isLoading}
          storageKey={`perfume-sales-by-month-${cur}-v1`} exportFilename={`TIO sales by month ${year} ${cur}`} exportExcel
          emptyText={`No ${cur} purchase history for ${year}.`}
          columns={cols as Parameters<typeof ParityTable>[0]["columns"]}
        />
        {d ? (
          <div className="border-t border-[#E5E7EB] pt-2 text-xs font-semibold text-[#1F2A44]" data-testid="perfume-sbm-grand">
            {`Total: ${fmt(d.grand_totals.total, cur)}${withBooks ? ` · ScentsX books: ${fmt(d.grand_totals.total_books, "USD")}` : ""}`}
          </div>
        ) : null}
      </section>
    </div>
  );
}
