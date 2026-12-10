/**
 * Owner 12-10 08:41 CT: "i want all items in my list from november and december fully tested individually".
 * Read-only. Every line of every non-voided TIO offer / inventory list imported since 2026-11-01 is tested against the item it
 * is linked to, one check at a time, and the verdict is written per line (CSV) with the reason of every failed check.
 *   C1 linked · C2 item live (not merged away) · C3 tester/refill = item (owner M5) · C4 set/mini/body = item · C5 same bottle size (owner 11-14: within 25% = same bottle, the matcher's own sizesFar rule)
 *   C6 same type (EDP/EDT/…) · C7 same gender · C8 same house · C9 same product words · C10 its UPC is held by its item
 *   C11 every vendor line with that UPC is on the same item
 * Usage: npx tsx tools/perfume-audit/my-lists-line-test.ts <dataDir> <out.csv>   (dataDir holds my-lines.json, items.json,
 *        upcs.json, brand_aliases.json, rows_current.json — written by the dump step in the same folder)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { canonicalBrand, identify, nameBrandIndex, normalizeUpc, setDeskBrands, setNameBrands, setProductHouses, sizesFar } from "../../apps/backend/src/perfume/normalize.js";
import { productHouseIndex } from "../../apps/backend/src/perfume/product-house.js";
import { distinctProductOf, productKind } from "../../apps/backend/src/perfume/matching.js";
import { nameTokens, sameHouse, wordScore } from "../../apps/backend/src/perfume/suggest-words.js";
import { SISTER_HOUSES } from "../../apps/backend/src/perfume/product-knowledge.js";

const dir = process.argv[2]!; const outFile = process.argv[3]!;
const J = (f: string) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
const items: any[] = J("items-all.json"), ba: any[] = J("brand_aliases.json"), lines: any[] = J(process.argv[4] ?? "my-lines.json"), upcs: any[] = J("upcs.json"), cur: any[] = J("rows_current.json");
const al = Object.fromEntries(ba.map((r) => [r.alias, r.brand]));
const live = items.filter((i) => !i.merged_into_id);
setNameBrands(nameBrandIndex(live, al)); setProductHouses(productHouseIndex(live, (b: string) => canonicalBrand(b, al)));
const n = new Map<string, number>(); for (const r of live) { const b = canonicalBrand(r.brand, al); if (b) n.set(b, (n.get(b) ?? 0) + 1); }
setDeskBrands([...n].filter(([, c]) => c >= 5).map(([b]) => b));
const byId = new Map(items.map((i) => [i.id, i]));
const upcHolder = new Map(upcs.map((u) => [normalizeUpc(u.upc), u.item_id]));
const vendorByUpc = new Map<string, Set<string>>();
for (const r of cur) { const u = normalizeUpc(r.upc); if (!u || !r.item_id || r.vendor_kind === "offer" || r.vendor_kind === "inventory") continue; const s = vendorByUpc.get(u) ?? new Set(); s.add(r.item_id); vendorByUpc.set(u, s); }
// L.119 (owner 12-10 14:42/14:47 CT: references PCA > MTZ > Nandansons > M&R; Perfumes Plus for Armaf). When a reference
// vendor files the same barcode on the same item, a type / gender / size / house / word difference is the list's own wording
// (HK "PRIVATE KEY … EDP" where PCA and MTZ print EXTRAIT) — the link is reference-confirmed, reported PASS-REF, never hidden.
const REF = /Perfume Center|MTZ|Miami Trading|Nandansons|M&R|Perfumes Plus/i;
const refByUpc = new Map<string, Set<string>>();
try {
  const vl: any[] = J("vendor-lines.json");
  for (const v of vl) {
    if (!v.item_id || !REF.test(String(v.list_name ?? ""))) continue;
    const codes = [v.upc, ...(String(v.description ?? "").match(/\b\d{8,14}\b/g) ?? [])];
    for (const c of codes) { const u = normalizeUpc(c); if (!u) continue; const s = refByUpc.get(u) ?? new Set(); s.add(v.item_id); refByUpc.set(u, s); }
  }
} catch { /* no vendor-lines.json: nothing is reference-confirmed */ }
let passRef = 0;
const BOTTLES = [[100, 105, 106, 110, 118, 120], [80, 85], [236, 240], [125, 130], [200, 207], [30, 33], [50, 55], [75, 77]];
const sameBottle = (a: number, b: number) => Math.abs(a - b) <= 0.6 || BOTTLES.some((g) => g.some((x) => Math.abs(x - a) <= 0.6) && g.some((x) => Math.abs(x - b) <= 0.6));
const mist = (flags: string[], conc: string) => (conc === "MIST" && !flags.includes("BODY") ? [...flags, "BODY"] : flags);
const esc = (s: unknown) => `"${String(s ?? "").replace(/"/g, '""')}"`;
const out: string[] = ["list,list_date,current,row,description,upc,price,linked_item,how_linked,verdict,failed_checks"];
const tally: Record<string, number> = {}; let pass = 0, fail = 0;
for (const r of lines) {
  const fails: string[] = [];
  let it = r.item_id ? byId.get(r.item_id) : null;
  if (!it) fails.push("C1 not linked to any item");
  else if (it.merged_into_id) { fails.push("C2 linked to an item that was merged away"); it = byId.get(it.merged_into_id) ?? it; }
  if (it) {
    const id = identify({ description: r.description, brand: r.brand, size: r.size_text, gender: r.gender_override, section: r.section ?? null, brandAliases: al });
    const f = it.flags ?? [];
    if (distinctProductOf(id.flags) !== distinctProductOf(f)) fails.push(`C3 line ${distinctProductOf(id.flags) || "regular"} vs item ${distinctProductOf(f) || "regular"}`);
    // Two sets: BODY / MINI / VARIOUS only say what is inside the box, and lists word the contents differently ("SET" vs "SET+BODY") —
    // the set identity is checked by its UPC and contents elsewhere, so only SET itself (and TESTER) must agree here.
    else if ((id.flags.includes("SET") && f.includes("SET")) ? (id.flags.includes("TESTER") !== f.includes("TESTER")) : productKind(mist(id.flags, id.conc)) !== productKind(mist(f, it.conc))) fails.push(`C4 line ${productKind(mist(id.flags, id.conc)) || "bottle"} vs item ${productKind(mist(f, it.conc)) || "bottle"}`);
    const isz = it.size_ml == null ? null : Number(it.size_ml);
    if (id.sizeMl != null && isz != null && sizesFar(id.sizeMl, isz) && !f.includes("SET")) fails.push(`C5 size ${id.sizeMl} vs ${isz} ml`);
    if (id.conc && it.conc && id.conc !== it.conc && !(id.conc === "PARFUM" && it.conc === "EXTRAIT") && !(id.conc === "EXTRAIT" && it.conc === "PARFUM")) fails.push(`C6 type ${id.conc} vs ${it.conc}`);
    if (id.gender && it.gender && id.gender !== "U" && it.gender !== "U" && id.gender !== it.gender) fails.push(`C7 gender ${id.gender} vs ${it.gender}`);
    const ib = canonicalBrand(it.brand ?? "", al);
    if (id.brand && ib && id.brand !== ib && !sameHouse(id.brand, ib) && !(SISTER_HOUSES[id.brand] ?? []).includes(ib)) fails.push(`C8 house ${id.brand} vs ${ib}`);
    const lt = nameTokens(id.nameText), itk = nameTokens(String(it.name ?? ""));
    // A barcode link is the barcode's word (owner M7): words are judged only on links made by name, code or by hand.
    if (lt.length && itk.length && r.how !== "confirmed" && r.how !== "upc" && wordScore(lt, itk) < 0.5 && wordScore(itk, lt) < 0.5) fails.push(`C9 words "${id.nameText}" vs "${it.name}"`);
    const u = normalizeUpc(r.upc);
    if (u) {
      const h = upcHolder.get(u);
      const hl = h ? byId.get(h) : null; const hlive = hl?.merged_into_id ?? h;
      // A tester / unboxed bottle sold on the regular bottle's barcode (offer list "NO BOX", HK "(WT)") is filed on its own
      // item (owner M5) while the barcode stays on the regular item — that pair is right, not a barcode conflict.
      const fl = (x: any) => (x?.flags ?? []) as string[];
      // Either way round: the regular line's barcode also printed on that bottle's tester / damaged-box lines.
      const open = (f: string[]) => f.filter((k) => !["TESTER", "UNBOXED", "DAMAGED"].includes(k)).sort().join("+");
      const opened = (f: string[]) => f.some((k) => ["TESTER", "UNBOXED", "DAMAGED"].includes(k));
      const regularOf = (xid: string) => { const x = byId.get(xid); return Boolean(x) && opened(fl(it)) !== opened(fl(x))
        && open(fl(it)) === open(fl(x)) && x.brand === it.brand && Number(x.size_ml ?? 0) === Number(it.size_ml ?? 0); };
      if (hlive && hlive !== it.id && !regularOf(hlive)) fails.push(`C10 UPC ${u} is held by ${byId.get(hlive)?.display_name ?? hlive}`);
      const vs = vendorByUpc.get(u);
      if (vs) { const other = [...vs].map((x) => byId.get(x)?.merged_into_id ?? x).filter((x) => x !== it.id && !regularOf(x)); if (other.length) fails.push(`C11 vendor lines with this UPC sit on ${[...new Set(other)].map((x) => byId.get(x)?.display_name ?? x).join(" / ")}`); }
    }
  }
  let verdictNote = "";
  if (it && fails.length) {
    const u = normalizeUpc(r.upc); const refs = u ? refByUpc.get(u) : undefined;
    const live = (x: string) => byId.get(x)?.merged_into_id ?? x;
    if (refs && [...refs].some((x) => live(x) === it.id)) {
      const wording = fails.filter((x) => /^C[56789] /.test(x));
      if (wording.length) { fails.splice(0, fails.length, ...fails.filter((x) => !/^C[56789] /.test(x))); verdictNote = `reference confirms the item; list wording differs: ${wording.join(" | ")}`; if (!fails.length) passRef++; }
    }
  }
  const key = r.is_current ? "current" : "older";
  if (fails.length) { fail++; for (const x of fails) tally[`${key} ${x.slice(0, 3).trim()}`] = (tally[`${key} ${x.slice(0, 3).trim()}`] ?? 0) + 1; } else pass++;
  tally[`${key} lines`] = (tally[`${key} lines`] ?? 0) + 1;
  out.push([esc(r.list_name), esc(r.list_date), r.is_current ? "yes" : "no", r.row_no, esc(r.description), esc(r.upc), r.price_cents == null ? "" : (r.price_cents / 100).toFixed(2), esc(it?.display_name ?? ""), esc(r.how ?? ""), fails.length ? "FLAG" : verdictNote ? "PASS-REF" : "PASS", esc(fails.length ? fails.join(" | ") : verdictNote)].join(","));
}
writeFileSync(outFile, out.join("\n"));
console.log(`lines ${lines.length} · PASS ${pass} (of which reference-confirmed ${passRef}) · FLAG ${fail} ·`, JSON.stringify(tally));
