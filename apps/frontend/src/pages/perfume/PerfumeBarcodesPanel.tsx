/**
 * Items by barcode view (L.73.3 2026-12-09).
 * Shows item_number ↔ barcode with Brand, Description, Size ml, Type, Gender, Kind, Section.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { downloadPerfumeItemBarcodesExcel, getPerfumeItemBarcodes, type PerfumeBarcodeRow } from "../../api/perfume";
import { ParityTable } from "../../components/parity/ParityTable";
import { DocLink } from "./perfumeDocParts";
import { ListErrorState } from "../../components/ListErrorState";

const DASH = "—";

function n(v: number | null | undefined) { return v == null ? DASH : v.toLocaleString("en-US"); }

export function PerfumeBarcodesPanel() {
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");

  const data = useQuery({
    queryKey: ["perfume-item-barcodes", debouncedQ],
    queryFn: () => getPerfumeItemBarcodes({ q: debouncedQ || undefined, limit: 500 }),
    staleTime: 60_000,
  });

  function onSearch(val: string) {
    setQ(val);
    clearTimeout((onSearch as unknown as { _t?: ReturnType<typeof setTimeout> })._t);
    (onSearch as unknown as { _t?: ReturnType<typeof setTimeout> })._t = setTimeout(() => setDebouncedQ(val), 350);
  }

  if (data.isError) return <ListErrorState title={"Couldn't load item barcodes"} status={0} message={(data.error as Error)?.message} onRetry={() => void data.refetch()} />;

  return (
    <div className="p-3 space-y-3">
      <div className="flex items-center gap-2">
        <input
          type="search"
          aria-label={"Search barcodes"}
          className="h-8 px-2 text-xs border border-[#E5E7EB] rounded-sm w-72"
          placeholder={"Search UPC, item, brand…"}
          value={q}
          onChange={(e) => onSearch(e.target.value)}
        />
        <span className="text-xs text-[#6B7280]">{data.data ? `${data.data.total.toLocaleString("en-US")} barcodes` : "…"}</span>
        <button
          type="button"
          onClick={() => void downloadPerfumeItemBarcodesExcel()}
          className="ml-auto px-3 h-7 text-xs border border-[#E5E7EB] rounded-sm bg-white hover:bg-[#F7F8FA]"
        >
          {"Export Excel"}
        </button>
      </div>

      <ParityTable<PerfumeBarcodeRow>
        selectable cardTitle title={"Items by barcode"}
        rows={data.data?.rows ?? []} rowKey={(r) => `${r.upc}-${r.item_id}`}
        storageKey="perfume-barcodes-v1" exportFilename="Items by barcode" exportExcel
        columns={[
          { className: "text-left", key: "upc", sortable: true, label: "UPC", render: (r) => r.upc },
          { className: "text-left", key: "display_name", sortable: true, label: "Item", render: (r) => <DocLink tab="items" id={r.item_id}>{r.display_name}</DocLink>, exportValue: (r) => r.display_name },
          { className: "text-left", key: "brand", sortable: true, label: "Brand", render: (r) => r.brand },
          { key: "size_ml", sortable: true, label: "Size ml", cellClass: "text-right tabular-nums", render: (r) => n(r.size_ml), exportValue: (r) => r.size_ml ?? "" },
          { className: "text-left", key: "conc", sortable: true, label: "Type", render: (r) => r.conc ?? DASH, exportValue: (r) => r.conc ?? "" },
          { className: "text-left", key: "gender", sortable: true, label: "Gender", render: (r) => r.gender ?? DASH, exportValue: (r) => r.gender ?? "" },
          { className: "text-left", key: "product_type", sortable: true, label: "Kind", render: (r) => r.product_type ?? DASH, exportValue: (r) => r.product_type ?? "" },
          { className: "text-left", key: "section", sortable: true, label: "Section", render: (r) => r.section },
          { className: "text-left", key: "tio_code", sortable: true, label: "TIO code", render: (r) => r.tio_code ?? DASH, exportValue: (r) => r.tio_code ?? "" },
          { className: "text-left", key: "hk_code", sortable: true, label: "HK code", render: (r) => r.hk_code ?? DASH, exportValue: (r) => r.hk_code ?? "" },
        ]}
      />
    </div>
  );
}
