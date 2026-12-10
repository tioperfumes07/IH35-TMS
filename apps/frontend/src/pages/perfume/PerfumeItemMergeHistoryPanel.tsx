/**
 * L.60.4 — Items › Merge history (LEAD 2026-11-29 14:30 CT): every perfume.item_events 'merged'/'split' row
 * with from item, into item, lines moved, cost carried, who/when; each item links to its profile; selectable
 * ParityTable; Excel export via fetch(resolveApiUrl) + save.
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { downloadPerfumeItemMergeHistoryExcel, getPerfumeItemMergeHistory, getPerfumeUnmergeLines, unmergePerfumeItem, type ItemMergeHistoryRow } from "../../api/perfume";
import { DASH, usDate } from "./perfumeDocParts";

const ITEM_URL = (id: string) => `/perfume?tab=items&open=${encodeURIComponent(id)}`;

function ItemLink({ id, name }: { id: string; name: string }) {
  return (
    <a href={ITEM_URL(id)} className="font-semibold text-[#14314F] underline" target="_self" rel="noopener noreferrer">
      {name}
    </a>
  );
}

/** L.89 (owner 12-10 06:55 CT "Yes unmerge button"): the merged item comes back as its own item with the lines he ticks
 *  (the lines the merge recorded are ticked for him), the barcodes the merge moved, its TIO code and its own cost. */
function UnmergePanel({ row, onDone, onClose }: { row: ItemMergeHistoryRow; onDone: (msg: string) => void; onClose: () => void }) {
  const q = useQuery({ queryKey: ["perfume", "unmerge-lines", row.from_item_id], queryFn: () => getPerfumeUnmergeLines(row.from_item_id) });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (q.data) setPicked(new Set(q.data.lines.filter((l) => l.suggested).map((l) => l.id))); }, [q.data]);
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const run = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await unmergePerfumeItem(row.from_item_id, [...picked]);
      onDone(`${r.item} is its own item again · ${r.lines} line${r.lines === 1 ? "" : "s"} · ${r.upcs} UPC${r.upcs === 1 ? "" : "s"} back`);
    } catch (e) { setErr((e as Error)?.message ?? "Unmerge did not run"); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-sm border border-[#C6D1DC] bg-white p-3 text-xs" data-testid="perfume-unmerge-panel">
      <div className="flex items-center justify-between">
        <div className="text-card-title">Unmerge {row.from_item_name}</div>
        <button type="button" className="text-[#14314F] underline" onClick={onClose}>Close</button>
      </div>
      <div className="mt-1 text-gray-600">Lines now on {row.into_item_name}. Tick the lines that belong to {row.from_item_name}; they move back with it.</div>
      {q.isLoading ? <div className="mt-2">Loading…</div> : null}
      {q.isError ? <div className="mt-2 text-[#B91C1C]">{(q.error as Error)?.message}</div> : null}
      <ul className="mt-2 max-h-[320px] space-y-1 overflow-auto">
        {(q.data?.lines ?? []).map((l) => (
          <li key={l.id}>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={picked.has(l.id)} onChange={() => toggle(l.id)} aria-label={`Give back ${l.description}`} />
              <span><span className="font-semibold">{l.vendor}</span> · {l.description}{l.upc ? ` · UPC ${l.upc}` : ""}{l.price_cents != null ? ` · $${(l.price_cents / 100).toFixed(2)}` : ""}</span>
            </label>
          </li>
        ))}
      </ul>
      {err ? <div className="mt-2 text-[#B91C1C]">{err}</div> : null}
      <button type="button" disabled={busy || q.isLoading} onClick={() => void run()}
        className="mt-2 rounded-sm bg-[#14314F] px-3 py-1 font-medium text-white disabled:opacity-50">
        {busy ? "Unmerging…" : `Unmerge — give back ${picked.size} line${picked.size === 1 ? "" : "s"}`}
      </button>
    </div>
  );
}

export function PerfumeItemMergeHistoryPanel() {
  const q = useQuery({ queryKey: ["perfume", "item-merge-history"], queryFn: getPerfumeItemMergeHistory });
  const qc = useQueryClient();
  const [exporting, setExporting] = useState(false);
  const [unmerging, setUnmerging] = useState<ItemMergeHistoryRow | null>(null);
  const [done, setDone] = useState<string | null>(null);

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

      {done ? <div className="rounded-sm border border-[#16A34A] bg-[#F0FDF4] p-2 text-xs" role="status">{done}</div> : null}
      {unmerging ? (
        <UnmergePanel row={unmerging} onClose={() => setUnmerging(null)}
          onDone={(m) => { setDone(m); setUnmerging(null); void qc.invalidateQueries({ queryKey: ["perfume"] }); }} />
      ) : null}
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
            cellClass: "w-[60px]",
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
          {
            key: "unmerge",
            label: "",
            cellClass: "w-[90px]",
            render: (r) => (r.event_type === "merged" && r.still_merged ? (
              <button type="button" onClick={() => { setDone(null); setUnmerging(r); }}
                className="rounded-sm border border-[#C6D1DC] bg-white px-2 py-0.5 text-xs font-medium text-[#1B2333] hover:bg-[#F7F8FA]">Unmerge</button>
            ) : null),
            exportValue: () => "",
          },
        ]}
      />
    </div>
  );
}
