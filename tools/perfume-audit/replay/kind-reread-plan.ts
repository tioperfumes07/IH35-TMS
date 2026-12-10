/**
 * Read-only planner: items whose stored BODY / VARIOUS flags differ from what their own name reads today (L.98).
 * Re-saving the item's flags (PATCH /item-file/:id {flags}) applies the reading. Usage:
 *   npx tsx tools/perfume-audit/replay/kind-reread-plan.ts <items-all.json> <brand_aliases.json> <out.json>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { identify, nameBrandIndex, setNameBrands } from "../../../apps/backend/src/perfume/normalize.js";

const [itemsFile, aliasFile, outFile] = process.argv.slice(2);
const items = (JSON.parse(readFileSync(itemsFile!, "utf8")) as Array<{ id: string; brand: string; name: string; conc: string | null; gender: string | null; flags: string[] | null; identity_key: string; display_name: string; merged_into_id: string | null }>).filter((i) => !i.merged_into_id);
const aliases = Object.fromEntries((JSON.parse(readFileSync(aliasFile!, "utf8")) as Array<{ alias: string; brand: string }>).map((a) => [a.alias, a.brand]));
setNameBrands(nameBrandIndex(items, aliases));
const EDIT = new Set(["TESTER", "SET", "MINI", "REFILL", "DAMAGED", "UNBOXED"]);
const out: Array<{ id: string; display_name: string; editable: string[]; was: string[]; now: string[] }> = [];
for (const it of items) {
  const g = it.gender === "M" ? "Men" : it.gender === "W" ? "Women" : it.gender === "U" ? "Unisex" : null;
  const id0 = identify({ description: [it.name, it.conc].filter(Boolean).join(" "), brand: it.brand || null, gender: g });
  const was = (it.flags ?? []).filter((f) => !EDIT.has(f)).sort();
  // L.98b: a re-save only adds BODY / VARIOUS (the stored ones stay).
  const now = [...new Set([...was, ...id0.flags.filter((f) => !EDIT.has(f))])].sort();
  if (JSON.stringify(was) !== JSON.stringify(now)) out.push({ id: it.id, display_name: it.display_name, editable: (it.flags ?? []).filter((f) => EDIT.has(f)), reader_editable: id0.flags.filter((f) => EDIT.has(f)), was, now } as never);
}
writeFileSync(outFile!, JSON.stringify(out, null, 1));
const k = new Map<string, number>(); for (const o of out) k.set(`${o.was.join("+") || "-"} → ${o.now.join("+") || "-"}`, (k.get(`${o.was.join("+") || "-"} → ${o.now.join("+") || "-"}`) ?? 0) + 1);
console.log(`items ${items.length} · would change ${out.length}`, Object.fromEntries(k));
