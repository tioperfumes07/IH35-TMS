/**
 * PERFUME — Catalogs home (L.57.3, owner 2026-11-29).
 */
import { useQuery } from "@tanstack/react-query";
import { KpiCard } from "../../components/layout/KpiCard";
import { ListErrorState } from "../../components/ListErrorState";
import { ParityTable } from "../../components/parity/ParityTable";
import { getPerfumeCatalogsHome } from "../../api/perfume";

const n = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-US"));

const KIND_LABELS: Record<string, string> = {
  vendor_type: "Vendor type",
  customer_type: "Customer type",
  category: "Category",
  industry: "Industry",
  segment: "Segment",
  source_kind: "Source kind",
  review_tag: "Review tag",
  product_type: "Product type",
  gender: "Gender",
  item_category: "Item category",
  olfactory_family: "Olfactory family",
  origin_country: "Origin country",
  shipping_method: "Shipping method",
};

export function PerfumeCatalogsHome() {
  const q = useQuery({ queryKey: ["perfume", "catalogs-home"], queryFn: getPerfumeCatalogsHome });
  if (q.isError) return <ListErrorState title="Couldn't load the Catalogs home" status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  const k = q.data?.kpis;
  return (
    <div className="space-y-4" data-testid="perfume-catalogs-home">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <KpiCard label="Active values" number={n(k?.total_values)} to="/perfume?tab=catalogs" />
        <KpiCard label="Archived" number={n(k?.total_archived)} to="/perfume?tab=catalogs" />
        <KpiCard label="Catalog kinds" number={n(k?.total_kinds)} to="/perfume?tab=catalogs" />
        <KpiCard label="Duplicates" number={n(k?.total_duplicates)} to="/perfume?tab=catalogs" />
        <KpiCard label="Person titles" number={n(k?.person_titles)} to="/perfume?tab=catalogs" />
        <KpiCard label="Unlinked titles" number={n(k?.person_titles_unlinked)} to="/perfume?tab=catalogs" />
        <KpiCard label="Title departments" number={n(k?.title_departments)} to="/perfume?tab=catalogs" />
        <KpiCard label="Divisions on file" number={n(k?.divisions)} to="/perfume?tab=catalogs" />
      </div>
      <ParityTable selectable
        cardTitle title="Values by catalog kind"
        rows={q.data?.by_kind ?? []}
        rowKey={(r) => r.kind}
        loading={q.isLoading}
        storageKey="perfume-catalogs-home-kinds-v1"
        exportFilename="Catalog kinds"
        exportExcel
        emptyText="No catalog values on file."
        columns={[
          { key: "kind", label: "Kind", sortable: true, render: (r) => KIND_LABELS[r.kind] ?? r.kind },
          { key: "total", label: "Active", sortable: true, render: (r) => n(r.total) },
          { key: "archived", label: "Archived", sortable: true, render: (r) => n(r.archived) },
          { key: "duplicates", label: "Duplicates", sortable: true, render: (r) => n(r.duplicates) },
        ]}
      />
      {(q.data?.duplicate_details?.length ?? 0) > 0 && (
        <ParityTable selectable
          cardTitle title="Duplicate values"
          rows={q.data?.duplicate_details ?? []}
          rowKey={(r) => `${r.kind}:${r.value}`}
          loading={q.isLoading}
          storageKey="perfume-catalogs-home-dups-v1"
          exportFilename="Duplicate catalog values"
          exportExcel
          emptyText="No duplicates."
          columns={[
            { key: "kind", label: "Kind", sortable: true, render: (r) => KIND_LABELS[r.kind] ?? r.kind },
            { key: "value", label: "Value", sortable: true },
            { key: "count", label: "Count", sortable: true, render: (r) => n(r.count) },
          ]}
        />
      )}
      {(q.data?.divisions?.length ?? 0) > 0 && (
        <ParityTable selectable
          cardTitle title="People by division"
          rows={q.data?.divisions ?? []}
          rowKey={(r) => r.division}
          loading={q.isLoading}
          storageKey="perfume-catalogs-home-divs-v1"
          exportFilename="Divisions"
          exportExcel
          emptyText="No divisions on file."
          columns={[
            { key: "division", label: "Division", sortable: true },
            { key: "people", label: "People", sortable: true, render: (r) => n(r.people) },
          ]}
        />
      )}
    </div>
  );
}
