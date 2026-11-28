/**
 * Company profile — Brands tab (CC-2 L.41 owner 2026-11-28 15:40 CT: "brands as in traders").
 * One row per brand: how many price-list lines this company carries as a vendor · units TIO sold to them as a ScentsX
 * customer · open trades. Brand cell links to Traders filtered to that brand (?tab=traders&brands=<brand>).
 * This tab is embedded by LEAD's PerfumeCompanyProfile layout as the "Brands" tab after "Transactions".
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ParityTable } from "../../components/parity/ParityTable";
import { ListErrorState } from "../../components/ListErrorState";
import { getPerfumeCompanyBrands, type PerfumeCompanyBrandRow } from "../../api/perfume";
import { DASH, usDate } from "./perfumeDocParts";
import { tr } from "./perfumeI18n";

const n = (v: number) => v.toLocaleString("en-US");

/** Tab content: one row per brand this company is associated with (vendor, customer, or trades). */
export function PerfumeCompanyBrandsTab({ companyId }: { companyId: string }) {
  const q = useQuery({ queryKey: ["perfume", "company-brands", companyId], queryFn: () => getPerfumeCompanyBrands(companyId) });
  if (q.isError) return <ListErrorState title={tr("perfume.brands.error", "Couldn't load brands")} status={0} message={(q.error as Error)?.message} onRetry={() => void q.refetch()} />;
  return (
    <ParityTable<PerfumeCompanyBrandRow>
      selectable cardTitle
      title={tr("perfume.brands.title", "Brands")}
      rows={q.data?.brands ?? []}
      rowKey={(r) => r.brand}
      loading={q.isLoading}
      storageKey="perfume-company-brands-v1"
      exportFilename="TIO company brands"
      exportExcel
      emptyText={tr("perfume.brands.empty", "No brands on file for this company.")}
      columns={[
        {
          className: "text-left",
          key: "brand",
          label: "Brand",
          sortable: true,
          render: (r) => (
            <Link
              className="font-semibold text-[#14314F] underline"
              to={`/perfume?tab=traders&brands=${encodeURIComponent(r.brand)}`}
              data-testid={`perfume-brands-link-${r.brand}`}
            >
              {r.brand}
            </Link>
          ),
          exportValue: (r) => r.brand,
        },
        {
          key: "vendor_lines",
          label: "Price-list lines (vendor)",
          kind: "number",
          sortable: true,
          cellClass: "text-right tabular-nums",
          render: (r) => (r.vendor_lines > 0 ? n(r.vendor_lines) : DASH),
          exportValue: (r) => r.vendor_lines,
        },
        {
          key: "customer_units",
          label: "Units bought (customer)",
          kind: "number",
          sortable: true,
          cellClass: "text-right tabular-nums",
          render: (r) => (r.customer_units > 0 ? n(r.customer_units) : DASH),
          exportValue: (r) => r.customer_units,
        },
        {
          key: "customer_last_bought",
          label: "Last bought date",
          sortable: true,
          cellClass: "text-right tabular-nums",
          render: (r) => (r.customer_last_bought ? usDate(r.customer_last_bought) : DASH),
          exportValue: (r) => r.customer_last_bought ?? "",
        },
        {
          key: "open_trades",
          label: "Open trades",
          kind: "number",
          sortable: true,
          cellClass: "text-right tabular-nums",
          render: (r) => (r.open_trades > 0 ? n(r.open_trades) : DASH),
          exportValue: (r) => r.open_trades,
        },
      ]}
    />
  );
}
