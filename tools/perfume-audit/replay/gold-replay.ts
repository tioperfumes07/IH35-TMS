/**
 * GOLD REPLAY — runs the app's REAL matcher (apps/backend/src/perfume/matching.ts + normalize.ts) over every
 * hand-verified line in docs/perfume/data/2026-12-10-gold-set-line-to-item.csv and reports what the engine would do
 * on a fresh import. Owner 12-09 20:28 CT: "I need to trust the engines."
 * The index is built exactly like desk.service.ts loadIndex, MINUS everything the engine learned from the gold lines
 * themselves (vendor wording aliases, SKU aliases, and UPCs first seen on that list) — so a pass proves the engine READS
 * the line correctly, not that it remembers a hand click.
 * Usage: npx tsx tools/perfume-audit/replay/gold-replay.ts <dataDir> [--keep-memory]
 * dataDir = items.json upcs.json aliases.json brand_aliases.json rows_current.json (read-only prod dump, never committed).
 */
import { productHouseIndex } from "../../../apps/backend/src/perfume/product-house.js";
import { readFileSync, writeFileSync } from "node:fs";
import { addItem, emptyIndex, matchLine, textKeyOf, type MatchIndex } from "../../../apps/backend/src/perfume/matching.js";
import { canonicalBrand, nameBrandIndex, normalizeUpc, setDeskBrands, setNameBrands, setProductHouses } from "../../../apps/backend/src/perfume/normalize.js";

const dir = process.argv[2]; const keepMemory = process.argv.includes("--keep-memory");
const J = (f: string) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8")) ?? [];
const items: any[] = J("items.json"), upcs: any[] = J("upcs.json"), aliases: any[] = J("aliases.json"), ba: any[] = J("brand_aliases.json"), rows: any[] = J("rows_current.json");
const csv = readFileSync(new URL("../../../docs/perfume/data/2026-12-10-gold-set-line-to-item.csv", import.meta.url), "utf8");
function parseCsv(s: string): Record<string, string>[] {
  const out: string[][] = []; let row: string[] = [], f = "", q = false;
  for (let i = 0; i < s.length; i++) { const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true; else if (ch === ",") { row.push(f); f = ""; } else if (ch === "\n" || ch === "\r") { if (ch === "\r" && s[i + 1] === "\n") i++; row.push(f); out.push(row); row = []; f = ""; } else f += ch; }
  if (f || row.length) { row.push(f); out.push(row); }
  const h = out.shift()!; return out.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}
const gold = parseCsv(csv);
const al = Object.fromEntries(ba.map((r) => [r.alias, r.brand]));
setNameBrands(nameBrandIndex(items, al));
setProductHouses(productHouseIndex(items, (b: string) => canonicalBrand(b, al)));
const n = new Map<string, number>(); for (const r of items) { const b = canonicalBrand(r.brand, al); if (b) n.set(b, (n.get(b) ?? 0) + 1); }
setDeskBrands([...n].filter(([, c]) => c >= 5).map(([b]) => b));

const rowBy = new Map<string, any>(); for (const r of rows) rowBy.set(`${r.list_id}|${r.row_no}`, r);
const goldRows = gold.map((g) => ({ g, r: rowBy.get(`${g.list_id}|${g.row}`) }));
const forgetText = new Set<string>(), forgetSku = new Set<string>(), goldLists = new Set<string>();
for (const { r } of goldRows) if (r) { forgetText.add(`${r.vendor_id}|${textKeyOf({ brand: r.brand, description: r.description, size_text: r.size_text })}`); if (r.sku) forgetSku.add(`${r.vendor_id}|${r.sku}`); goldLists.add(r.list_id); }

const ix: MatchIndex = emptyIndex({ ...al });
// Collect recent prices per item from current rows (price guard needs ≥3 prices)
const itemPrices = new Map<string, number[]>();
for (const r of rows) { if (r.item_id && r.price_cents != null && r.price_cents > 0) { const p = itemPrices.get(r.item_id) ?? []; p.push(Number(r.price_cents)); itemPrices.set(r.item_id, p); } }
for (const i of items) addItem(ix, { id: i.id, brand: i.brand, name: i.name, sizeMl: i.size_ml == null ? null : Number(i.size_ml), conc: i.conc, gender: i.gender, flags: i.flags, identityKey: i.identity_key, looseKey: i.loose_key, displayName: i.display_name, recentPriceCents: itemPrices.get(i.id) ?? [] });
let forgotUpc = 0, forgotAlias = 0;
for (const u of upcs) { if (!keepMemory && goldLists.has(u.first_seen_list_id)) { forgotUpc++; continue; } ix.byUpc.set(u.upc, u.item_id); }
for (const a of aliases) {
  if (a.sku) { const k = `${a.vendor_id}|${a.sku}`; if (!keepMemory && forgetSku.has(k)) forgotAlias++; else ix.vendorSku.set(k, a.item_id); }
  if (a.text_key) { const k = `${a.vendor_id}|${a.text_key}`; if (!keepMemory && forgetText.has(k)) { forgotAlias++; continue; } ix.vendorText.set(k, a.item_id); if (a.method !== "confirmed") ix.vendorTextAuto.add(k); }
}
const byName = new Map<string, Set<string>>(); for (const i of items) { const s = byName.get(i.display_name) ?? new Set(); s.add(i.id); byName.set(i.display_name, s); }
const name = (id: string | null) => (id ? ix.items.get(id)?.displayName ?? id : "");

type Res = { vendor: string; row: string; desc: string; expected: string; got: string; method: string | null; status: string; cls: string; sugg: string };
const res: Res[] = [];
for (const { g, r } of goldRows) {
  if (!r) { res.push({ vendor: g.vendor, row: g.row, desc: g.description, expected: g.expected_item, got: "", method: null, status: "", cls: "ROW NOT FOUND", sugg: "" }); continue; }
  const m = matchLine(ix, r.vendor_id, { upc: r.upc, sku: r.sku, description: r.description, brand: r.brand, size_text: r.size_text, gender: r.gender_override, price_cents: r.price_cents ?? null }, { allowNewItem: false });
  const exp = byName.get(g.expected_item) ?? new Set<string>();
  const got = m.itemId;
  let cls: string;
  if (m.status === "matched" && got && (exp.has(got) || name(got) === g.expected_item)) cls = "1 RIGHT";
  else if (m.status === "matched") cls = "4 WRONG LINK";
  else if (m.suggestions.some((s) => exp.has(s.item_id) || s.display_name === g.expected_item)) cls = "2 REVIEW — right item offered";
  else cls = "3 REVIEW — right item NOT offered";
  res.push({ vendor: g.vendor, row: g.row, desc: g.description, expected: g.expected_item, got: name(got), method: m.method, status: m.status, cls, sugg: m.suggestions.slice(0, 3).map((s) => s.display_name).join(" ; ") });
}
const tab = new Map<string, Map<string, number>>();
for (const x of res) { const v = tab.get(x.vendor) ?? new Map(); v.set(x.cls, (v.get(x.cls) ?? 0) + 1); tab.set(x.vendor, v); }
const C = ["1 RIGHT", "2 REVIEW — right item offered", "3 REVIEW — right item NOT offered", "4 WRONG LINK", "ROW NOT FOUND"];
console.log(`memory forgotten: ${forgotUpc} UPCs, ${forgotAlias} aliases${keepMemory ? " (keep-memory run)" : ""}`);
console.log(["vendor", ...C].join(" | "));
for (const [v, m] of tab) console.log([v.slice(0, 40), ...C.map((c) => m.get(c) ?? 0)].join(" | "));
const tot = C.map((c) => res.filter((x) => x.cls === c).length); console.log(["TOTAL", ...tot].join(" | "));
writeFileSync(`${dir}/gold-replay-result.json`, JSON.stringify(res, null, 0));
