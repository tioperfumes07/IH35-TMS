import { describe, expect, it } from "vitest";
import { identify, setDeskBrands } from "./normalize.js";
import { applyNicknames, famousHouse } from "./product-knowledge.js";

/** L.91 — owner 12-10 07:28 CT: "searching lists and translating. Vetiver by guerlain, hugo boss gris = boss bottled
 *  no 6 edt, light bl capri is light blue capri". */
describe("product knowledge — nicknames and famous products", () => {
  it("translates the vendors' nicknames back into the product's words", () => {
    expect(applyNicknames("HB BOSS GRIS 100ML")).toBe("HB BOSS BOTTLED 100ML");
    expect(applyNicknames("HB BOOS TPMIC 100ML")).toBe("HB BOSS TONIC 100ML");
    expect(applyNicknames("LIGHT BL CAPRI H.")).toBe("LIGHT BLUE LOVE IN CAPRI H.");
    expect(applyNicknames("ARIANA THANKS YOUR N")).toBe("ARIANA THANK YOU NEXT");
    expect(applyNicknames("ARIANA THANKS 2.0")).toBe("ARIANA THANK YOU NEXT 2 0");
    expect(applyNicknames("AQUA DI GIO H.")).toBe("ACQUA DI GIO H.");
    expect(applyNicknames("F. AVENUE AETHER EXT")).toBe("FRENCH AVENUE AETHER EXT");
  });
  it("names the house of a famous product only when the desk carries it", () => {
    expect(famousHouse("VETIVER H.", () => true)).toBe("GUERLAIN");
    expect(famousHouse("ROMANCE D. PERF.", () => true)).toBe("RALPH LAUREN");
    expect(famousHouse("TOY STORY 3.4OZ EDT", () => true)).toBe("DISNEY");
    expect(famousHouse("VETIVER H.", (h) => h !== "GUERLAIN")).toBe("");
  });
  it("reads the owner's examples end to end", () => {
    setDeskBrands(["GUERLAIN", "HUGO BOSS", "DOLCE & GABBANA", "DISNEY", "MOSCHINO", "ARIANA GRANDE"]);
    expect(identify({ description: "VETIVER H.", brand: null }).brand).toBe("GUERLAIN");
    const boss = identify({ description: "HB BOSS GRIS 100ML", brand: null });
    expect(boss.brand).toBe("HUGO BOSS");
    expect(boss.nameText).toContain("BOTTLED");
    const capri = identify({ description: "LIGHT BL CAPRI H.", brand: null });
    expect(capri.brand).toBe("DOLCE & GABBANA");
    expect(capri.nameText).toContain("LIGHT BLUE LOVE IN CAPRI");
    expect(identify({ description: "TOY STORY 3.4oZ EDT", brand: null }).brand).toBe("DISNEY");
    expect(identify({ description: "ARIANA THANKS 2.0", brand: null }).sizeMl).toBeNull();
    setDeskBrands([]);
  });
});
