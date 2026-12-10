/**
 * L.94 (Lead 12-10) — read-only planner for the Perfumes Plus tester repair.
 * An item that only tester lines sit on, at least one of them a Perfumes Plus line ("L-… 3.4 EDP SPR T - 28878"), but that is
 * filed as a regular bottle with the packing words in its name ("BLANC T 35975", "OBSESSION T BX") is the tester:
 *   - an item already holds today's reading of that tester → merge into it (flags TESTER first, then link);
 *   - otherwise → rename it to today's reading (name, TESTER, brand only when the reading names another house);
 *   - a brand-only tester ("L-JPG 3.3 EDT SPR T") → flag TESTER only (its name stays; signature bottle, owner M9).
 * Items with any regular line on them are left alone (they go to Review by the M5 kind rule).
 * Usage: npx tsx tools/perfume-audit/replay/pp-tester-plan.ts <dataDir> <out.json>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { canonicalBrand, identify, nameBrandIndex, setDeskBrands, setNameBrands, setProductHouses } from "../../../apps/backend/src/perfume/normalize.js";
import { productHouseIndex } from "../../../apps/backend/src/perfume/product-house.js";

const dir = process.argv[2]!; const outFile = process.argv[3]!;
const J = (f: string) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
const items: any[] = J("items.json"), ba: any[] = J("brand_aliases.json"), rows: any[] = J("rows_current.json");
const al = Object.fromEntries(ba.map((r) => [r.alias, r.brand]));
setNameBrands(nameBrandIndex(items, al)); setProductHouses(productHouseIndex(items, (b: string) => canonicalBrand(b, al)));
const n = new Map<string, number>(); for (const r of items) { const b = canonicalBrand(r.brand, al); if (b) n.set(b, (n.get(b) ?? 0) + 1); }
setDeskBrands([...n].filter(([, c]) => c >= 5).map(([b]) => b));
const byId = new Map(items.map((i) => [i.id, i])); const byKey = new Map(items.map((i) => [i.identity_key, i]));
const rowsBy = new Map<string, any[]>(); for (const r of rows) if (r.item_id) { const a = rowsBy.get(r.item_id) ?? []; a.push(r); rowsBy.set(r.item_id, a); }
const PP = /^\s*(L|W|M|U|K)(MS|MINI|OIL|S|T)?\s*-/;
const read = (r: any) => identify({ description: r.description, brand: r.brand, size: r.size_text, gender: r.gender_override, brandAliases: al });
const jobs: any[] = []; const skipped: Record<string, number> = {};
const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
for (const [iid, rs] of rowsBy) {
  const it = byId.get(iid); if (!it) continue;
  const pp = rs.filter((r) => PP.test(r.description)); if (!pp.length) continue;
  const ppIds = pp.map(read);
  if (!ppIds.some((x) => x.flags.includes("TESTER"))) continue;
  const others = rs.filter((r) => !PP.test(r.description));
  const allTester = ppIds.every((x) => x.flags.includes("TESTER")) && others.every((r) => read(r).flags.includes("TESTER") || /\bTESTER\b|\bTST\b|\(\s*[MWUL]\s*T\s*\)/i.test(r.description));
  if (!allTester) { skip("a regular line sits on it"); continue; }
  if (new Set(ppIds.map((x) => x.key)).size > 1) { skip("its tester lines read two products"); continue; }
  const nid = ppIds[0]!;
  if (nid.key === it.identity_key) continue; // already filed as its tester reading
  // An item already filed as a tester is only CLEANED: its name may lose packing marks (T, S T, TBX, SLEEVE, UNBOX, a vendor
  // number) and nothing else — never re-read into a worse name ("THE ONE" must not become "D G ONE").
  if (it.flags.includes("TESTER")) {
    const JUNK = /^(?:T|S|ST|TBX|TCBX|BX|B0X|BOX|CAP|SLEEVE|UNBOX|C|\d{4,8})$/;
    const oldW = String(it.name).toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
    const newW = nid.nameText.split(/\s+/).filter(Boolean);
    const left = [...oldW]; let ok = true;
    for (const w of newW) { const k = left.indexOf(w); if (k < 0) { ok = false; break; } left.splice(k, 1); }
    if (!ok || !left.length || !left.every((w) => JUNK.test(w))) { skip("tester already filed — not a pure clean-up"); continue; }
  }
  const flags = [...new Set([...it.flags.filter((f: string) => f !== "UNBOXED"), "TESTER"])].sort();
  if (!nid.brand || !nid.nameWords.length) { if (it.flags.includes("TESTER")) continue; jobs.push({ op: "patch", id: iid, body: { flags }, why: "brand-only tester", from: it.display_name }); continue; }
  const target = byKey.get(nid.key);
  if (target && target.id !== iid) {
    if (target.size_ml != null && it.size_ml != null && Number(target.size_ml) !== Number(it.size_ml)) { skip("size differs from the tester on file"); continue; }
    jobs.push({ op: "patch", id: iid, body: { flags }, why: "flag before merge", from: it.display_name });
    jobs.push({ op: "link", id: iid, to: target.id, why: "merge into the tester on file", from: it.display_name, into: target.display_name });
  } else {
    const body: any = { name: nid.nameText, flags };
    if (nid.brand !== it.brand) body.brand = nid.brand;
    jobs.push({ op: "patch", id: iid, body, why: "rename to the tester's reading", from: it.display_name, to: `${body.brand ?? it.brand} · ${nid.nameText}` });
  }
}
writeFileSync(outFile, JSON.stringify({ jobs, skipped }, null, 1));
console.log("jobs", jobs.length, JSON.stringify(jobs.reduce((a: any, j: any) => (a[j.why] = (a[j.why] ?? 0) + 1, a), {})), "skipped", JSON.stringify(skipped));
for (const j of jobs.filter((x) => x.to).slice(0, 200)) console.log("  ", j.from.slice(0, 48).padEnd(48), "->", j.to);
