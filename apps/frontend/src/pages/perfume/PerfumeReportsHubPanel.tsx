/**
 * REPORTS HUB — L.40 CC-2 (owner 2026-11-28 15:12 CT: "REPORTS grouped by type in tabs with a HOVER DROP-DOWN of every report
 * of that type"). One page with 6 type tabs; hover on a tab = drop-down listing every report of that type; click opens it inline.
 */
import { useState, useRef, useCallback, type ComponentType } from "react";
import { PerfumeFamilyReportPanel, PerfumeInventoryStatusPanel, PerfumeItemInquiryPanel, PerfumeOpenOrdersPanel, PerfumeCustomerStatementPanel, PerfumePaymentsOnAccountPanel, PerfumePriceBookPanel, PerfumeReturnsPanel, PerfumeSalesInquiryPanel, PerfumeVendorTiersPanel } from "./PerfumeReportsPanel";
import { ScentsxSalesReport } from "./ScentsxSalesReport";
import { PerfumeReceivablesPanel } from "./PerfumeReceivablesPanel";
import { PerfumeRankingPanel } from "./PerfumeRankingPanel";
import { PerfumeAccountsPanel } from "./PerfumeAccountsPanel";
import { PerfumeSalespeoplePanel } from "./PerfumeSalespeoplePanel";
import { PerfumePayablesPanel } from "./PerfumePayablesPanel";
import { PerfumeVendorRankingPanel } from "./PerfumeVendorRankingPanel";
import { PerfumeValuationPanel } from "./PerfumeInventoryPanel";
import { PerfumeReorderPanel } from "./PerfumeFamiliesPanel";
import { PerfumeStatementsPanel } from "./PerfumeStatementsPanel";
import { PerfumeSalesTaxPanel } from "./PerfumeSalesTaxPanel";
import { ScentsxControlReturnsEntry } from "./ScentsxControlReturnsEntry";
import { ScentsxShipperExportPanel } from "./ScentsxShipperExportPanel";
import { ScentsxControlPurchaseEntry } from "./ScentsxControlPurchaseEntry";

type ReportTypeId = "sales" | "ar" | "ap" | "items" | "pricing" | "accounting";
type ReportDef = { key: string; label: string; type: ReportTypeId; Panel: ComponentType };

const REPORT_TYPES: Array<{ id: ReportTypeId; label: string }> = [
  { id: "sales", label: "Sales" },
  { id: "ar", label: "Customers / A/R" },
  { id: "ap", label: "Vendors / A/P" },
  { id: "items", label: "Items & inventory" },
  { id: "pricing", label: "Pricing" },
  { id: "accounting", label: "Accounting" },
];

const REPORTS: ReportDef[] = [
  { key: "salesinquiry", label: "Sales inquiry", type: "sales", Panel: PerfumeSalesInquiryPanel },
  { key: "salespeople", label: "Salespeople", type: "sales", Panel: PerfumeSalespeoplePanel },
  { key: "returns", label: "Returns", type: "sales", Panel: PerfumeReturnsPanel },
  { key: "returns-entry", label: "Returns entry (CONTROL)", type: "sales", Panel: ScentsxControlReturnsEntry },
  { key: "shipper-export", label: "Shipper export", type: "sales", Panel: ScentsxShipperExportPanel },
  { key: "openorders", label: "Open orders by customer", type: "sales", Panel: PerfumeOpenOrdersPanel },
  { key: "salesbyitem", label: "Sales by item / brand", type: "sales", Panel: ScentsxSalesReport },
  { key: "receivables", label: "Receivables (A/R aging)", type: "ar", Panel: PerfumeReceivablesPanel },
  { key: "ranking", label: "Customer ranking", type: "ar", Panel: PerfumeRankingPanel },
  { key: "accounts", label: "Customer accounts", type: "ar", Panel: PerfumeAccountsPanel },
  { key: "payments", label: "Payments on account", type: "ar", Panel: PerfumePaymentsOnAccountPanel },
  { key: "statement", label: "Customer statement", type: "ar", Panel: PerfumeCustomerStatementPanel },
  { key: "payables", label: "Payables (A/P aging)", type: "ap", Panel: PerfumePayablesPanel },
  // #30272 put the PO entry screen first, so the A/P tab opened an entry form instead of the A/P report (PerfumeReportsHub.test red).
  { key: "po-entry", label: "PO entry (CONTROL)", type: "ap", Panel: ScentsxControlPurchaseEntry },
  { key: "vendorranking", label: "Vendor ranking", type: "ap", Panel: PerfumeVendorRankingPanel },
  { key: "vendortiers", label: "Vendor price tiers", type: "ap", Panel: PerfumeVendorTiersPanel },
  { key: "iteminquiry", label: "Items inquiry", type: "items", Panel: PerfumeItemInquiryPanel },
  { key: "invstatus", label: "Inventory status", type: "items", Panel: PerfumeInventoryStatusPanel },
  { key: "famreport", label: "Product families", type: "items", Panel: PerfumeFamilyReportPanel },
  { key: "valuation", label: "Valuation", type: "items", Panel: PerfumeValuationPanel },
  { key: "reorder", label: "Reorder", type: "items", Panel: PerfumeReorderPanel },
  { key: "pricebook", label: "Price book", type: "pricing", Panel: PerfumePriceBookPanel },
  { key: "statements", label: "Financial statements", type: "accounting", Panel: PerfumeStatementsPanel },
  { key: "salestax", label: "Sales tax", type: "accounting", Panel: PerfumeSalesTaxPanel },
];

function AllReportsButton() {
  return (
    <a
      href="/api/v1/perfume/reports/all-reports/export.xlsx"
      download
      data-testid="perfume-reports-all-export"
      className="inline-flex h-[34px] items-center gap-1.5 rounded-sm border border-[#16A34A] bg-[#16A34A] px-3 text-xs font-semibold text-white hover:bg-[#15803D]"
    >
      <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true"><path d="M6.5 1v7M6.5 8l-2.5-2.5M6.5 8l2.5-2.5M2 10h9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/></svg>
      All reports (Excel)
    </a>
  );
}

export function PerfumeReportsHubPanel() {
  const [activeType, setActiveType] = useState<ReportTypeId>("sales");
  const [activeReport, setActiveReport] = useState<string>(REPORTS.find((r) => r.type === "sales")!.key);
  const [hoverType, setHoverType] = useState<ReportTypeId | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const openMenu = useCallback((id: ReportTypeId) => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setHoverType(id);
  }, []);

  const closeMenu = useCallback(() => {
    closeTimer.current = setTimeout(() => setHoverType(null), 120);
  }, []);

  const pickReport = (r: ReportDef) => {
    setActiveType(r.type);
    setActiveReport(r.key);
    setHoverType(null);
    if (closeTimer.current) clearTimeout(closeTimer.current);
  };

  const typeReports = REPORTS.filter((r) => r.type === activeType);
  const current = REPORTS.find((r) => r.key === activeReport) ?? typeReports[0]!;
  const Panel = current.Panel;

  return (
    <div className="space-y-3" data-testid="perfume-reports-hub">
      {/* All-reports workbook download (ROUND 100.1) */}
      <div className="flex justify-end">
        <AllReportsButton />
      </div>
      {/* Type tabs with hover drop-downs */}
      <nav className="flex flex-wrap gap-1" aria-label="Report types" data-testid="perfume-reports-hub-types">
        {REPORT_TYPES.map(({ id, label }) => {
          const isActive = id === activeType;
          const isHover = id === hoverType;
          const typeItems = REPORTS.filter((r) => r.type === id);
          return (
            <div key={id} className="relative" onMouseEnter={() => openMenu(id)} onMouseLeave={closeMenu}>
              <button
                type="button"
                data-testid={`perfume-reports-type-${id}`}
                onClick={() => { setActiveType(id); const first = typeItems[0]; if (first) { setActiveReport(first.key); } setHoverType(null); }}
                aria-haspopup="listbox"
                aria-expanded={isHover}
                className={`h-[34px] rounded-sm border px-3 text-xs font-semibold ${isActive ? "border-[#1F2A44] bg-[#1F2A44] text-white" : "border-gray-300 bg-[var(--surface-unselected)] text-gray-700 hover:bg-[var(--surface-hover)]"}`}
              >
                {label}
              </button>
              {isHover ? (
                <ul
                  role="listbox"
                  aria-label={`${label} reports`}
                  data-testid={`perfume-reports-menu-${id}`}
                  className="absolute left-0 top-full z-30 mt-0.5 min-w-[200px] rounded-[3px] border border-[#C6D1DC] bg-white py-1 shadow-md"
                  onMouseEnter={() => openMenu(id)}
                  onMouseLeave={closeMenu}
                >
                  {typeItems.map((r) => (
                    <li key={r.key}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={r.key === activeReport}
                        data-testid={`perfume-reports-pick-${r.key}`}
                        onClick={() => pickReport(r)}
                        className={`block w-full px-3 py-1.5 text-left text-xs hover:bg-[#EEF2F6] ${r.key === activeReport ? "font-semibold text-[#1F2A44]" : "text-gray-700"}`}
                      >
                        {r.label}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          );
        })}
      </nav>
      {/* Sub-tabs for the active type */}
      {typeReports.length > 1 ? (
        <div className="flex flex-wrap gap-1" data-testid="perfume-reports-subtabs">
          {typeReports.map((r) => (
            <button
              key={r.key}
              type="button"
              data-testid={`perfume-reports-subtab-${r.key}`}
              onClick={() => setActiveReport(r.key)}
              aria-current={r.key === current.key ? "page" : undefined}
              className={`h-[28px] rounded-sm border px-2.5 text-xs ${r.key === current.key ? "border-[#1F2A44] bg-[#1F2A44] text-white" : "border-gray-200 bg-[var(--surface-unselected)] text-gray-600 hover:bg-[var(--surface-hover)]"}`}
            >
              {r.label}
            </button>
          ))}
        </div>
      ) : null}
      {/* Active panel */}
      <div data-testid={`perfume-reports-panel-${current.key}`}>
        <Panel />
      </div>
    </div>
  );
}
