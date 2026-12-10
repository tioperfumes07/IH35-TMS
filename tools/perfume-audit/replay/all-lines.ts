/**
 * ALL-LINES REPLAY — runs the app's matcher over EVERY line of every current list (read-only prod dump), with the
 * engine's full memory, and writes what it would do with each line. Run it on two branches and compare the files:
 * a matcher change is safe only when no line that links today links to another item, and no line that links today stops.
 * Usage: npx tsx tools/perfume-audit/replay/all-lines.ts <dataDir> <out.json>
 */
import { productHouseIndex } from "../../../apps/backend/src/perfume/product-house.js";
import { readFileSync, writeFileSync } from "node:fs";
import { addItem, emptyIndex, matchLine, type MatchIndex } from "../../../apps/backend/src/perfume/matching.js";
import { canonicalBrand, nameBrandIndex, setDeskBrands, setNameBrands, setProductHouses } from "../../../apps/backend/src/perfume/normalize.js";

const [dir, outFile] = [process.argv[2], process.argv[3]];
const J = (f: string) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8")) ?? [];
const items: any[] = J("items.json"), upcs: any[] = J("upcs.json"), aliases: any[] = J("aliases.json"), ba: any[] = J("brand_aliases.json"), rows: any[] = J("rows_current.json");
const al = Object.fromEntries(ba.map((r) => [r.alias, r.brand]));
setNameBrands(nameBrandIndex(items, al));
setProductHouses(productHouseIndex(items, (b: string) => canonicalBrand(b, al)));
const n = new Map<string, number>(); for (const r of items) { const b = canonicalBrand(r.brand, al); if (b) n.set(b, (n.get(b) ?? 0) + 1); }
setDeskBrands([...n].filter(([, c]) => c >= 5).map(([b]) => b));
const prices = new Map<string, number[]>(); for (const r of rows) if (r.item_id && r.price_cents > 0) { const p = prices.get(r.item_id) ?? []; p.push(Number(r.price_cents)); prices.set(r.item_id, p); }
const ix: MatchIndex = emptyIndex({ ...al });
for (const i of items) addItem(ix, { id: i.id, brand: i.brand, name: i.name, sizeMl: i.size_ml == null ? null : Number(i.size_ml), conc: i.conc, gender: i.gender, flags: i.flags, identityKey: i.identity_key, looseKey: i.loose_key, displayName: i.display_name, recentPriceCents: prices.get(i.id) ?? [] });
for (const u of upcs) ix.byUpc.set(u.upc, u.item_id);
for (const a of aliases) {
  if (a.sku) ix.vendorSku.set(`${a.vendor_id}|${a.sku}`, a.item_id);
  if (a.text_key) { const k = `${a.vendor_id}|${a.text_key}`; ix.vendorText.set(k, a.item_id); if (a.method !== "confirmed") ix.vendorTextAuto.add(k); }
}
const out: any[] = []; const t0 = Date.now(); const cnt = new Map<string, number>();
for (const r of rows) {
  const m = matchLine(ix, r.vendor_id, { upc: r.upc, sku: r.sku, description: r.description, brand: r.brand, size_text: r.size_text, gender: r.gender_override, price_cents: r.price_cents ?? null }, { allowNewItem: true });
  const k = `${m.status}/${m.method ?? "-"}`; cnt.set(k, (cnt.get(k) ?? 0) + 1);
  out.push({ id: r.id, d: r.description, s: m.status, m: m.method, i: m.itemId, top: m.suggestions[0]?.item_id ?? null, top_score: m.suggestions[0]?.score ?? null, n: m.suggestions.length, live: r.item_id });
}
writeFileSync(outFile, JSON.stringify(out));
console.log([...cnt].sort().map(([k, v]) => `${k}: ${v}`).join("\n"), `\nlines ${rows.length} in ${Date.now() - t0} ms`);
