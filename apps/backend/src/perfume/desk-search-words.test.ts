import { describe, it, expect } from "vitest";
import { searchRows, type GridRow } from "./desk.service.js";
const row = (brand: string, name: string, line = ""): GridRow => ({ brand, name, display_name: `${brand} · ${name}`, line_text: line, code: "", upcs: "", sku: "" });
const rows = [row("AFNAN", "9 AM"), row("AFNAN", "9AM DIVE"), row("ACQUA DI PARMA", "CAMELIA"), row("LATTAFA", "KHAMRAH"), row("AFNAN", "9PM")];
const names = (q: string) => searchRows(rows, q).map((r) => r.name);
describe("L.160 desk search: short words are whole words; spaces optional", () => {
  it("'9 am' and '9am' find the same 9am items, never PARMA / CAMELIA", () => {
    expect(names("9 am")).toEqual(["9 AM", "9AM DIVE"]);
    expect(names("9am")).toEqual(["9 AM", "9AM DIVE"]);
  });
  it("a longer word may still be part of a word", () => { expect(names("khamra")).toEqual(["KHAMRAH"]); });
  it("9pm is not 9am", () => { expect(names("9pm")).toEqual(["9PM"]); });
});
