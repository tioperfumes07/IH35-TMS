/**
 * L.134 (owner 12-12-2026 10:09 CT): "is our price list correct? … we need to verify we put the prices correctly or matched
 * correctly to the correct items. this was done before engines were updated and fixed … we might have made mistakes."
 * Pure checks: one stored link (price line → item) against what the line itself says and what today's engine picks.
 * No write. desk.service.ts auditMatches runs it over every matched line of every list in use.
 */
import { brandNamedEitherSide, type IndexItem } from "./matching.js";
import type { Identity } from "./normalize.js";

export type AuditFlag = "item_gone" | "engine_disagrees" | "size" | "tester_set_mini" | "brand" | "conc" | "price_outlier";
/** Flags that make a different product (a tester is not the retail bottle; a set is not the bottle). */
const KIND_FLAGS = ["TESTER", "SET", "MINI", "REFILL", "UNBOXED", "DAMAGED"];

export function auditLink(a: {
  line: Identity; storedItem: IndexItem | null; engineItemId: string | null; storedItemId: string; confirmed: boolean;
  priceCents: number | null; medianOthersCents: number | null;
  /** L.141 — the line's own text and the brand alias table, so the brand check reads what the vendor wrote. */
  description?: string; brandAliases?: Record<string, string>;
}): AuditFlag[] {
  const f: AuditFlag[] = [];
  const it = a.storedItem;
  if (!it) return ["item_gone"];
  if (!a.confirmed && a.engineItemId && a.engineItemId !== a.storedItemId) f.push("engine_disagrees");
  // L.141 (owner 12-12-2026 "continue … the engines"): the first audit flagged 3,630 links of 3,744 as wrong-item, almost all
  // false (FRAGRANCE WORLD JUST ASWAD on FRAGRANCE WORLD · JUST ASWAD = "brand"; 4.1 oz on 125 ml = "size"; EXTRAIT on EDP =
  // "conc"; MINI 20 ML on a 20 ml item = "tester_set_mini"). The checks now use the same rules the engine refuses on
  // (matching.ts upcContradiction): size >12% apart and neither side a set; tester/set/refill/unboxed/damaged differ (MINI only
  // when the sizes also differ); EDT/EDP/EDC clash; a brand neither side names.
  const isSet = a.line.flags.includes("SET") || it.flags.includes("SET");
  // L.141b: vials (both ≤ 2 ml) are one product whatever the vendor writes (0.03 oz / 1 ml / 1.2 ml).
  const vials = !!(a.line.sizeMl && it.sizeMl && a.line.sizeMl <= 2 && it.sizeMl <= 2);
  const sizesFar = !vials && !!(a.line.sizeMl && it.sizeMl && Math.abs(a.line.sizeMl - it.sizeMl) / Math.max(a.line.sizeMl, it.sizeMl) > 0.12);
  if (sizesFar && !isSet) f.push("size");
  // L.141b: an unboxed bottle is a tester ("UNBOXED" on the line = "TESTER UNBOXED" on the item).
  const kinds = (xs: string[]) => [...new Set(xs.flatMap((x) => (x === "UNBOXED" ? ["TESTER"] : [x])))]
    .filter((x) => KIND_FLAGS.includes(x) && (x !== "MINI" || sizesFar)).sort().join(",");
  if (kinds(a.line.flags) !== kinds(it.flags)) f.push("tester_set_mini");
  if (a.line.brand && it.brand && a.line.brandFrom !== "product") {
    const al = a.brandAliases ?? {}; const norm = (b: string) => (al[b.toUpperCase()] ?? b).toUpperCase();
    const lineText = { nameText: `${a.line.nameText ?? ""} ${a.description ?? ""}` };
    if (norm(a.line.brand) !== norm(it.brand) && !brandNamedEitherSide(a.line.brand, it.brand, lineText, it)
      && !sameBrandLoose(a.line.brand, it.brand, `${a.description ?? ""} ${a.line.nameText ?? ""}`, `${it.displayName ?? ""} ${it.name ?? ""}`)) f.push("brand");
  }
  // L.141b: EDT↔EDC is how vendors and the catalog name the same men's cologne (Clinique Happy, Liz Claiborne Curve,
  // Michael Jordan) — only a clash with EDP is a different product.
  const CLASH = new Set(["EDT|EDP", "EDP|EDT", "EDP|EDC", "EDC|EDP"]);
  if (CLASH.has(`${a.line.conc}|${it.conc}`)) f.push("conc");
  if (a.priceCents && a.medianOthersCents && (a.priceCents < a.medianOthersCents * 0.4 || a.priceCents > a.medianOthersCents * 2.5)) f.push("price_outlier");
  return f;
}

/** L.141b — words the line reader takes as a brand that are not one ("(L) CLEAN", "BODY", an empty brand cell). */
const NOT_A_BRAND = new Set(["CLEAN", "BODY", "UNDEFINED", "NULL", "N/A"]);
const words = (t: string) => t.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
const compact = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, "");
const initials = (t: string) => words(t).map((w) => w[0]).join("");
/** L.141b — the same brand spelled another way: "SO..." / "SO...?", "BCBG MAXAZRIA" / "MAX AZARIA · BCBG MAX AZRIA",
 *  "FRAGRANCE COUTURE" / "FC", "ISSEY" in "L'Eau D Issey" for ISSEY MIYAKE, "LUCKY BRAND" / "LUCKY YOU". */
export function sameBrandLoose(lineBrand: string, itemBrand: string, lineText: string, itemText: string): boolean {
  if (NOT_A_BRAND.has(compact(lineBrand)) || !compact(lineBrand)) return true;
  if (compact(lineBrand) === compact(itemBrand)) return true;
  const lt = new Set(words(lineText)), itx = new Set([...words(itemText), ...words(itemBrand)]);
  if (words(lineBrand).some((w) => w.length >= 4 && itx.has(w))) return true;
  if (words(itemBrand).some((w) => w.length >= 4 && lt.has(w))) return true;
  const ib0 = words(itemBrand)[0] ?? "", lb0 = words(lineBrand)[0] ?? "";
  if (ib0.length >= 2 && ib0 === initials(lineBrand)) return true;
  if (lb0.length >= 2 && lb0 === initials(itemBrand)) return true;
  return false;
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((x, y) => x - y); const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}
