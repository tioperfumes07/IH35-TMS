/**
 * Read-only simulation of POST /items/rekey on a dump of perfume.items: which items would be renamed or merged.
 * Usage: npx tsx tools/perfume-audit/replay/rekey-sim.ts <items-all.json> <brand_aliases.json> <out.json>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { identify, nameBrandIndex, setNameBrands } from "../../../apps/backend/src/perfume/normalize.js";

const [itemsFile, aliasFile, outFile] = process.argv.slice(2);
const all = JSON.parse(readFileSync(itemsFile!, "utf8")) as Array<{ id: string; brand: string; name: string; identity_key: string; display_name: string; merged_into_id: string | null }>;
const aliases = Object.fromEntries((JSON.parse(readFileSync(aliasFile!, "utf8")) as Array<{ alias: string; brand: string }>).map((a) => [a.alias, a.brand]));
const items = all.filter((i) => !i.merged_into_id);
setNameBrands(nameBrandIndex(items, aliases));
const byKey = new Map(items.map((i) => [i.identity_key, i]));
const out: Array<{ id: string; from: string; to: string; merge_into: string | null; into_name: string | null }> = [];
for (const it of items) {
  const parts = it.identity_key.split("|");
  if (parts.length < 6 || !it.name) continue;
  // L.96c: the item's type is read with its name, so COLOGNE stays a name word on an EDT ("ALLURE SPORT COLOGNE" EDT ≠ "ALLURE SPORT").
    const id = identify({ brand: it.brand || null, description: parts[3] && parts[3] !== "?" ? `${it.name} ${parts[3]}` : it.name, brandAliases: aliases });
  const brand = id.brand || parts[0]!;
  const name = id.nameWords.join(" ");
  if (!name && parts[1]) continue;
  if (brand === parts[0] && name === parts[1]) continue;
  const next = [brand, name, ...parts.slice(2)].join("|");
  const holder = byKey.get(next);
  out.push({ id: it.id, from: it.identity_key, to: next, merge_into: holder && holder.id !== it.id ? holder.id : null, into_name: holder && holder.id !== it.id ? holder.display_name : null });
}
writeFileSync(outFile!, JSON.stringify(out, null, 1));
console.log(`items ${items.length} · would change ${out.length} · merges ${out.filter((o) => o.merge_into).length}`);
