import { describe, expect, it } from "vitest";
import { orderVendors } from "./desk.service.js";
import { ruleFor, type MailRule } from "./mail/engine.js";

// L.165 — owner 2026-12-17 15:31 CT: "for Kanak and those type of vendors … a column per list instead of merging into one".
describe("L.165 a column per list", () => {
  it("a vendor's list column sits right after its parent", () => {
    const v = (short_name: string | null, name: string) => ({ short_name, name });
    const order = orderVendors([v("ZEN", "Zen"), v("PCA SETS", "PCA — SETS"), v("MTZ", "MTZ"), v("PCA NEW ARR", "PCA — NEW ARRIVALS"), v("PCA", "PCA"), v("ELEGANCE ARB", "Elegance ARABIC"), v("ELEGANCE", "Elegance")]);
    expect(order.map((x) => x.short_name)).toEqual(["PCA", "PCA NEW ARR", "PCA SETS", "MTZ", "ELEGANCE", "ELEGANCE ARB", "ZEN"]);
  });

  it("each file goes to its own list; the longer file text wins a tie", () => {
    const r = (id: string, from_address: string, file_text: string | null): MailRule =>
      ({ id, from_address, file_text, vendor_id: id, special: false, ignore: false }) as MailRule;
    const rules = [r("ps", "info-perfumesourceinc.com@shared1.ccsend.com", null), r("ps-short", "info-perfumesourceinc.com@shared1.ccsend.com", "Short List"),
      r("ps-reduced", "info-perfumesourceinc.com@shared1.ccsend.com", "Reduced Pricing"), r("pca", "@perfume-center.com", null),
      r("pca-new", "@perfume-center.com", "NEW-ARRIVALS"), r("pca-sets", "@perfume-center.com", "SETS.PRICE")];
    const ps = "info-perfumesourceinc.com@shared1.ccsend.com";
    expect(ruleFor(rules, ps, "Link · Complete List Offer Two Tier Pricing 12.16.2026 .xlsx Download.xlsx")?.id).toBe("ps");
    expect(ruleFor(rules, ps, "Link · Reduced Pricing To Move Short List Offer .xlsx Download.xlsx")?.id).toBe("ps-reduced");
    expect(ruleFor(rules, ps, "Link · YSL Valentino Marc Jacobs Sets Short List Offer .xlsx Download.xlsx")?.id).toBe("ps-short");
    expect(ruleFor(rules, "kanak@perfume-center.com", "PRICE-LIST-12-16-2026.xls")?.id).toBe("pca");
    expect(ruleFor(rules, "kanak@perfume-center.com", "NEW-ARRIVALS-12-16-2026.xls")?.id).toBe("pca-new");
    expect(ruleFor(rules, "kanak@perfume-center.com", "SETS.PRICE-LIST.12-17-2026.xls")?.id).toBe("pca-sets");
  });
});

import { isSpecialFile } from "./mail/engine.js";
describe("L.165b a list column's file replaces that column's previous list", () => {
  it("NEW ARRIVALS in its own column is the column's full list; in the parent column it stays a special", () => {
    expect(isSpecialFile(false, false, true, "JIZAN NEW ARRIVALS 17.12.2026.xlsx", "JIZAN NEW ARRIVALS")).toBe(false);
    expect(isSpecialFile(false, false, false, "JIZAN NEW ARRIVALS 17.12.2026.xlsx", "JIZAN NEW ARRIVALS")).toBe(true);
    expect(isSpecialFile(false, true, true, "x.xlsx", null)).toBe(true);   // a rule the owner marked special stays special
    expect(isSpecialFile(true, true, false, "x.xlsx", null)).toBe(false);  // keeps-items vendors never special (L.131)
  });
});

describe("L.165c a list column follows its parent by name", () => {
  it("Perfume Source's list columns come right after it, before Perfumes USA", () => {
    const v = (short_name: string | null, name: string) => ({ short_name, name });
    const order = orderVendors([v("PERF USA", "Perfumes USA"), v("PERFSRC ARAB", "Perfume Source Inc — ARABIC LINES"), v("PERF SOURCE", "Perfume Source Inc"),
      v("PERFSRC GIFT", "Perfume Source Inc — GIFT SETS"), v("PCA SETS", "Perfume Center of America (Kanak) — GIFT SETS"), v("PCA", "Perfume Center of America (Kanak)"), v("MTZ", "MTZ")]);
    expect(order.map((x) => x.short_name)).toEqual(["PCA", "PCA SETS", "MTZ", "PERF SOURCE", "PERFSRC ARAB", "PERFSRC GIFT", "PERF USA"]);
  });
});
