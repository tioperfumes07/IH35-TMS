import { describe, it, expect } from "vitest";
import { ownerDisplayName } from "./items.service.js";
import { identify } from "./normalize.js";

const idOf = (d: string, brand: string, gender: string) => identify({ description: d, brand, gender } as never);

describe("L.154 a typed item name shows as typed", () => {
  it("keeps NEW and word order", () => {
    expect(ownerDisplayName(idOf("KIDS GIRL NEW 100ML EDT TESTER", "TOUS", "Women"), "KIDS GIRL NEW")).toBe("TOUS · KIDS GIRL NEW · 100 ml · EDT · Women · TESTER");
  });
  it("keeps POUR FEMME", () => {
    expect(ownerDisplayName(idOf("9 AM POUR FEMME 100ML EDP", "AFNAN", "Women"), "9 AM POUR FEMME")).toBe("AFNAN · 9 AM POUR FEMME · 100 ml · EDP · Women");
  });
  it("a typed name that repeats the house is not printed twice", () => {
    expect(ownerDisplayName(idOf("AFNAN 9PM 150ML EDP", "AFNAN", "Men"), "AFNAN 9PM")).toBe("AFNAN · 9PM · 150 ml · EDP · Men");
  });
});
