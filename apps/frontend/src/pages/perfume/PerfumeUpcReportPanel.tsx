/**
 * UPC Engine + Report (L.73.3 2026-12-09).
 * Shows items without UPC and conflicts; lets owner run the collection engine.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { applyPerfumeUpcCollect, getPerfumeUpcCollectPreview, getPerfumeUpcReport, type PerfumeUpcCollectResult } from "../../api/perfume";
import { KpiCard } from "../../components/layout/KpiCard";
import { ParityTable } from "../../components/parity/ParityTable";
import { DocLink } from "./perfumeDocParts";
import { ListErrorState } from "../../components/ListErrorState";

const DASH = "—";

type NoUpcRow = { item_id: string; display_name: string; brand: string; product_type: string | null; section: string };

export function PerfumeUpcReportPanel() {
  const report = useQuery({ queryKey: ["perfume-upc-report"], queryFn: getPerfumeUpcReport, staleTime: 30_000 });
  const preview = useQuery({ queryKey: ["perfume-upc-collect-preview"], queryFn: getPerfumeUpcCollectPreview, staleTime: 30_000 });
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState<PerfumeUpcCollectResult | null>(null);

  async function handleApply() {
    if (!window.confirm(`Add ${preview.data?.to_add ?? 0} UPCs from vendor lists? Conflicts will be skipped.`)) return;
    setApplying(true);
    try {
      const r = await applyPerfumeUpcCollect();
      setResult(r);
      void report.refetch();
      void preview.refetch();
    } finally {
      setApplying(false);
    }
  }

  if (report.isError) return <ListErrorState title={"Couldn't load UPC report"} status={0} message={(report.error as Error)?.message} onRetry={() => void report.refetch()} />;

  const r = report.data;
  const p = preview.data;

  return (
    <div className="p-3 space-y-4">
      {/* Engine controls */}
      <div className="bg-white border border-[#E5E7EB] rounded-sm p-4 space-y-2">
        <div className="text-card-title">{"UPC Collection Engine"}</div>
        <div className="text-xs text-[#6B7280]">
          {"Collects UPCs from every matched vendor list line for items on the offer or HK 008 inventory list. Testers only receive UPCs from tester-labelled lines. Conflicts (UPC already on another item) are skipped."}
        </div>
        {p && (
          <div className="text-xs space-x-4">
            <span className="text-[#16A34A] font-semibold">{`${p.to_add} to add`}</span>
            <span className="text-[#DC2626]">{`${p.conflicts} conflicts (skipped)`}</span>
            <span className="text-[#6B7280]">{`${p.already_set} already set`}</span>
          </div>
        )}
        <button
          type="button"
          disabled={applying || (p?.to_add ?? 0) === 0}
          onClick={() => void handleApply()}
          className="mt-1 px-3 h-7 text-xs bg-[#16A34A] text-white rounded-sm disabled:opacity-50"
        >
          {applying ? "Running…" : `Add ${p?.to_add ?? "…"} UPCs`}
        </button>
        {result && (
          <div className="text-xs text-[#1F2A44] mt-1">
            {`Done: ${result.added} added · ${result.conflicts} conflicts · ${result.already_set} already set`}
          </div>
        )}
      </div>

      {/* Counts summary */}
      <div className="flex gap-4 h-16">
        <KpiCard label={"Items without UPC"} number={r?.total_no_upc?.toLocaleString("en-US") ?? "…"} disabled disabledReason="Display only" />
        <KpiCard label={"UPC conflicts"} number={r?.conflicts?.length?.toLocaleString("en-US") ?? "…"} accent="#DC2626" disabled disabledReason="Display only" />
      </div>

      {/* Conflicts */}
      {(r?.conflicts.length ?? 0) > 0 && (
        <ParityTable<{ upc: string; items: string[] }>
          selectable cardTitle title={"UPC Conflicts (same UPC on 2+ items — resolve manually)"}
          rows={r!.conflicts} rowKey={(row) => row.upc}
          storageKey="perfume-upc-conflicts-v1"
          columns={[
            { className: "text-left", key: "upc", label: "UPC", sortable: true, render: (row) => row.upc },
            { className: "text-left", key: "items", label: "Items", sortable: true, render: (row) => row.items.join(" / ") },
          ]}
        />
      )}

      {/* No UPC — offer list */}
      <ParityTable<NoUpcRow>
        selectable cardTitle exportExcel exportFilename="No UPC offer list"
        title={`No UPC — Offer list items (${r?.no_upc_offer.length ?? "…"})`}
        rows={r?.no_upc_offer ?? []} rowKey={(row) => row.item_id}
        storageKey="perfume-no-upc-offer-v1"
        columns={[
          { className: "text-left", key: "display_name", label: "Item", sortable: true, render: (row) => <DocLink tab="items" id={row.item_id}>{row.display_name}</DocLink>, exportValue: (row) => row.display_name },
          { className: "text-left", key: "brand", label: "Brand", sortable: true, render: (row) => row.brand },
          { className: "text-left", key: "product_type", label: "Kind", sortable: true, render: (row) => row.product_type ?? DASH, exportValue: (row) => row.product_type ?? "" },
          { className: "text-left", key: "section", label: "Section", sortable: true, render: (row) => row.section },
        ]}
      />

      {/* No UPC — HK 008 */}
      <ParityTable<NoUpcRow>
        selectable cardTitle exportExcel exportFilename="No UPC HK 008"
        title={`No UPC — HK 008 inventory items (${r?.no_upc_hk008.length ?? "…"})`}
        rows={r?.no_upc_hk008 ?? []} rowKey={(row) => row.item_id}
        storageKey="perfume-no-upc-hk008-v1"
        columns={[
          { className: "text-left", key: "display_name", label: "Item", sortable: true, render: (row) => <DocLink tab="items" id={row.item_id}>{row.display_name}</DocLink>, exportValue: (row) => row.display_name },
          { className: "text-left", key: "brand", label: "Brand", sortable: true, render: (row) => row.brand },
          { className: "text-left", key: "product_type", label: "Kind", sortable: true, render: (row) => row.product_type ?? DASH, exportValue: (row) => row.product_type ?? "" },
          { className: "text-left", key: "section", label: "Section", sortable: true, render: (row) => row.section },
        ]}
      />

      {/* Engine preview — conflict samples */}
      {(p?.sample_conflicts.length ?? 0) > 0 && (
        <ParityTable<{ upc: string; item: string; conflict_item: string; vendor: string }>
          selectable cardTitle
          title={`Collect engine conflicts — skipped (${p!.conflicts} total, showing ${p!.sample_conflicts.length})`}
          rows={p!.sample_conflicts} rowKey={(row) => `${row.upc}-${row.item}`}
          storageKey="perfume-upc-collect-conflicts-v1"
          columns={[
            { className: "text-left", key: "upc", label: "UPC", sortable: true, render: (row) => row.upc },
            { className: "text-left", key: "item", label: "This item", sortable: true, render: (row) => row.item },
            { className: "text-left", key: "conflict_item", label: "Already on", sortable: true, render: (row) => row.conflict_item },
            { className: "text-left", key: "vendor", label: "Vendor", sortable: true, render: (row) => row.vendor },
          ]}
        />
      )}
    </div>
  );
}
