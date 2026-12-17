import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { cheapest3, houseOf, HOUSE_NOT_LISTED, kindOfLine, sellingCents } from "./all-reports-house-tab.js";
import { ALL_REPORT_TABS } from "./all-reports-conditions.js";
import { markBelowMyCost } from "./desk-report-tabs.js";

const TIERS = [{ over_cents: 0, cushion_cents: 25 }, { over_cents: 2000, cushion_cents: 50 }, { over_cents: 3000, cushion_cents: 75 }, { over_cents: 4000, cushion_cents: 100 }];

describe("L.160 By house and brand tab", () => {
  it("is a selectable tab of the all-reports export", () => {
    expect(ALL_REPORT_TABS.map(([k]) => k)).toContain("house");
  });
  it("maps brands to their house from the 12-2 file, aliases included; an unknown brand is never guessed", () => {
    expect(houseOf("CAROLINA HERRERA")).toBe("PUIG");
    expect(houseOf("swiss army")).toBe("VICTORINOX");
    expect(houseOf("VICTORIAS SECRET")).toBe("VICTORIA'S SECRET");
    expect(houseOf("MICHAEL KORS")).toBe("EUROITALIA");
    expect(houseOf("KENZO")).toBe(HOUSE_NOT_LISTED);
    expect(houseOf(null)).toBe(HOUSE_NOT_LISTED);
  });
  it("keeps regular goods, sets and body; leaves testers, minis and gifts with purchase out ($0 cost in HK)", () => {
    expect(kindOfLine("EDT(0320)", "M", [], "212 MEN EDT 100ML")).toBe("Men");
    expect(kindOfLine("SETS", "W", ["SET"], "X SET")).toBe("Set Women");
    expect(kindOfLine("BODY PRODUCTS", null, ["BODY"], "MIST")).toBe("Body products");
    expect(kindOfLine("TESTERS(0320)", "M", ["TESTER"], "X (T)")).toBeNull();
    expect(kindOfLine("MINIS - SAMPLES", "W", ["MINI"], "X")).toBeNull();
    expect(kindOfLine("GIFT WITH PURCHASE", null, [], "BAG")).toBeNull();
    expect(kindOfLine("EDP", null, [], "SOMETHING POUR HOMME")).toBe("Men");
  });
  it("ranks vendors by price landed in Laredo: an EXW list is never cheapest on its ex-works price; one row per vendor", () => {
    const three = cheapest3([
      { vendor: "JIZAN", price_cents: 4000, exw_country: "DUBAI" }, // landed 4000+400+100 = 4500
      { vendor: "PCA", price_cents: 4550, exw_country: null },
      { vendor: "PCA", price_cents: 4400, exw_country: null },
      { vendor: "NAND", price_cents: 4700, exw_country: null },
      { vendor: "MTZ", price_cents: 4800, exw_country: null },
    ]);
    expect(three.map((v) => [v.vendor, v.landed_cents])).toEqual([["PCA", 4400], ["JIZAN", 4500], ["NAND", 4700]]);
  });
  it("selling price = price − the desk's cushion tier ($0.25 / $0.50 >$20 / $0.75 >$30 / $1.00 >$40)", () => {
    expect(sellingCents(1500, TIERS)).toEqual({ cushion: 25, selling: 1475 });
    expect(sellingCents(2000, TIERS)).toEqual({ cushion: 25, selling: 1975 });
    expect(sellingCents(2050, TIERS)).toEqual({ cushion: 50, selling: 2000 });
    expect(sellingCents(4550, TIERS)).toEqual({ cushion: 100, selling: 4450 });
    expect(sellingCents(10, TIERS)).toEqual({ cushion: 10, selling: 0 });
  });
});

describe("L.160 Purchase tab: a vendor selling below my avg cost is yellow", () => {
  it("marks List price + Cushion when list − cushion < My avg cost, and nothing else", () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Purchase · compare vendors");
    ws.getRow(1).values = ["ITEM", "", "MINE", "VENDOR A", "", "VENDOR B", ""];
    ws.getRow(2).values = ["Brand", "Name", "My avg cost", "List price", "Cushion", "List price", "Cushion"];
    ws.getRow(3).values = ["X", "below", 48.6, 45.5, 1, 50, 1];       // A sells 44.50 < 48.60 → yellow; B 49 ≥ 48.60 → not
    ws.getRow(4).values = ["X", "no cost", null, 10, 0.25, null, null]; // no avg cost → never marked
    ws.getRow(5).values = ["X", "equal", 20, 20.25, 0.25, null, null];  // 20.00 is not below 20.00
    expect(markBelowMyCost(ws)).toBe(1);
    const argb = (r: number, c: number) => (ws.getRow(r).getCell(c).fill as ExcelJS.FillPattern | undefined)?.fgColor?.argb;
    expect(argb(3, 4)).toBe("FFFFFF00"); expect(argb(3, 5)).toBe("FFFFFF00");
    expect(argb(3, 6)).toBeUndefined(); expect(argb(4, 4)).toBeUndefined(); expect(argb(5, 4)).toBeUndefined();
  });
});
