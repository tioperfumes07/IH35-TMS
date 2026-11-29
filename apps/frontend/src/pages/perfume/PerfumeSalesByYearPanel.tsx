/**
 * L.43.1 — Sales by customer by year. Last 5 calendar years side by side + growth %.
 * Source: perfume.customer_purchase_history. USD and MXN always in separate queries — never mixed.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { getPerfumeSalesByYear, type PerfumeByYearRow } from "../../api/perfume";
import { DASH, DocLink } from "./perfumeDocParts";
import { tr } from "./perfumeI18n";
import { SelectCombobox } from "../../components/Combobox";

const fmt = (c: number, cur: string) => (c / 100).toLocaleString("en-US", { style: "currency", currency: cur, maximumFractionDigits: 0 });

export function PerfumeSalesByYearPanel() {
  const [cur, setCur] = useState<"USD" | "MXN">("USD");
  const q = useQuery({ queryKey: ["perfume", "sales-by-year", cur], queryFn: () => getPerfumeSalesByYear(cur) });
  if (q.isError) return <ListErrorState title={tr("perfume.sby.error", "Couldn't load sales by year")} status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const thisYear = new Date().getFullYear();
  const years: string[] = d?.years ?? Array.from({ length: 5 }, (_, i) => String(thisYear - 4 + i));

  const cols = [
    {
      className: "text-left min-w-[160px]", cellClass: "text-left", key: "customer", label: "Customer", sortable: true,
      render: (r: PerfumeByYearRow) => (r.company_id ? <DocLink tab="customers" id={r.company_id}>{r.customer}</DocLink> : <span className="text-gray-500 italic">{r.customer}</span>),
      exportValue: (r: PerfumeByYearRow) => r.customer,
    },
    ...years.map((y) => ({
      key: y, label: y, kind: "number" as const, sortable: true as const,
      cellClass: "text-right tabular-nums",
      render: (r: PerfumeByYearRow) => { const v = r.years[y]; return v ? fmt(v, cur) : DASH; },
      exportValue: (r: PerfumeByYearRow) => (r.years[y] ?? 0) / 100,
    })),
    { key: "last_period", label: "Last period", sortable: true as const, cellClass: "text-right tabular-nums", render: (r: { last_period?: string | null; key: string }) => (r.key === "TOTAL" ? "" : r.last_period ?? "—"), exportValue: (r: { last_period?: string | null }) => r.last_period ?? "" },
    {
      key: "growth_pct", label: "Growth % (this year so far vs last year)", kind: "number" as const, sortable: true as const,
      cellClass: "text-right tabular-nums",
      render: (r: PerfumeByYearRow) => {
        if (r.growth_pct == null) return DASH;
        const cls = r.growth_pct >= 0 ? "text-[#166534]" : "text-[#9F1239]";
        return <span className={cls}>{r.growth_pct > 0 ? "+" : ""}{r.growth_pct.toFixed(1)}%</span>;
      },
      exportValue: (r: PerfumeByYearRow) => r.growth_pct ?? "",
    },
    {
      key: "total", label: "Total", kind: "number" as const, sortable: true as const,
      cellClass: "text-right tabular-nums font-semibold",
      render: (r: PerfumeByYearRow) => fmt(r.total, cur),
      exportValue: (r: PerfumeByYearRow) => r.total / 100,
    },
  ];

  const ctl = "h-[28px] rounded-sm border border-[#C6D1DC] px-1 text-xs";

  return (
    <div className="space-y-3" data-testid="perfume-sales-by-year-panel">
      <section className="space-y-2 rounded-[3px] border border-[#D8E0E8] bg-white p-3">
        <div className="flex flex-wrap items-end gap-2 text-xs">
          <div className="text-card-title">{tr("perfume.sby.title", "Sales by customer by year")}</div>
          <label>{tr("perfume.sby.currency", "Currency")}
            <SelectCombobox className={`${ctl} block`} value={cur} onChange={(e) => setCur(e.target.value as "USD" | "MXN")} data-testid="perfume-sby-currency">
              <option value="USD">{"USD — USA store"}</option><option value="MXN">{"MXN — Mexico"}</option>
            </SelectCombobox>
          </label>
          <span className="text-[#64748B]">{tr("perfume.sby.note", "Last 5 calendar years. Growth % compares current vs prior year.")}</span>
        </div>
        <ParityTable<PerfumeByYearRow> selectable
          rows={d?.rows ?? []} rowKey={(r) => r.key} loading={q.isLoading}
          storageKey={`perfume-sales-by-year-${cur}-v1`} exportFilename={`TIO sales by year ${cur}`} exportExcel
          emptyText={`No ${cur} purchase history.`}
          columns={cols as Parameters<typeof ParityTable>[0]["columns"]}
        />
        {d ? (
          <div className="border-t border-[#E5E7EB] pt-2 text-xs font-semibold text-[#1F2A44]" data-testid="perfume-sby-grand">
            {`Total: ${fmt(d.grand_totals.total, cur)}`}
            {d.grand_totals.growth_pct != null ? ` · Growth: ${d.grand_totals.growth_pct > 0 ? "+" : ""}${d.grand_totals.growth_pct.toFixed(1)}%` : ""}
          </div>
        ) : null}
      </section>
    </div>
  );
}
