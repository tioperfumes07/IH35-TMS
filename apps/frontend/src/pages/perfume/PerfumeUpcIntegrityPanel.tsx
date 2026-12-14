/**
 * PERFUME — UPC Integrity trend panel (L.78 Gate 3 2026-12-10).
 * Shows nightly integrity class counts as a trend table + bell alerts.
 */
import { useQuery } from "@tanstack/react-query";
import { getPerfumeIntegritySnapshots, type PerfumeIntegritySnapshot } from "../../api/perfume";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { formatDateUS } from "../../lib/formatDate";

const COL = ["Date", "Total", "Verified", "Not linked", "Wrong check", "Attr wrong", "Twins", "Alerts"] as const;
const LEGEND = "Verified = UPC from upc/confirmed/key · Wrong check = UPC present but no current supporting line · Attr wrong = size/conc mismatch · Twin = same UPC on 2+ items";
const SUBTITLE = "Nightly snapshot · most recent first · 🔔 = regression alert";

function cls(n: number, good = false): string {
  if (n === 0) return "text-gray-400";
  return good ? "text-slate-700 font-semibold" : "text-red-600 font-semibold";
}

function BellRow({ snap }: { snap: PerfumeIntegritySnapshot }) {
  const bells: string[] = [];
  if (snap.verified_to_wrong_check > 0) bells.push(`${snap.verified_to_wrong_check} verified→wrong-check`);
  if (snap.multi_product_upc > 0) bells.push(`${snap.multi_product_upc} multi-product UPC`);
  if (!bells.length) return null;
  return (
    <span className="text-red-600 text-xs font-semibold">
      {`🔔 ${bells.join(" \xB7 ")}`}
    </span>
  );
}

export function PerfumeUpcIntegrityPanel() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["perfume", "integrity-snapshots"],
    queryFn: () => getPerfumeIntegritySnapshots(30),
    staleTime: 10 * 60_000,
  });

  if (isLoading) return <div className="p-6 text-xs text-gray-500">{"Loading…"}</div>;
  if (isError || !data) return <ListErrorState status={0} message="Could not load integrity snapshots." onRetry={() => void refetch()} />;
  if (!data.length) {
    return (
      <div className="p-6 text-xs text-gray-500">
        {"No snapshots yet — the nightly job runs at 2 AM CT."}
      </div>
    );
  }

  return (
    <div className="p-4">
      <div className="mb-3">
        <h2 className="text-xs font-700 uppercase tracking-wide text-gray-500">
          {"UPC INTEGRITY TREND"}
        </h2>
        <p className="text-xs text-gray-400 mt-0.5">{SUBTITLE}</p>
      </div>

      <ParityTable<PerfumeIntegritySnapshot>
        rows={data} rowKey={(s) => s.run_date} storageKey="perfume-upc-integrity-v1" density="compact" suppressToolbar
        columns={[
          { key: "run_date", label: COL[0], render: (s) => formatDateUS(s.run_date), exportValue: (s) => s.run_date },
          { key: "total_items", label: COL[1], cellClass: "text-center tabular-nums", render: (s) => s.total_items.toLocaleString() },
          { key: "upc_verified", label: COL[2], cellClass: "text-center tabular-nums", render: (s) => <span className={cls(s.upc_verified, true)}>{s.upc_verified.toLocaleString()}</span> },
          { key: "not_linked", label: COL[3], cellClass: "text-center tabular-nums", render: (s) => <span className={cls(s.not_linked)}>{s.not_linked.toLocaleString()}</span> },
          { key: "wrong_check", label: COL[4], cellClass: "text-center tabular-nums", render: (s) => <span className={cls(s.wrong_check)}>{s.wrong_check.toLocaleString()}</span> },
          { key: "attribute_wrong", label: COL[5], cellClass: "text-center tabular-nums", render: (s) => <span className={cls(s.attribute_wrong)}>{s.attribute_wrong.toLocaleString()}</span> },
          { key: "twin", label: COL[6], cellClass: "text-center tabular-nums", render: (s) => <span className={cls(s.twin)}>{s.twin.toLocaleString()}</span> },
          { key: "alerts", label: COL[7], sortable: false, allowWrap: true, render: (s) => <BellRow snap={s} /> },
        ]}
      />

      <p className="mt-2 text-xs text-gray-400">{LEGEND}</p>
    </div>
  );
}
