/**
 * L.134 (owner 12-12-2026 10:09 CT): "is our price list correct? … we need to verify we put the prices correctly or matched
 * correctly to the correct items. this was done before engines were updated and fixed … we might have made mistakes."
 * Pure checks: one stored link (price line → item) against what the line itself says and what today's engine picks.
 * No write. desk.service.ts auditMatches runs it over every matched line of every list in use.
 */
import type { IndexItem } from "./matching.js";
import type { Identity } from "./normalize.js";

export type AuditFlag = "item_gone" | "engine_disagrees" | "size" | "tester_set_mini" | "brand" | "conc" | "price_outlier";
/** Flags that make a different product (a tester is not the retail bottle; a set is not the bottle). */
const KIND_FLAGS = ["TESTER", "SET", "MINI", "REFILL", "UNBOXED", "DAMAGED"];

export function auditLink(a: {
  line: Identity; storedItem: IndexItem | null; engineItemId: string | null; storedItemId: string; confirmed: boolean;
  priceCents: number | null; medianOthersCents: number | null;
}): AuditFlag[] {
  const f: AuditFlag[] = [];
  const it = a.storedItem;
  if (!it) return ["item_gone"];
  if (!a.confirmed && a.engineItemId && a.engineItemId !== a.storedItemId) f.push("engine_disagrees");
  if (a.line.sizeMl && it.sizeMl && Math.abs(a.line.sizeMl - it.sizeMl) > 0.5) f.push("size");
  const lk = a.line.flags.filter((x) => KIND_FLAGS.includes(x)).sort().join(",");
  const ik = it.flags.filter((x) => KIND_FLAGS.includes(x)).sort().join(",");
  if (lk !== ik) f.push("tester_set_mini");
  if (a.line.brand && it.brand && a.line.brand !== it.brand && a.line.brandFrom !== "product") f.push("brand");
  const known = (c: string) => !!c && c !== "UNK" && c !== "?";
  if (known(a.line.conc) && known(it.conc) && a.line.conc !== it.conc) f.push("conc");
  if (a.priceCents && a.medianOthersCents && (a.priceCents < a.medianOthersCents * 0.4 || a.priceCents > a.medianOthersCents * 2.5)) f.push("price_outlier");
  return f;
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((x, y) => x - y); const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}
