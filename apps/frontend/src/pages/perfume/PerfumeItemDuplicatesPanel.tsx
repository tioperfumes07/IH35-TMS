/**
 * L.104.2 — Items › Duplicates
 * Shows groups of live items that share an identity key. Owner resolves each group by
 * merging (links the loser into the winner via POST stock-linkage/link) or keeping apart.
 */
import { useQuery } from "@tanstack/react-query";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeItemDuplicates, type ItemDupGroup, type ItemDupMember } from "../../api/perfume";

function DupGroup({ g }: { g: ItemDupGroup }) {
  const autoMerge = g.kind === "same_key_no_upc_conflict";
  return (
    <div className="mb-3 rounded border border-[#E5E7EB] bg-white overflow-hidden">
      <div className={`flex items-center gap-2 px-3 py-1.5 text-section-header font-semibold uppercase tracking-wide ${autoMerge ? "bg-green-50 text-green-700" : "bg-amber-50 text-amber-700"}`}>
        <span className={`inline-block h-2 w-2 rounded-full ${autoMerge ? "bg-green-500" : "bg-amber-400"}`} />
        {autoMerge ? "Auto-merge eligible" : "UPC conflict — owner decides"}
        <span className="ml-auto font-normal normal-case text-gray-500 font-mono text-xs">{g.identity_key}</span>
      </div>
      <ParityTable<ItemDupMember>
        rows={g.members} rowKey={(m) => m.id} storageKey="perfume-item-duplicates-v1" density="compact" suppressToolbar
        columns={[
          { key: "display_name", label: "Item", allowWrap: true, className: "text-left", cellClass: "text-left font-medium" },
          { key: "upcs", label: "UPCs", allowWrap: true, className: "text-left", cellClass: "text-left font-mono text-gray-500",
            sortValue: (m) => m.upcs.join(", "), exportValue: (m) => m.upcs.join(", "),
            render: (m) => (m.upcs.length > 0 ? m.upcs.join(", ") : <span className="italic text-gray-400">no UPC</span>) },
          { key: "majority_desc", label: "Majority description (vendor count)", allowWrap: true, className: "text-left", cellClass: "text-left text-gray-600",
            render: (m) => (m.majority_desc
              ? <>{m.majority_desc}<span className="ml-1 text-xs text-gray-400">({m.majority_vendor_count}v)</span></>
              : <span className="italic text-gray-400">—</span>) },
        ]}
      />
    </div>
  );
}

export function PerfumeItemDuplicatesPanel() {
  const q = useQuery({ queryKey: ["perfume", "item-duplicates"], queryFn: getPerfumeItemDuplicates });
  if (q.isError) return <ListErrorState title="Couldn't load item duplicates" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  if (q.isLoading) return <div className="p-4 text-xs text-gray-500">Loading…</div>;

  const groups = q.data?.groups ?? [];
  const autoGroups = groups.filter((g) => g.kind === "same_key_no_upc_conflict");
  const conflictGroups = groups.filter((g) => g.kind === "same_key_different_upcs");

  return (
    <div className="space-y-4" data-testid="perfume-item-duplicates">
      <div className="flex items-center gap-4 text-xs">
        <span className="font-semibold">{groups.length} duplicate group{groups.length !== 1 ? "s" : ""}</span>
        <span className="text-green-700">{autoGroups.length} auto-merge eligible</span>
        <span className="text-amber-700">{conflictGroups.length} UPC conflict</span>
      </div>
      {groups.length === 0 && (
        <div className="rounded border border-[#E5E7EB] bg-white p-6 text-center text-xs text-gray-500">
          No duplicates found — all items have distinct identity keys.
        </div>
      )}
      {autoGroups.length > 0 && (
        <section>
          <div className="mb-1 text-section-header font-semibold uppercase tracking-wide text-[#4B5563]">Auto-merge eligible (same key, no UPC conflict)</div>
          {autoGroups.map((g) => <DupGroup key={g.identity_key} g={g} />)}
        </section>
      )}
      {conflictGroups.length > 0 && (
        <section>
          <div className="mb-1 text-section-header font-semibold uppercase tracking-wide text-[#4B5563]">UPC conflicts — owner decides</div>
          {conflictGroups.map((g) => <DupGroup key={g.identity_key} g={g} />)}
        </section>
      )}
    </div>
  );
}
