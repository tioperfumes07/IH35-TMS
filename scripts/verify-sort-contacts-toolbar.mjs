#!/usr/bin/env node
/**
 * verify-sort-contacts-toolbar.mjs — ROUND 167.1 D3.
 *
 * Owner 12-14-2026 16:38 CT: "in sort contacts i am missing the gear so i can adjust quantities shown per page."
 * The Sort contacts tab (/perfume?tab=contacts&sub=sort) must render its list through the SAME table component as All contacts
 * (ParityTable), which carries the table-settings gear (rows per page), the pager, Print, Export CSV and Export Excel.
 *
 * Fails (exit 1) when PerfumeSortContacts.tsx:
 *   - does not render <ParityTable,
 *   - turns the toolbar or the pager off (suppressToolbar / hidePager / panel / embedded),
 *   - does not offer rows per page 25 / 50 / 100 / 250 / 500,
 *   - has no storageKey (rows per page remembered per tab), or no export.
 * Static: reads the source only. Run: node scripts/verify-sort-contacts-toolbar.mjs
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FILE = "apps/frontend/src/pages/perfume/PerfumeSortContacts.tsx";
const src = readFileSync(join(root, FILE), "utf8");
const fails = [];

const open = src.indexOf("<ParityTable");
if (open < 0) fails.push("the Sort tab does not render <ParityTable> — no table-settings gear, no pager");
const tag = open < 0 ? "" : src.slice(open, src.indexOf("columns={[", open) > 0 ? src.indexOf("columns={[", open) : open + 4000);
for (const [prop, why] of [["suppressToolbar", "hides the toolbar (gear, print, export)"], ["hidePager", "hides the pager"], ["panel", "a panel table has no toolbar and no pager"], ["embedded", "an embedded table has no toolbar"]]) {
  if (new RegExp(`\\b${prop}(\\s|=|\\n|>)`).test(tag) && !new RegExp(`\\b${prop}=\\{false\\}`).test(tag)) fails.push(`<ParityTable ${prop}> ${why}`);
}
if (!/\bstorageKey=/.test(tag)) fails.push("no storageKey — rows per page would not be remembered for this tab");
if (!/\bexportFilename=/.test(tag)) fails.push("no exportFilename — Export CSV / Excel missing");
const sizes = /SORT_PAGE_SIZES\s*=\s*\[([^\]]*)\]/.exec(src);
const got = sizes ? sizes[1].split(",").map((x) => Number(x.trim())).filter(Number.isFinite) : [];
if (!/pageSizeOptions=\{SORT_PAGE_SIZES\}/.test(tag)) fails.push("pageSizeOptions is not SORT_PAGE_SIZES");
if (JSON.stringify(got) !== JSON.stringify([25, 50, 100, 250, 500])) fails.push(`rows per page must be 25 / 50 / 100 / 250 / 500 (found ${got.join(" / ") || "none"})`);

if (fails.length) {
  console.error(`verify-sort-contacts-toolbar: FAIL — ${FILE}`);
  for (const f of fails) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`verify-sort-contacts-toolbar: OK — ${FILE} renders ParityTable with the gear (rows per page 25/50/100/250/500), pager, print and export`);
