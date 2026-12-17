import { describe, expect, it } from "vitest";
import { planHeal, splitMoveAllowed } from "./desk.service.js";
import { addItem, emptyIndex, type MatchIndex } from "./matching.js";
import { identify, looseKey } from "./normalize.js";

/** L.87 (Lead 12-10): Rematch's heal only FILLS an item from its one vendor's lines — it never changes a product.
 *  Measured on the live file 12-10: the unguarded heal planned 1,993 changes (373 merges); guarded, 391 (20 merges). */
function index(items: Array<{ id: string; brand: string; name: string; size: number | null; conc?: string; gender?: string; flags?: string[] }>): MatchIndex {
  const ix = emptyIndex({});
  for (const i of items) {
    const id = identify({ description: [i.name, i.size ? `${i.size}ML` : "", i.conc ?? "", (i.flags ?? []).join(" ")].join(" "), brand: i.brand, gender: i.gender === "M" ? "Men" : i.gender === "W" ? "Women" : i.gender === "U" ? "Unisex" : null });
    addItem(ix, { id: i.id, brand: id.brand, name: id.nameText, sizeMl: id.sizeMl, conc: id.conc, gender: id.gender, flags: id.flags, identityKey: id.key, looseKey: looseKey(id), displayName: `${id.brand} ${id.nameText}` });
  }
  return ix;
}
const read = (description: string, brand: string | null = null) => identify({ description, brand, size: null, gender: null });

describe("planHeal — a heal fills, it never changes the product", () => {
  it("fills a missing gender the line prints in ( M )", () => {
    const ix = index([{ id: "a", brand: "BHARARA", name: "CHAMPAGNE BLUE", size: 100, conc: "EDP" }, { id: "z", brand: "BHARARA", name: "KING", size: 100, conc: "EDP", gender: "M" }]);
    const line = "BHARARA CHAMPAGNE BLUE ( M ) EDP SP 3.4 OZ";
    const next = planHeal(ix, ix.items.get("a")!, [read(line, "BHARARA")], [line]);
    expect(next?.gender).toBe("M");
  });
  it("never turns a tester into the regular bottle (M5) — the section-header tester mark is not on the line", () => {
    const ix = index([{ id: "t", brand: "BURBERRY", name: "SPORT", size: 2, conc: "EDT", gender: "M", flags: ["MINI", "TESTER"] }, { id: "r", brand: "BURBERRY", name: "SPORT", size: 2, conc: "EDT", gender: "M", flags: ["MINI"] }]);
    const line = "BURBERRY SPORT 2ML MINI EDT (M)";
    expect(planHeal(ix, ix.items.get("t")!, [read(line, "BURBERRY")], [line])).toBeNull();
  });
  it("never overwrites a known type, gender or size (M4: PARFUM ≠ EDP)", () => {
    const ix = index([{ id: "o", brand: "MICHAEL MALUL", name: "OCEAN NOIR", size: 100, conc: "PARFUM", gender: "M", flags: ["TESTER"] }, { id: "q", brand: "MICHAEL MALUL", name: "X", size: 100, conc: "EDP", gender: "M" }]);
    const line = "MICHAEL MALUL OCEAN NOIR TESTER EDP 100ML (M)";
    expect(planHeal(ix, ix.items.get("o")!, [read(line, "MICHAEL MALUL")], [line])).toBeNull();
  });
  it("never gives a brandless item a house its line does not print", () => {
    const ix = index([{ id: "h", brand: "", name: "HEAVEN SCENT EGYPTIAN MUSK ROLLON", size: null }, { id: "f", brand: "FREDERIC MALLE", name: "MUSC RAVAGEUR", size: 100, conc: "EDP" }]);
    const line = "HEAVEN SCENT EGYPTIAN MUSK ROLLON";
    expect(planHeal(ix, ix.items.get("h")!, [read(line, "FREDERIC MALLE")], [line])).toBeNull();
  });
  it("never drops or adds a word that names the fragrance on a rename", () => {
    const ix = index([{ id: "v", brand: "VERSACE", name: "DYLAN BLUE", size: 10, conc: "EDT", gender: "M", flags: ["MINI"] }, { id: "w", brand: "VERSACE", name: "EROS", size: 100, conc: "EDT", gender: "M" }]);
    const line = "VERSACE DYLAN BLUE TRAVEL 10ML MINI EDT (M)";
    expect(planHeal(ix, ix.items.get("v")!, [read(line, "VERSACE")], [line])).toBeNull();
  });
  it("never merges two bottles of different gender", () => {
    const ix = index([{ id: "p", brand: "PRADA", name: "IRIS CEDRE", size: 100, conc: "EDP", gender: "U", flags: [] }, { id: "q", brand: "PRADA", name: "IRIS CEDRE", size: 100, conc: "EDP", gender: "W" }]);
    // force p's stored key to differ so a heal is considered
    ix.items.get("p")!.identityKey = "PRADA|LES INFUSIONS CEDRE|100|EDP|U|";
    const line = "PRADA IRIS CEDRE EDP 100ML";
    expect(planHeal(ix, ix.items.get("p")!, [read(line, "PRADA")], [line])).toBeNull();
  });
});

describe("splitMoveAllowed — the split pass moves a line only to the same product (L.88)", () => {
  const item = (flags: string[], conc = "EDP", gender = "U") => ({ id: "x", brand: "MICHAEL MALUL", name: "GINGER MIST", sizeMl: 100, conc, gender, flags, identityKey: "", looseKey: "", displayName: "" });
  it("a tester item never goes to the regular bottle, even when the line itself prints no tester mark", () => {
    expect(splitMoveAllowed(item(["TESTER"]), item([]), read("MALUL GINGER MIST EDP 100ML (U)", "MICHAEL MALUL"))).toBe(false);
  });
  it("UNBOXED is a tester (M5)", () => {
    expect(splitMoveAllowed(item(["UNBOXED"]), item(["TESTER"]), read("MALUL GINGER MIST EDP 100ML TESTER", "MICHAEL MALUL"))).toBe(true);
  });
  it("a known type or gender never changes (M4)", () => {
    expect(splitMoveAllowed(item(["TESTER"], "PARFUM"), item(["TESTER"], "EDP"), read("MALUL OCEAN NOIR EDP 100ML TESTER", "MICHAEL MALUL"))).toBe(false);
    expect(splitMoveAllowed(item([], "EDP", "W"), item([], "EDP", "M"), read("MALUL X EDP 100ML", "MICHAEL MALUL"))).toBe(false);
  });
  it("the same bottle moves", () => {
    expect(splitMoveAllowed(item([]), item([]), read("MALUL GINGER MIST EDP 100ML (U)", "MICHAEL MALUL"))).toBe(true);
  });
});

describe("splitMergedItem — Unmerge gives back the lines the owner ticks (L.89)", () => {
  it("only lines that sit on the item it was merged into; the picked count must match", async () => {
    const calls: Array<[string, unknown[]]> = [];
    const fake = {
      query: async (q: string, v: unknown[] = []) => {
        calls.push([q, v]);
        if (q.includes("FOR UPDATE")) return { rows: [{ id: "t", display_name: "MALUL GINGER MIST TESTER", merged_into_id: "r", identity_key: "K" }] };
        if (q.includes("FROM perfume.items") && q.includes("WHERE id = $1") && !q.includes("UPDATE")) return { rows: [{ id: "r", display_name: "MALUL GINGER MIST", merged_into_id: null, internal_code: null, flags: [] }] };
        if (q.includes("jsonb_array_elements_text")) return { rows: [] };
        if (q.includes("r.id = ANY($2::uuid[])")) return { rows: [{ id: "row1", vendor_id: "v", brand: null, description: "MALUL GINGER MIST EDP 100ML", size_text: null, upc: null }] };
        return { rows: [], rowCount: 0 };
      },
    } as never;
    const { splitMergedItem } = await import("./items.service.js");
    await expect(splitMergedItem(fake, "u", "t", { rowIds: ["row1", "row2"] })).rejects.toThrow(/1 of the picked lines are not on/);
  });
});

// L.158b (measured 12-16 10:51 UTC): an import's own heal pass skipped planHeal and renamed items straight from the line.
describe("an import heals only through planHeal (L.158b)", () => {
  it("a line printing a sub-house never moves the item's house (LATTAFA → LATTAFA PRIDE)", () => {
    const ix = index([{ id: "l", brand: "LATTAFA", name: "PRIDE RAGHAD", size: 100, conc: "EDP" }, { id: "p", brand: "LATTAFA PRIDE", name: "ART", size: 100, conc: "EDP" }]);
    const line = "LATTAFA PRIDE RAGHAD 100ML EDP SPRAY";
    expect(planHeal(ix, ix.items.get("l")!, [read(line, "LATTAFA PRIDE")], [line])).toBeNull();
  });
  it("L.158e: a heal never only reorders a name (AFNAN HIS HIGHNESS X BROWN)", () => {
    const ix = emptyIndex({});
    addItem(ix, { id: "a", brand: "AFNAN", name: "HIS HIGHNESS X BROWN", sizeMl: 100, conc: "EDP", gender: "M", flags: [], identityKey: "AFNAN|HIS HIGHNESS X BROWN|100|EDP|M|", looseKey: "HIS HIGHNESS X BROWN|100|EDP|M|", displayName: "x" });
    addItem(ix, { id: "z", brand: "AFNAN", name: "9PM", sizeMl: 100, conc: "EDP", gender: "M", flags: [], identityKey: "AFNAN|9PM|100|EDP|M|", looseKey: "x", displayName: "x" });
    const line = "AFNAN - X HIS HIGHNESS BROWN M 3.4 EDP SP.";
    expect(planHeal(ix, ix.items.get("a")!, [read(line, "AFNAN")], [line])).toBeNull();
  });
  it("L.158e: a heal never repeats a word in the name (KHADLAJ NAGHAM CONCENTRATED OIL → … OIL OIL)", () => {
    const ix = emptyIndex({});
    addItem(ix, { id: "k", brand: "KHADLAJ", name: "NAGHAM CONCENTRATED OIL", sizeMl: 18, conc: "PARFUM", gender: "M", flags: ["OIL"], identityKey: "KHADLAJ|NAGHAM CONCENTRATED OIL|18|PARFUM|M|OIL", looseKey: "x", displayName: "x" });
    addItem(ix, { id: "z", brand: "KHADLAJ", name: "HAREEM", sizeMl: 100, conc: "EDP", gender: "W", flags: [], identityKey: "KHADLAJ|HAREEM|100|EDP|W|", looseKey: "y", displayName: "y" });
    const line = "KHADLAJ - NAGHAM 18ML CONCENTRATED PERFUME OIL";
    const r = read(line, "KHADLAJ");
    const next = planHeal(ix, ix.items.get("k")!, [r], [line]);
    expect(next == null || !/\bOIL OIL\b/.test(next.nameText)).toBe(true);
  });
  it("L.158c: a house-only line heals an item whose name is only a gender letter (4711 · U → 4711)", () => {
    const ix = emptyIndex({});
    addItem(ix, { id: "s", brand: "4711", name: "U", sizeMl: null, conc: "", gender: "", flags: [], identityKey: "HEALTEST|U|100|EDC|?|", looseKey: "HEALTEST|U|100|EDC|?|", displayName: "U" });
    addItem(ix, { id: "o", brand: "4711", name: "ORIGINAL ROLLON", sizeMl: 10, conc: "EDC", gender: "U", flags: [], identityKey: "4711|ORIGINAL ROLLON|10|EDC|U|", looseKey: "x", displayName: "x" });
    const line = "4711 3.4 EDC U  (130562) - Germany - 30pcs ByBox";
    const next = planHeal(ix, ix.items.get("s")!, [read(line, "4711")], [line]);
    expect(next?.key).toBe("4711||100|EDC|U|");
    expect(next?.nameText).toBe("4711");
  });
  it("L.158c: a house-only line never renames an item that has a fragrance name", () => {
    const ix = index([{ id: "h", brand: "PARIS HILTON", name: "HEIRESS", size: 100, conc: "EDP", gender: "W" }, { id: "z", brand: "PARIS HILTON", name: "CAN CAN", size: 100, conc: "EDP", gender: "W" }]);
    const line = "PARIS HILTON 3.4 EDP L";
    expect(planHeal(ix, ix.items.get("h")!, [read(line, "PARIS HILTON")], [line])).toBeNull();
  });
  it("importList hands the heal pass only planHeal's reading", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("./desk.service.ts", import.meta.url), "utf8");
    const body = src.slice(src.indexOf("export async function importList"), src.indexOf("const healed = await healItems(c, heals);"));
    expect(body).toContain("planHeal(ix, cur, e.ids, e.desc)");
    expect(body).not.toMatch(/heals\.set\(l\.itemId, l\.identity\)/);
  });
});
