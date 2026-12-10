import { describe, expect, it } from "vitest";
import { houseFromProduct, productHouseIndex, productWords } from "./product-house.js";

/** Owner 12-10-2026 05:43 CT: "Red jeans Versace one million Paco man . Your engine is not working . Our clients wrote in
 *  Spanish and English." A line that prints the product, not the house, is read as the product's house. */
describe("product → house (Spanish and English)", () => {
  const items = [
    { brand: "VERSACE", name: "RED JEANS" }, { brand: "VERSACE", name: "BLUE JEANS" }, { brand: "VERSACE", name: "EROS" }, { brand: "VERSACE", name: "EROS FLAME" },
    { brand: "PACO RABANNE", name: "1 MILLION" }, { brand: "PACO RABANNE", name: "1 MILLION ELIXIR" }, { brand: "PACO RABANNE", name: "ONE MILLION GOLD ELIXIR" },
    { brand: "LANCOME", name: "LA VIE EST BELLE" }, { brand: "LANCOME", name: "LA VIE EST BELLE INTENSEMENT" },
    { brand: "GIORGIO ARMANI", name: "ACQUA GIOIA" }, { brand: "GIORGIO ARMANI", name: "ACQUA DI GIO PROFONDO" },
    { brand: "DISNEY", name: "PRINCESS AURORA" }, { brand: "DISNEY", name: "PRINCESS SNOW WHITE" },
    { brand: "NINA RICCI", name: "L AIR DU TEMPS" }, { brand: "ELIZABETH ARDEN", name: "5TH AVENUE" },
    { brand: "GUERLAIN", name: "VETIVER" }, { brand: "CARVEN", name: "VETIVER" },
    { brand: "JO MILANO", name: "ROLL ON BREATHE CALM" }, { brand: "JO MILANO", name: "ROLL ON ALEXIA" },
  ];
  const idx = productHouseIndex(items, (b) => b);
  it.each([
    ["RED JEANS D.", "VERSACE"], ["BLUE JENS", "VERSACE"], ["ONE MILLION H.", "PACO RABANNE"], ["TESTER ONE MILLION", "PACO RABANNE"],
    ["LA VIDA ES BELLA", "LANCOME"], ["AQUA DI GIOIA D.", "GIORGIO ARMANI"], ["PRINCESA AURORA", "DISNEY"],
    ["PRIMCESS BLANCANIEVES 3.4oz EDT", "DISNEY"], ["AIRES DEL TIEMPO EDT", "NINA RICCI"], ["5TA AVENIDA", "ELIZABETH ARDEN"],
  ])("%s → %s", (line, house) => { expect(houseFromProduct(line, idx)).toBe(house); });
  it("two houses own the product → no house (never a guess)", () => { expect(houseFromProduct("VETIVER H.", idx)).toBe(""); });
  it("packaging words never name a house", () => {
    expect(productWords("ROLL ON LOVELY 6ML L UB")).toEqual(["LOVELY"]);
    expect(houseFromProduct("ROLL ON LOVELY 6ML", idx)).toBe("");
  });
});
