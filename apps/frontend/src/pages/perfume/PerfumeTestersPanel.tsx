/**
 * PERFUME — Testers tab (L.73.2 owner 12-09-2026).
 * Per-tester recommended price, HK 008 on-hand, aging, competitor check,
 * linked regular item, per-item % override.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listPerfumeTesters, setTesterPctOverride, type TesterRow } from "../../api/perfume";
import { ParityTable, type ParityColumn } from "../../components/parity/ParityTable";
import { Button } from "../../components/Button";
import { ListErrorState } from "../../components/ListErrorState";
import { useToast } from "../../components/Toast";
import { formatUsdCentsTable, TABLE_MISSING } from "../../lib/money";
import { formatDateUS } from "../../lib/formatDate";
import { downloadXlsx } from "../../components/parity/useParityServerView";

const RULE_LABEL: Record<string, string> = {
  sold: "Sold @ HK", vendor: "Vendor list", tester_pct: "% of regular",
  competitor_under: "10% under comp", none: "—",
};

function PctOverrideCell({ row, onDone }: { row: TesterRow; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const mut = useMutation({
    mutationFn: (pct: number | null) => setTesterPctOverride(row.item_id, pct),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["perfume", "testers"] }); onDone(); },
    onError: (e) => toast.pushToast(`Save failed: ${(e as Error)?.message}`, "error"),
  });
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(String(row.tester_pct_override ?? ""));
  if (!editing) {
    return (
      <span className="flex items-center gap-1">
        <span className={row.tester_pct_override != null ? "font-medium text-blue-700" : "text-gray-500"}>
          {row.tester_pct_override != null ? `${row.tester_pct_override}%` : `${row.tester_pct_used}% (level)`}
        </span>
        <button className="text-xs text-gray-400 hover:text-gray-700 underline" onClick={() => setEditing(true)}>edit</button>
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1">
      <input
        autoFocus type="number" min={1} max={100} step={0.5}
        className="w-16 h-6 text-xs border border-gray-300 rounded px-1"
        value={val} onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") setEditing(false); }}
      />
      <button className="text-xs text-blue-600 font-medium"
        disabled={mut.isPending}
        onClick={() => {
          const n = val.trim() === "" ? null : Number(val);
          if (n !== null && (isNaN(n) || n <= 0 || n > 100)) return;
          mut.mutate(n, { onSuccess: () => setEditing(false) });
        }}>save</button>
      <button className="text-xs text-gray-400" onClick={() => setEditing(false)}>✕</button>
      {row.tester_pct_override != null && (
        <button className="text-xs text-red-500" disabled={mut.isPending}
          onClick={() => mut.mutate(null, { onSuccess: () => setEditing(false) })}>clear</button>
      )}
    </span>
  );
}

export function PerfumeTestersPanel() {
  const qc = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["perfume", "testers"],
    queryFn: listPerfumeTesters,
    staleTime: 60_000,
  });
  const rows = data?.rows ?? [];
  // Collect all competitor vendor names present in results
  const compNames = rows.length ? Object.keys(rows[0].comp) : [];

  const handleExport = () => {
    if (!rows.length) return;
    const headers = [
      "Brand", "Item", "Size", "Type", "Gender", "HK codes", "UPCs",
      "Regular item", "Qty 008", "Cost $", "Last received", "Aging (days)",
      "Sold $", "Sold qty", "Sold date", "Vendor list $", "Vendor",
      "Regular offer $", "Tester %", "% result $",
      ...compNames,
      "Recommended $", "Rule", "Over %?",
    ];
    const rows2 = rows.map((r) => [
      r.brand, r.display_name, r.size_ml != null ? `${r.size_ml} ml` : "", r.conc, r.gender,
      r.hk_codes.join(", "), r.upcs.join(", "),
      r.regular_name ?? "", r.qty_008 ?? "", r.hk_cost_cents != null ? r.hk_cost_cents / 100 : "",
      r.last_received_date ?? "", r.aging_days ?? "",
      r.sold_cents != null ? r.sold_cents / 100 : "", r.sold_qty ?? "", r.sold_date ?? "",
      r.vendor_min_cents != null ? r.vendor_min_cents / 100 : "", r.vendor_min_name ?? "",
      r.regular_offer_cents != null ? r.regular_offer_cents / 100 : "",
      r.tester_pct_override != null ? r.tester_pct_override : r.tester_pct_used,
      r.tester_pct_result_cents != null ? r.tester_pct_result_cents / 100 : "",
      ...compNames.map((n) => (r.comp[n] != null ? (r.comp[n]! / 100) : "")),
      r.recommended_cents != null ? r.recommended_cents / 100 : "",
      RULE_LABEL[r.rule] ?? r.rule,
      r.over_pct ? "Yes" : "",
    ]);
    void downloadXlsx("TIO Testers.xlsx", headers, rows2);
  };

  const cols: ParityColumn<TesterRow>[] = [
    { key: "brand", label: "Brand", sortable: true, minWidth: 80 },
    {
      key: "display_name", label: "Item", sortable: true, minWidth: 200,
      render: (r) => <span className={r.regular_item_id == null ? "text-orange-600" : undefined}>{r.display_name}</span>,
    },
    { key: "size_ml", label: "Size", sortable: true, minWidth: 54, render: (r) => r.size_ml != null ? `${r.size_ml} ml` : TABLE_MISSING },
    { key: "conc", label: "Type", sortable: true, minWidth: 56 },
    { key: "gender", label: "Gender", sortable: true, minWidth: 60 },
    {
      key: "hk_codes", label: "HK codes", sortable: true, minWidth: 80,
      render: (r) => r.hk_codes.length ? r.hk_codes.join(", ") : <span className="text-gray-400">—</span>,
    },
    {
      key: "qty_008", label: "Qty 008", sortable: true, minWidth: 64, cellClass: "text-right tabular-nums",
      render: (r) => r.qty_008 != null ? r.qty_008.toLocaleString() : TABLE_MISSING,
    },
    {
      key: "hk_cost_cents", label: "Cost $", sortable: true, minWidth: 68, cellClass: "text-right tabular-nums",
      render: (r) => formatUsdCentsTable(r.hk_cost_cents),
    },
    {
      key: "last_received_date", label: "Last recv.", sortable: true, minWidth: 80,
      render: (r) => r.last_received_date ? formatDateUS(r.last_received_date) : TABLE_MISSING,
    },
    {
      key: "aging_days", label: "Aging", sortable: true, minWidth: 54, cellClass: "text-right tabular-nums",
      render: (r) => r.aging_days != null ? `${r.aging_days}d` : TABLE_MISSING,
    },
    {
      key: "regular_name", label: "Regular item", sortable: true, minWidth: 160,
      render: (r) => r.regular_name ?? <span className="text-orange-500 italic text-xs">not linked</span>,
    },
    {
      key: "sold_cents", label: "Sold $", sortable: true, minWidth: 68, cellClass: "text-right tabular-nums",
      render: (r) => formatUsdCentsTable(r.sold_cents),
    },
    {
      key: "sold_qty", label: "Sold qty", sortable: true, minWidth: 60, cellClass: "text-right tabular-nums",
      render: (r) => r.sold_qty != null ? r.sold_qty : TABLE_MISSING,
    },
    {
      key: "vendor_min_cents", label: "Vendor $", sortable: true, minWidth: 72, cellClass: "text-right tabular-nums",
      render: (r) => r.vendor_min_cents != null
        ? <span title={r.vendor_min_name ?? undefined}>{formatUsdCentsTable(r.vendor_min_cents)}</span>
        : TABLE_MISSING,
    },
    {
      key: "regular_offer_cents", label: "Reg. offer $", sortable: true, minWidth: 76, cellClass: "text-right tabular-nums",
      render: (r) => formatUsdCentsTable(r.regular_offer_cents),
    },
    ...compNames.map((n): ParityColumn<TesterRow> => ({
      key: `comp_${n}` as keyof TesterRow,
      label: n.length > 12 ? n.slice(0, 10) + "…" : n,
      sortable: true, minWidth: 80, cellClass: "text-right tabular-nums",
      render: (r) => formatUsdCentsTable(r.comp[n]),
    })),
    {
      key: "tester_pct_used", label: "Tester %", sortable: true, minWidth: 110,
      render: (r) => <PctOverrideCell row={r} onDone={() => void qc.invalidateQueries({ queryKey: ["perfume", "testers"] })} />,
    },
    {
      key: "tester_pct_result_cents", label: "% result $", sortable: true, minWidth: 76, cellClass: "text-right tabular-nums",
      render: (r) => formatUsdCentsTable(r.tester_pct_result_cents),
    },
    {
      key: "recommended_cents", label: "Recommended $", sortable: true, minWidth: 100, cellClass: "text-right tabular-nums",
      render: (r) => r.recommended_cents != null
        ? <span className={r.over_pct ? "text-orange-600 font-medium" : "font-medium"}>{formatUsdCentsTable(r.recommended_cents)}</span>
        : TABLE_MISSING,
    },
    {
      key: "rule", label: "Rule", sortable: true, minWidth: 100,
      render: (r) => <span className="text-xs text-gray-500">{RULE_LABEL[r.rule] ?? r.rule}</span>,
    },
    {
      key: "over_pct", label: "Over %?", sortable: true, minWidth: 60,
      render: (r) => r.over_pct ? <span className="text-orange-600 font-bold text-xs">▲</span> : null,
    },
  ];

  if (isError) return <ListErrorState title="Couldn't load testers" status={0} message={(error as Error)?.message} onRetry={() => void refetch()} />;

  const stats = data ? [
    `${data.total_testers} testers`, `${data.linked} linked`, `${data.unlinked} unlinked`,
    data.snapshot_as_of ? `snapshot ${data.snapshot_as_of}` : null,
  ].filter(Boolean).join(" · ") : "";

  return (
    <div className="flex flex-col h-full" data-testid="perfume-testers-panel">
      <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-[#E5E7EB] bg-white">
        <span className="text-xs text-gray-500">{stats}</span>
        <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" onClick={handleExport} disabled={!rows.length} data-testid="perfume-testers-export">
          Export Excel
        </Button>
        <Button type="button" variant="secondary" className="h-[30px] px-3 text-xs" onClick={() => { window.location.href = "/api/v1/perfume/reports/testers-pricing/export.xlsx"; }} disabled={!rows.length} data-testid="perfume-testers-pricing-export">
          Testers pricing (Excel)
        </Button>
      </div>
      <div className="flex-1 min-h-0">
        <ParityTable<TesterRow>
          rows={rows}
          columns={cols}
          rowKey={(r) => r.item_id}
          loading={isLoading}
          emptyText={isLoading ? "Loading…" : "No testers found"}
          density="compact"
        />
      </div>
    </div>
  );
}
