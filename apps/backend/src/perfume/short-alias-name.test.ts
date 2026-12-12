import { describe, it, expect } from "vitest";
import { identify } from "./normalize.js";
const name = (d: string) => identify({ description: d, brand: "CAROLINA HERRERA", gender: "Men" } as never);
describe("L.161 CH and Herrera for Men are never read as one product", () => {
  it("CH MEN ≠ HERRERA MEN", () => {
    expect(name("CH MEN EDT 100ML (MT)").nameWords).toEqual(["CH"]);
    expect(name("HERRERA MEN EDT 100ML (MT)").nameWords).toEqual(["HERRERA"]);
    expect(name("HERRERA FOR MEN 100ML EDT").nameWords).toEqual(["HERRERA"]);
  });
  it("the house printed before a real name still leaves it", () => {
    expect(name("CH 212 VIP MEN 100ML EDT").nameWords).toEqual(["212", "VIP"]);
  });
});
