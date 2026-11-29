/**
 * L.60.4 — Items › Merge history (LEAD 2026-11-29 14:30 CT): every perfume.item_events 'merged'/'split' row
 * with from item, into item, lines moved, cost carried, who/when; each item links to its profile; selectable
 * ParityTable; Excel export via fetch(resolveApiUrl) + save.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { downloadPerfumeItemMergeHistoryExcel, getPerfumeItemMergeHistory, type ItemMergeHistoryRow } from "../../api/perfume";
import { DASH, usDate } from "./perfumeDocParts";

const ITEM_URL = (id: string) => `/perfume?tab=items&open=${encodeURIComponent(id)}`;

function ItemLink({ id, name }: { id: string; name: string }) {
  return (
    <a href={ITEM_URL(id)} className="font-semibold text-[#14314F] underline" target="_self" rel="noopener noreferrer">
      {name}
    </a>
  );
}

export function PerfumeItemMergeHistoryPanel() {
  const q = useQuery({ queryKey: ["perfume", "item-merge-history"], queryFn: getPerfumeItemMergeHistory });
  const [exporting, setExporting] = useState(false);

  if (q.isError)
    return <ListErrorState title="Couldn't load merge history" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;

  const rows = q.data?.rows ?? [];

  async function handleExport() {
    setExporting(true);
    try { await downloadPerfumeItemMergeHistoryExcel(); } finally { setExporting(false); }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-page-title">Merge history</h2>
        <button
          type="button"
          disabled={exporting || q.isLoading}
          onClick={() => void handleExport()}
          className="rounded-sm border border-[#C6D1DC] bg-white px-3 py-1 text-xs font-medium text-[#1B2333] hover:bg-[#F7F8FA] disabled:opacity-50"
        >
          {exporting ? "Exporting…" : "Export Excel"}
        </button>
      </div>

      <ParityTable<ItemMergeHistoryRow>
        selectable
        cardTitle
        title={`${rows.length.toLocaleString("en-US")} event${rows.length === 1 ? "" : "s"}`}
        rows={rows}
        rowKey={(r) => r.id}
        loading={q.isLoading}
        storageKey="perfume-item-merge-history-v1"
        exportFilename="Item merge history"
        exportExcel
        emptyText="No merge or split events on file."
        columns={[
          {
            key: "event_type",
            label: "Event",
            sortable: true,
            cellClass: "w-[80px]",
            render: (r) => (
              <span className={`text-section-header inline-block rounded-sm px-1.5 py-0.5 font-semibold uppercase tracking-wide text-white ${r.event_type === "merged" ? "bg-[#1B2333]" : "bg-[#7C3AED]"}`}>
                {r.event_type}
              </span>
            ),
            exportValue: (r) => r.event_type,
          },
          {
            key: "from_item_name",
            label: "From item",
            sortable: true,
            render: (r) => <ItemLink id={r.from_item_id} name={r.from_item_name} />,
            exportValue: (r) => r.from_item_name,
          },
          {
            key: "into_item_name",
            label: "Into item",
            sortable: true,
            render: (r) => <ItemLink id={r.into_item_id} name={r.into_item_name} />,
            exportValue: (r) => r.into_item_name,
          },
          {
            key: "lines_moved",
            label: "Lines",
            sortable: true,
            cellClass: "text-right tabular-nums w-[70px]",
            render: (r) => r.lines_moved,
            exportValue: (r) => String(r.lines_moved),
          },
          {
            key: "cost_carried",
            label: "Cost",
            sortable: true,
            cellClass: "text-center w-[60px]",
            render: (r) => (r.cost_carried ? <span className="text-[#16A34A] font-semibold">✓</span> : <span className="text-[#9CA3AF]">{DASH}</span>),
            exportValue: (r) => (r.cost_carried ? "Yes" : "No"),
          },
          {
            key: "created_at",
            label: "When",
            sortable: true,
            render: (r) => usDate(r.created_at.slice(0, 10)),
            exportValue: (r) => r.created_at,
          },
          {
            key: "by_name",
            label: "By",
            sortable: true,
            render: (r) => r.by_name ?? DASH,
            exportValue: (r) => r.by_name ?? "",
          },
        ]}
      />
    </div>
  );
}
