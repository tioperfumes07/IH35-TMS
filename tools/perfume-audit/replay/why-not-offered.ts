/**
 * WHY NOT OFFERED — for every gold line the engine sent to Review WITHOUT the owner's item among its suggestions
 * (gold-replay class 3), asks the app's own suggest() for ALL candidates and reports where the owner's item stands:
 * ranked below the shown list (with its score) or never a candidate (with the line as the engine read it).
 * Usage: npx tsx tools/perfume-audit/replay/why-not-offered.ts <dataDir>   (after gold-replay.ts wrote gold-replay-result.json)
 */
import { productHouseIndex } from "../../../apps/backend/src/perfume/product-house.js";
import { readFileSync, writeFileSync } from "node:fs";
import { addItem, emptyIndex, suggest, type MatchIndex } from "../../../apps/backend/src/perfume/matching.js";
import { canonicalBrand, identify, nameBrandIndex, setDeskBrands, setNameBrands, setProductHouses } from "../../../apps/backend/src/perfume/normalize.js";

const dir = process.argv[2];
const J = (f: string) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8")) ?? [];
const items: any[] = J("items.json"), ba: any[] = J("brand_aliases.json"), rows: any[] = J("rows_current.json"), res: any[] = J("gold-replay-result.json");
const al = Object.fromEntries(ba.map((r) => [r.alias, r.brand]));
setNameBrands(nameBrandIndex(items, al));
setProductHouses(productHouseIndex(items, (b: string) => canonicalBrand(b, al)));
const n = new Map<string, number>(); for (const r of items) { const b = canonicalBrand(r.brand, al); if (b) n.set(b, (n.get(b) ?? 0) + 1); }
setDeskBrands([...n].filter(([, c]) => c >= 5).map(([b]) => b));
const ix: MatchIndex = emptyIndex({ ...al });
for (const i of items) addItem(ix, { id: i.id, brand: i.brand, name: i.name, sizeMl: i.size_ml == null ? null : Number(i.size_ml), conc: i.conc, gender: i.gender, flags: i.flags, identityKey: i.identity_key, looseKey: i.loose_key, displayName: i.display_name });
const byName = new Map<string, any>(); for (const i of items) byName.set(i.display_name, i);
const rowByDesc = new Map<string, any>(); for (const r of rows) rowByDesc.set(`${r.row_no}|${r.description}`, r);
const out: any[] = []; const count = new Map<string, number>();
for (const g of res.filter((r) => r.cls.startsWith("3"))) {
  const r = rowByDesc.get(`${g.row}|${g.desc}`); const it = byName.get(g.expected);
  if (!r || !it) continue;
  const id = identify({ description: r.description, brand: r.brand, size: r.size_text, gender: r.gender_override, brandAliases: ix.brandAliases });
  const all = suggest(ix, id, 100000);
  const pos = all.findIndex((s) => s.item_id === it.id);
  const why = pos >= 0 ? `R ranked ${pos + 1} (score ${all[pos]!.score}; top ${all[0]!.score} ${all[0]!.display_name})` : "N never a candidate";
  const cat = why[0]!; count.set(cat, (count.get(cat) ?? 0) + 1);
  out.push({ vendor: g.vendor, desc: g.desc, expected: g.expected, read: `${id.brand || "-"} | ${id.nameText} | ${id.sizeMl ?? "-"} | ${id.conc || "-"} | ${id.gender || "-"} | ${id.flags.join("+") || "-"}`, item: `${it.brand} | ${it.name} | ${it.size_ml ?? "-"} | ${it.conc || "-"} | ${it.gender || "-"} | ${(it.flags ?? []).join("+") || "-"}`, why });
}
writeFileSync(`${dir}/why-not-offered.json`, JSON.stringify(out, null, 1));
console.log([...count].sort().map(([k, v]) => `${k}: ${v}`).join("\n"), "\ntotal", out.length);
