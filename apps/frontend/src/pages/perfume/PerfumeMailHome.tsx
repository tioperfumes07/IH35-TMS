/**
 * PERFUME — Mail lists home (L.57.3, owner 2026-11-29).
 */
import { useQuery } from "@tanstack/react-query";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeMailHome } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));

export function PerfumeMailHome() {
  const q = useQuery({ queryKey: ["perfume", "mail-home"], queryFn: getPerfumeMailHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Mail home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  return (
    <div className="space-y-4" data-testid="perfume-mail-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Lists (last 7d)" number={n(k?.total_7d)} to="/perfume?tab=mail" />
        <KpiCard label="Lists (last 30d)" number={n(k?.total_30d)} to="/perfume?tab=mail" />
        <KpiCard label="Imported (7d)" number={n(k?.imported_7d)} to="/perfume?tab=mail" />
        <KpiCard label="Pending" number={n(k?.pending_7d)} to="/perfume?tab=mail" />
        <KpiCard label="Ignored (7d)" number={n(k?.ignored_7d)} to="/perfume?tab=mail" />
        <KpiCard label="Unmatched (7d)" number={n(k?.unmatched_7d)} to="/perfume?tab=mail" />
        <KpiCard label="Connected accounts" number={n(k?.accounts_connected)} to="/perfume?tab=mail" />
        <KpiCard label="Total (all time)" number={n(k?.total_all)} to="/perfume?tab=mail" />
      </div>
      <ParityTable selectable
        cardTitle title="Lists by vendor (last 30d)"
        rows={q.data?.by_vendor ?? []}
        rowKey={(r) => r.vendor_name}
        loading={q.isLoading}
        storageKey="perfume-mail-home-vendors-v1"
        exportFilename="Mail lists by vendor"
        exportExcel
        emptyText="No mail received in the last 30 days."
        columns={[
          { key: "vendor_name", label: "Vendor", sortable: true },
          { key: "lists", label: "Lists", sortable: true, render: (r) => n(r.lists) },
          { key: "imported", label: "Imported", sortable: true, render: (r) => n(r.imported) },
          { key: "pending", label: "Pending", sortable: true, render: (r) => n(r.pending) },
        ]}
      />
      <ParityTable selectable
        cardTitle title="Weekly trend (last 8 weeks)"
        rows={q.data?.by_week ?? []}
        rowKey={(r) => r.week}
        loading={q.isLoading}
        storageKey="perfume-mail-home-weeks-v1"
        exportFilename="Mail weekly trend"
        exportExcel
        emptyText="No data."
        columns={[
          { key: "week", label: "Week", sortable: true },
          { key: "received", label: "Received", sortable: true, render: (r) => n(r.received) },
          { key: "imported", label: "Imported", sortable: true, render: (r) => n(r.imported) },
        ]}
      />
      {(q.data?.accounts?.length ?? 0) > 0 && (
        <ParityTable selectable
          cardTitle title="Mail accounts"
          rows={q.data?.accounts ?? []}
          rowKey={(r) => r.email}
          loading={q.isLoading}
          storageKey="perfume-mail-home-accounts-v1"
          exportFilename="Mail accounts"
          exportExcel
          emptyText="No accounts."
          columns={[
            { key: "email", label: "Email", sortable: true },
            { key: "status", label: "Status", sortable: true },
            { key: "can_send", label: "Can send", sortable: true, render: (r) => r.can_send ? "Yes" : "No" },
            { key: "last_checked_at", label: "Last checked", sortable: true, render: (r) => r.last_checked_at ? new Date(r.last_checked_at).toLocaleDateString("en-US") : "—" },
          ]}
        />
      )}
      {(q.data?.pending?.length ?? 0) > 0 && (
        <ParityTable selectable
          cardTitle title="Pending lists"
          rows={q.data?.pending ?? []}
          rowKey={(r) => r.id}
          loading={q.isLoading}
          storageKey="perfume-mail-home-pending-v1"
          exportFilename="Pending mail lists"
          exportExcel
          emptyText="No pending lists."
          columns={[
            { key: "file_name", label: "File", sortable: true },
            { key: "sender", label: "Sender", sortable: true },
            { key: "vendor_name", label: "Vendor", sortable: true, render: (r) => r.vendor_name ?? "—" },
            { key: "received_at", label: "Received", sortable: true, render: (r) => new Date(r.received_at).toLocaleDateString("en-US") },
          ]}
        />
      )}
    </div>
  );
}
