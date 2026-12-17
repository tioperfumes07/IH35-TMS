import { describe, expect, it } from "vitest";
import { extractRows, guessMapping } from "../perfumeFileReaders";

// L.166 — the Lists tab reads a tiered vendor list at its lowest price, exactly like the server reader.
describe("L.166 Lists tab: tiers → lowest price", () => {
  it("Perfume Source Two Tier (real layout): Short List Offer beats Wholesale", () => {
    const head = ["Item #", "", "Item Description", "Short List Offer", "", "Wholesale", "", "UPC"];
    const sheet = { name: "Item List", cells: [head, [2705, null, "4711 M 10.0 edc splash", 15.5, null, 17, null, "4011700740055"]] } as never;
    const map = guessMapping(head);
    const ex = extractRows(sheet, 0, map);
    expect(ex.rows[0]!.price).toBe("15.50");
    expect(ex.fileTotalCents).toBe(1550);
  });
  it("my own list (keepPriceless) is never read with tiers", () => {
    const head = ["Description", "UPC", "Cost", "Special price"];
    const sheet = { name: "S", cells: [head, ["A 3.4", "1", 20, 19]] } as never;
    const ex = extractRows(sheet, 0, { desc: 0, upc: 1, price: 2 }, { keepPriceless: true });
    expect(ex.rows[0]!.price).toBe("20.00");
  });
});
