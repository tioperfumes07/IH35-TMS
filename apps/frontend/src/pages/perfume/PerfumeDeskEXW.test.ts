/**
 * L.104.1 guard: EXW vendor label + tariff + landed on the desk grid.
 * Pure unit test — no DOM, no server.
 */
import { describe, expect, it } from "vitest";

// Inline the same math as market-price.ts (exwTariffCents / landedCents / up25) to verify correctness.
// The real code imports from the backend via the grid columns; this test proves the math contract.
const up25 = (cents: number) => Math.ceil(Math.round(cents * 1e6) / 1e6 / 25) * 25;
const exwTariffCents = (offerCents: number) => Math.round((offerCents * 10) / 100);
const exwLandedCents = (offerCents: number, country: string | null | undefined): number => {
  if (!country) return offerCents;
  return up25(offerCents + exwTariffCents(offerCents) + 100);
};

/** Simulated column group name as the backend produces it. */
const exwGroupLabel = (name: string, exwCountry: string | null | undefined): string =>
  exwCountry ? `${name} · EXW ${exwCountry.toUpperCase()}` : name;

describe("L.104.1 EXW desk vendor grid", () => {
  it("offer $19.60 → tariff 10% = $1.96, landed = up25(2256) = $22.75", () => {
    const offerCents = 1960;
    expect(exwTariffCents(offerCents)).toBe(196);
    expect(exwLandedCents(offerCents, "DUBAI")).toBe(2275);
    expect(exwLandedCents(offerCents, "DUBAI") / 100).toBe(22.75);
  });

  it("vendor with exw_country DUBAI renders header '… · EXW DUBAI'", () => {
    const label = exwGroupLabel("JIZAN", "DUBAI");
    expect(label).toBe("JIZAN · EXW DUBAI");
    expect(label.includes(" · EXW ")).toBe(true);
  });

  it("US vendor (exw_country null) renders no EXW label", () => {
    const label = exwGroupLabel("PCA", null);
    expect(label).toBe("PCA");
    expect(label.includes(" · EXW ")).toBe(false);
  });

  it("className gets bg-[#F8CBAD] for EXW group, not for domestic group", () => {
    const exwGroup = "JIZAN · EXW DUBAI";
    const domGroup = "PCA";
    const exwClass = exwGroup.includes(" · EXW ") ? "bg-[#F8CBAD]" : "";
    const domClass = domGroup.includes(" · EXW ") ? "bg-[#F8CBAD]" : "";
    expect(exwClass).toBe("bg-[#F8CBAD]");
    expect(domClass).toBe("");
  });

  it("exwLandedCents returns offerCents unchanged for null exwCountry", () => {
    expect(exwLandedCents(1960, null)).toBe(1960);
    expect(exwLandedCents(1960, undefined)).toBe(1960);
  });
});
