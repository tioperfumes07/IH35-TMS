import { PERFUME_MODULES } from "../../pages/perfume/perfumeModules";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import type { UserRole } from "../../types/api";
import { resolveSidebarOrder, SIDEBAR_ITEM_META } from "../layout/sidebar-config";
import { Sidebar } from "../Sidebar";

const mockInvalidateQueries = vi.fn();
const mockMutateAsync = vi.fn().mockResolvedValue(undefined);

vi.mock("@tanstack/react-query", () => ({
  useQuery: (opts: { queryKey?: unknown[] }) => {
    const key = opts.queryKey ?? [];
    if (key[0] === "user" && key[1] === "preferences") {
      return { data: { preferences: {} }, isLoading: false, isError: false };
    }
    if (key[0] === "sidebar") {
      return { data: { counts: { severe: 0 } }, isLoading: false, isError: false };
    }
    return { data: undefined, isLoading: false, isError: false };
  },
  useMutation: () => ({
    mutateAsync: mockMutateAsync,
    isPending: false,
  }),
  useQueryClient: () => ({
    invalidateQueries: mockInvalidateQueries,
  }),
}));

vi.mock("../../contexts/CompanyContext", () => ({
  useCompanyContext: () => ({ selectedCompanyId: "company-1" }),
}));

function navLabelsForRole(role: UserRole, preferences?: Record<string, unknown>): string[] {
  const order = resolveSidebarOrder(role, preferences);
  return order
    .map((id) => SIDEBAR_ITEM_META[id])
    .filter((m) => !m.visibleRoles || m.visibleRoles.includes(role))
    .map((m) => m.label);
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

describe("Sidebar", () => {
  it("renders width/background/border tokens", () => {
    const { container } = render(
      <MemoryRouter initialEntries={["/home"]}>
        <Sidebar role="Owner" mobileOpen />
      </MemoryRouter>
    );
    const aside = container.querySelector("aside");
    // ROUND 8.5 S1 — board rail width token (66px), not Tailwind w-20.
    expect((aside as HTMLElement).style.width).toBe("66px");
    const style = window.getComputedStyle(aside as HTMLElement);
    // NAVY-NOT-BLACK LAW (owner ruling 2026-09-04) — #1B2333 (near-black) -> #14314F.
    expect(style.backgroundColor).toBe("rgb(20, 49, 79)");
    expect(style.borderRight).toContain("1px solid rgb(42, 50, 66)");
  });

  it("renders nav labels in SIDEBAR_DEFAULT_ORDER for Owner role", () => {
    render(
      <MemoryRouter initialEntries={["/home"]}>
        <Sidebar role="Owner" mobileOpen />
      </MemoryRouter>
    );
    const expected = navLabelsForRole("Owner");
    const expectedSet = new Set(expected);
    const rendered = screen
      .getAllByRole("link")
      .map((el) => el.textContent?.replace(/\s+/g, " ").trim())
      .filter((label) => label && expectedSet.has(label));
    expect(rendered).toEqual(expected);
    const managedLinks = screen
      .getAllByRole("link")
      .filter((el) => expectedSet.has(el.textContent?.replace(/\s+/g, " ").trim() ?? ""));
    const iconCount = managedLinks.filter((el) => el.querySelector("svg")).length;
    expect(iconCount).toBe(expected.length);
  });

  it("resolves the canonical order regardless of role or saved sidebar_order (uniform for all users)", () => {
    const canonical = resolveSidebarOrder();
    // a saved per-user override must be IGNORED
    expect(resolveSidebarOrder("Owner" as UserRole, { sidebar_order: ["help", "home", "reports"] })).toEqual(canonical);
    // a non-Owner role must NOT reorder the rail
    expect(resolveSidebarOrder("Dispatcher" as UserRole, undefined)).toEqual(canonical);
    expect(resolveSidebarOrder("Accountant" as UserRole, { sidebar_order: ["bank"] })).toEqual(canonical);
    expect(resolveSidebarOrder("Mechanic" as UserRole, undefined)).toEqual(canonical);
  });

  // #28730 (complete-design law) draws the rail label at 8.5px inline, white, uppercase — not the 10px
  // text-section-header class it used before.
  it("uses uppercase 8.5px rail labels and active item weight 600", () => {
    render(
      <MemoryRouter initialEntries={["/home"]}>
        <Sidebar role="Owner" />
      </MemoryRouter>
    );
    const homeLink = screen.getByRole("link", { name: /HOME/i });
    const homeLabel = within(homeLink).getByText("HOME");
    expect(homeLabel.style.fontSize).toBe("8.5px");
    expect(homeLabel.className).toContain("uppercase");
    expect(window.getComputedStyle(homeLabel).fontWeight).toBe("600");
  });

  it("applies active and hover backgrounds", () => {
    render(
      <MemoryRouter initialEntries={["/home"]}>
        <Sidebar role="Owner" />
      </MemoryRouter>
    );
    const homeLink = screen.getByRole("link", { name: /HOME/i });
    expect(homeLink.className).toContain("bg-white/10");

    const dispatchLink = screen.getByRole("link", { name: /DISPATCH/i });
    expect(dispatchLink.className).toContain("hover:bg-white/5");
    fireEvent.mouseEnter(dispatchLink);
  });

  it("navigates to target route when item clicked", () => {
    render(
      <MemoryRouter initialEntries={["/home"]}>
        <Sidebar role="Owner" />
        <LocationProbe />
      </MemoryRouter>
    );
    expect(screen.getByTestId("location-probe")).toHaveTextContent("/home");
    fireEvent.click(screen.getByRole("link", { name: /DISPATCH/i }));
    expect(screen.getByTestId("location-probe")).toHaveTextContent("/dispatch");
  });
});

// Owner 2026-11-26 17:38 CT: "THIS SHOULD ONLY BE VISIBLE FOR TIO PERFUMES. AND HAVE OUR OWN MODULES".
describe("TIO Perfumes workspace rail", () => {
  it("on /perfume shows only the perfume modules, lit by the tab's module; on a carrier page none of them", () => {
    const { unmount } = render(<MemoryRouter initialEntries={["/perfume?tab=campaign"]}><Sidebar role="Owner" /></MemoryRouter>);
    const rail = screen.getByTestId("perfume-sidebar");
    expect(within(rail).getAllByRole("link").map((a) => a.textContent)).toEqual(PERFUME_MODULES.map((m) => m.label));
    expect(within(rail).getByText("Compliance")).toBeTruthy();
    // Owner 2026-11-28 19:28 CT: the perfume menu is a little wider than the carrier rail (labels wrap, never cut).
    expect((rail.closest("aside") as HTMLElement).style.width).toBe("96px");
    expect(screen.getByTestId("perfume-nav-campaigns").getAttribute("aria-current")).toBe("page");
    expect(screen.getByTestId("perfume-nav-leads").getAttribute("href")).toBe("/perfume?tab=contacts");
    expect(screen.queryByText("Dispatch")).toBeNull();
    unmount();
    render(<MemoryRouter initialEntries={["/dispatch"]}><Sidebar role="Owner" /></MemoryRouter>);
    expect(screen.queryByTestId("perfume-sidebar")).toBeNull();
    expect(screen.queryByText("Leads")).toBeNull();
  });
});
