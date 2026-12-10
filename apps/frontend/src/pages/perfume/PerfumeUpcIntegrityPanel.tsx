/**
 * PERFUME — UPC Integrity trend panel (L.78 Gate 3 2026-12-10).
 * Shows nightly integrity class counts as a trend table + bell alerts.
 */
import { useQuery } from "@tanstack/react-query";
import { getPerfumeIntegritySnapshots, type PerfumeIntegritySnapshot } from "../../api/perfume";
import { ListErrorState } from "../../components/ListErrorState";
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

      <div className="overflow-x-auto rounded border border-gray-200">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="bg-gray-50 text-gray-500 uppercase text-xs font-semibold">
              {COL.map((h) => (
                <th key={h} className="px-3 py-2 text-center border-b border-gray-200">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((snap) => (
              <tr key={snap.run_date} className="border-b border-gray-100 hover:bg-gray-50">
                <td className="px-3 py-2 text-center text-gray-700">{formatDateUS(snap.run_date)}</td>
                <td className="px-3 py-2 text-center text-gray-600">{snap.total_items.toLocaleString()}</td>
                <td className={`px-3 py-2 text-center ${cls(snap.upc_verified, true)}`}>
                  {snap.upc_verified.toLocaleString()}
                </td>
                <td className={`px-3 py-2 text-center ${cls(snap.not_linked)}`}>
                  {snap.not_linked.toLocaleString()}
                </td>
                <td className={`px-3 py-2 text-center ${cls(snap.wrong_check)}`}>
                  {snap.wrong_check.toLocaleString()}
                </td>
                <td className={`px-3 py-2 text-center ${cls(snap.attribute_wrong)}`}>
                  {snap.attribute_wrong.toLocaleString()}
                </td>
                <td className={`px-3 py-2 text-center ${cls(snap.twin)}`}>
                  {snap.twin.toLocaleString()}
                </td>
                <td className="px-3 py-2 text-center">
                  <BellRow snap={snap} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-2 text-xs text-gray-400">{LEGEND}</p>
    </div>
  );
}
