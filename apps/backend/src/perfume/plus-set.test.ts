import { describe, expect, it } from "vitest";
import { identify } from "./normalize.js";

// L.96 (12-10, my-lists line test): a sized bottle joined by "+" to another piece is a SET, even with no size after the "+".
describe("plus-joined pieces read as a SET", () => {
  const flags = (d: string) => identify({ brand: null, description: d }).flags;
  it("HK set lines", () => {
    expect(flags("B PULSE EDP100ML+SG+BM+BDYMST(W")).toContain("SET");
    expect(flags("BUNITED EDT100ML+DEO '07 (M)")).toEqual(expect.arrayContaining(["SET", "BODY"]));
    expect(flags("EMP 10ML EDT+ETM 10ML EDT+CKF")).toContain("SET");
  });
  it("a bottle with no '+' stays a bottle", () => {
    expect(flags("CK ONE EDT 100ML (U)")).not.toContain("SET");
    expect(flags("SAUVAGE EDT 100ML TESTER")).not.toContain("SET");
  });
  it("a '+' that is not after a size does not make a set", () => {
    expect(flags("CK ONE+ EDT 100ML")).not.toContain("SET");
  });
});
