/**
 * SCENTSX B13 — Sales by Customer and Sales by Item for ScentsX LLC, in Books. The numbers come from ScentsX's issued invoices
 * (sales-report.service.ts): drafts and voided invoices are left out; units, cost and margin come from the sales order behind
 * each line. Same books as the P&L.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { DatePicker } from "../../components/forms/DatePicker";
import { getScentsxSalesReport, type ScentsxSalesRow } from "../../api/scentsx";
import { tr } from "./perfumeI18n";
import { usDate } from "./perfumeDocParts";
import { SelectCombobox } from "../../components/Combobox";

const yearStart = () => `${new Date().getFullYear()}-01-01`;
const today = () => new Date().toISOString().slice(0, 10);

function SalesTable({ by, from, to, currency }: { by: "customer" | "item" | "brand"; from: string; to: string; currency?: "USD" | "MXN" }) {
  const q = useQuery({ queryKey: ["scentsx", "sales-report", by, from, to, currency], queryFn: () => getScentsxSalesReport(by, from, to, currency), enabled: !!from && !!to && from <= to });
  const r = q.data?.report;
  const colLabel = by === "customer" ? tr("scentsx.sales.col_customer", "Customer") : by === "brand" ? tr("scentsx.sales.col_brand", "Brand") : tr("scentsx.sales.col_item", "Item");
  const sym = currency === "MXN" ? "MX$" : "$";
  const fmt = (c: number | null) => (c == null ? "—" : (c / 100).toLocaleString("en-US", { style: "currency", currency: currency ?? "USD" }));
  return (
    <>
      {currency && r ? <div className="text-xs text-[#6B7280] mb-1">{currency} · {r.total.invoices} invoices · total {sym}{(r.total.sales_cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}</div> : null}
      {q.isError ? (
        <ListErrorState title={tr("scentsx.sales.error", "Couldn't load sales")} status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />
      ) : (
        <ParityTable<ScentsxSalesRow> selectable
          cardTitle title={currency ? `${currency} — ${colLabel}` : colLabel}
          rows={r?.rows ?? []}
          rowKey={(x) => x.key}
          loading={q.isLoading}
          storageKey={`scentsx-sales-${by}-${currency ?? "all"}-v1`}
          exportFilename={`ScentsX sales by ${by}${currency ? ` (${currency})` : ""}`}
          exportExcel
          emptyText={tr("scentsx.sales.empty", "No issued ScentsX invoice in these dates.")}
          columns={[
            { key: "name", label: colLabel, sortable: true },
            { key: "last_sale_date", label: tr("scentsx.sales.col_last", "Last sale"), sortable: true, render: (x) => (x.last_sale_date ? usDate(x.last_sale_date) : "—") },
            { key: "invoices", label: tr("scentsx.sales.col_invoices", "Invoices"), sortable: true, kind: "number", cellClass: "text-right tabular-nums" },
            { key: "units", label: tr("scentsx.sales.col_units", "Units"), sortable: true, kind: "number", cellClass: "text-right tabular-nums" },
            { key: "sales_cents", label: tr("scentsx.sales.col_sales", "Sales"), sortable: true, cellClass: "text-right tabular-nums", render: (x) => fmt(x.sales_cents), exportValue: (x) => x.sales_cents / 100 },
            { key: "pct_of_sales", label: tr("scentsx.sales.col_pct", "% of sales"), sortable: true, cellClass: "text-right tabular-nums", render: (x) => `${x.pct_of_sales.toFixed(2)}%` },
            { key: "cost_cents", label: tr("scentsx.sales.col_cost", "Cost on order"), sortable: true, cellClass: "text-right tabular-nums", render: (x) => fmt(x.cost_cents), exportValue: (x) => (x.cost_cents ?? 0) / 100 },
            { key: "margin_cents", label: tr("scentsx.sales.col_margin", "Margin"), sortable: true, cellClass: "text-right tabular-nums", render: (x) => fmt(x.margin_cents), exportValue: (x) => (x.margin_cents ?? 0) / 100 },
          ]}
        />
      )}
    </>
  );
}

export function ScentsxSalesReport({ initialBy }: { initialBy?: "customer" | "item" | "brand" } = {}) {
  const [by, setBy] = useState<"customer" | "item" | "brand">(initialBy ?? "customer");
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(today());
  const splitCurrency = by === "item" || by === "brand";
  return (
    <div className="space-y-2" data-testid="scentsx-sales-report">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-[#1F2A44]">{tr("scentsx.sales.title", "Sales")}</span>
        <SelectCombobox className="h-10 rounded-sm border border-[#C6D1DC] px-2 text-xs" aria-label={tr("scentsx.sales.by", "Sales by")} value={by} onChange={(e) => setBy(e.target.value as "customer" | "item" | "brand")} data-testid="scentsx-sales-by">
          <option value="customer">{tr("scentsx.sales.by_customer", "By customer")}</option>
          <option value="item">{tr("scentsx.sales.by_item", "By item")}</option>
          <option value="brand">{tr("scentsx.sales.by_brand", "By brand")}</option>
        </SelectCombobox>
        <DatePicker aria-label={tr("scentsx.sales.from", "From")} value={from} onChange={setFrom} />
        <DatePicker aria-label={tr("scentsx.sales.to", "To")} value={to} onChange={setTo} />
      </div>
      {splitCurrency ? (
        <div className="space-y-3">
          <SalesTable by={by} from={from} to={to} currency="USD" />
          <SalesTable by={by} from={from} to={to} currency="MXN" />
        </div>
      ) : (
        <SalesTable by={by} from={from} to={to} />
      )}
    </div>
  );
}
