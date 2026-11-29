import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { NavLink, useLocation } from "react-router-dom";

import { getArrivingSoon } from "../api/maintenance";
import { listQuicksaveDrafts } from "../api/dispatch";
import { useCompanyContext } from "../contexts/CompanyContext";
import { colors, spacing } from "../design/tokens";
// spacing.sidebarWidth locked at 66 (ROUND 8.5 S1 / V3 boards).
import type { UserRole } from "../types/api";
import { rememberModuleHref } from "../lib/lastModuleNav";
import { resolveSidebarOrder, SIDEBAR_ITEM_META } from "./layout/sidebar-config";
import { isPerfumePath, PERFUME_MODULES, perfumeModuleOf } from "../pages/perfume/perfumeModules";

type SidebarProps = {
  role: UserRole;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
};

export function Sidebar({ role, mobileOpen = false, onMobileClose }: SidebarProps) {
  const location = useLocation();
  const { selectedCompanyId, selectedCompany } = useCompanyContext();
  // SCENTSX: with ScentsX LLC (a distributor) selected, the menu stays the TIO Perfumes menu on every page — its Accounting,
  // Banking and Reports pages run for ScentsX, and no carrier module (dispatch, drivers, fleet …) is offered.
  const scentsxWorkspace = selectedCompany?.company_type === "distributor";

  // Uniform sidebar order for every operator — single source of truth is SIDEBAR_DEFAULT_ORDER.
  // Order does not depend on per-user prefs or role (Jorge 2026-06-16). Item *visibility* is still
  // permission-gated below via `visibleRoles`.
  const order = useMemo(() => resolveSidebarOrder(), []);

  const severeArrivingSoonQuery = useQuery({
    queryKey: ["sidebar", "maintenance-severe-badge", selectedCompanyId ?? ""],
    queryFn: () =>
      getArrivingSoon({
        operating_company_id: selectedCompanyId!,
        within_hours: 48,
        severity_min: "severe",
        include_already_arrived: true,
        include_non_yard_destination: true,
      }),
    enabled: Boolean(selectedCompanyId),
    refetchInterval: 60_000,
  });

  const severeBadgeCount = Number(severeArrivingSoonQuery.data?.counts?.severe ?? 0);

  // ROUND 24.2 (owner 2026-09-14) — "a count badge on Dispatch in the nav, fed by
  // listQuicksaveDrafts, so an abandoned draft is visible without opening the list." Same wiring
  // shape as the maintenance-severe badge above; listQuicksaveDrafts already existed
  // (quicksave.routes.ts) with zero callers until this.
  const quicksaveDraftsQuery = useQuery({
    queryKey: ["sidebar", "dispatch-drafts-badge", selectedCompanyId ?? ""],
    queryFn: () => listQuicksaveDrafts(selectedCompanyId!),
    enabled: Boolean(selectedCompanyId),
    refetchInterval: 60_000,
  });
  const draftsBadgeCount = quicksaveDraftsQuery.data?.drafts?.length ?? 0;

  const visibleMetas = useMemo(
    () =>
      order
        .map((id) => SIDEBAR_ITEM_META[id])
        .filter((meta) => !meta.visibleRoles || meta.visibleRoles.includes(role)),
    [order, role]
  );

  return (
    <>
      {mobileOpen ? (
        <button
          type="button"
          aria-label="Close navigation"
          className="fixed inset-0 z-40 bg-black/45 md:hidden"
          onMouseDown={() => onMobileClose?.()}
        />
      ) : null}
      <aside
        className={`sidebar z-50 min-h-0 shrink-0 flex-col overflow-y-auto overscroll-contain text-white md:z-auto md:flex max-lg:overflow-x-hidden ${
          mobileOpen ? "fixed inset-y-0 left-0 flex md:relative md:inset-auto" : "hidden md:flex"
        }`}
        // NAVY-NOT-BLACK LAW (owner ruling 2026-09-04) — was a hardcoded rgb(27, 35, 51) / #1B2333
        // literal that bypassed the shared token entirely (colors.sidebarBg existed and was never
        // read here). #1B2333 is technically navy but low-saturation enough to read as near-black
        // on most monitors — the owner's own complaint. Now reads colors.sidebarBg, the same blue
        // already owner-approved for the table header row (#14314F, 2026-09-03).
        // ROUND 8.5 S1 — board rail is 66px (V3 chrome), not Tailwind w-20 (80px).
        style={{
          width: isPerfumePath(location.pathname) || scentsxWorkspace ? spacing.perfumeSidebarWidth : spacing.sidebarWidth,
          background: colors.sidebarBg,
          borderRight: `1px solid ${colors.sidebarBorder}`,
        }}
      >
        {isPerfumePath(location.pathname) || scentsxWorkspace ? (
          <PerfumeSidebarItems search={location.search} onNavigate={() => onMobileClose?.()} />
        ) : (
        <div className="flex min-h-full flex-col items-center gap-1 py-2">
          {visibleMetas.map((meta) => {
            const forceReportsActive = meta.id === "reports" && location.pathname.startsWith("/reports/");
            const forceAccountingActive = meta.id === "accounting" && location.pathname.startsWith("/accounting");
            // ROUND 443.254 N1 — every /driver-finance/… leaf keeps SETTLEMENTS lit (not Drivers/Accounting).
            const forceSettlementsActive =
              meta.id === "settlements" && location.pathname.startsWith("/driver-finance");
            const forceActive = forceReportsActive || forceAccountingActive || forceSettlementsActive;
            const showMaintBadge = meta.badgeKey === "maintenance_severe" && severeBadgeCount > 0;
            const showDraftsBadge = meta.badgeKey === "dispatch_drafts" && draftsBadgeCount > 0;
            return (
              <div key={meta.id} className="w-full">
                <NavLink
                  to={meta.to}
                  data-tour={meta.dataTour}
                  onClick={() => {
                    rememberModuleHref(meta.to);
                    onMobileClose?.();
                  }}
                  className={({ isActive }: { isActive: boolean }) =>
                    `relative flex w-full flex-col items-center justify-center hover:bg-white/5 ${isActive || forceActive ? "bg-white/10" : ""}`
                  }
                  style={{ height: spacing.sidebarItemHeight, padding: "10px 4px 9px" }}
                >
                  {({ isActive }: { isActive: boolean }) => (
                    <>
                      <div className="flex items-center justify-center">
                        <meta.Icon className="h-4 w-4" />
                        {showMaintBadge ? (
                          <span className="ml-1 rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-semibold leading-none text-white">
                            {severeBadgeCount}
                          </span>
                        ) : null}
                        {showDraftsBadge ? (
                          <span
                            className="ml-1 rounded-full bg-[#4B5563] px-1.5 py-0.5 text-xs font-semibold leading-none text-white"
                            data-testid="dispatch-nav-drafts-badge"
                          >
                            {draftsBadgeCount}
                          </span>
                        ) : null}
                      </div>
                      <span
                        className="mt-1 leading-none uppercase"
                        style={{
                          color: "white",
                          fontSize: 8.5,
                          fontWeight: isActive || forceActive ? 600 : 400,
                          letterSpacing: "0.03em",
                          textAlign: "center",
                          maxWidth: "100%",
                          padding: "0 2px",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {meta.label}
                      </span>
                    </>
                  )}
                </NavLink>
              </div>
            );
          })}
        </div>
        )}
      </aside>
    </>
  );
}

/**
 * TIO Perfumes workspace (owner 2026-11-26 17:38 CT: "only visible for TIO Perfumes … our own modules"): on /perfume the
 * rail shows the perfume modules only — no carrier module — and on carrier pages none of these show.
 */
function PerfumeSidebarItems({ search, onNavigate }: { search: string; onNavigate: () => void }) {
  const active = perfumeModuleOf(new URLSearchParams(search).get("tab")).id;
  return (
    <div className="flex min-h-full flex-col items-center gap-1 py-2" data-testid="perfume-sidebar">
      {PERFUME_MODULES.map((m) => {
        const on = m.id === active;
        return (
          <div key={m.id} className="w-full">
            <NavLink
              to={`/perfume?tab=${m.tabs[0]}`}
              onClick={onNavigate}
              data-testid={`perfume-nav-${m.id}`}
              aria-current={on ? "page" : undefined}
              className={`relative flex w-full flex-col items-center justify-center hover:bg-white/5 ${on ? "bg-white/10" : ""}`}
              style={{ height: spacing.sidebarItemHeight, padding: "10px 4px 9px" }}
            >
              <m.Icon className="h-4 w-4" />
              <span className="mt-1 leading-none uppercase"
                style={{ color: "white", fontSize: 9, fontWeight: on ? 600 : 400, letterSpacing: "0.03em", textAlign: "center", maxWidth: "100%", padding: "0 4px", lineHeight: 1.15, whiteSpace: "normal", overflowWrap: "anywhere" }}>
                {m.label}
              </span>
            </NavLink>
          </div>
        );
      })}
    </div>
  );
}
