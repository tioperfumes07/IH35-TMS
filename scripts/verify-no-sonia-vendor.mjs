#!/usr/bin/env node
/**
 * verify-no-sonia-vendor — ROUND 179.4 (owner 12-16-2026 11:53 ET: "I TOLD YOUI THAT SONIA IN THE LISTS IS OMNI, ASKED YOU TO
 * REPLACE MANY TIMES"). The wholesale competition list once filed under the vendor "Sonia" is Omni's. Fails when:
 *   1. a Laredo store list in code names "Sonia" (market-price.ts LAREDO_STORES, market-price.loader.ts LAREDO_NAMES,
 *      desk.testers LAREDO_FOR_ENGINE, testers-pricing LAREDO_FOR_LOWEST, all-reports LAREDO_COLS / LAREDO_SON, the testers export);
 *   2. the fold migration (202617920000) is gone, or no longer renames the list holder to Omni / OMNI and archives the twin;
 *   3. LIVE (--live VENDORS.json — an array of perfume vendors {id, name, short_name, archived_at}): a live vendor whose name or
 *      short_name is Sonia. Customers / people named Sonia are NOT vendors and are never read here.
 * Run: node scripts/verify-no-sonia-vendor.mjs [--live vendors.json]   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-no-sonia-vendor";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch { return ""; } };
const p = [];
const SONIA = /\bsonia\b/i;
export const isSoniaVendor = (v) => !v?.archived_at && (SONIA.test(String(v?.name ?? "")) || SONIA.test(String(v?.short_name ?? "")));

// self-test
const CASES = [[{ name: "Sonia", short_name: "SONIA" }, true], [{ name: "Omni (wholesale competition)", short_name: "OMNI" }, false],
  [{ name: "x", short_name: "sonia" }, true], [{ name: "Sonia", archived_at: "2026-12-16" }, false], [{ name: "Sonoma Imports" }, false]];
for (const [v, want] of CASES) if (isSoniaVendor(v) !== want) p.push(`[0] self-test: ${JSON.stringify(v)} should be ${want}`);

const constList = (src, name) => new RegExp(`const ${name}[^=]*=\\s*\\[([^\\]]*)\\]`).exec(src)?.[1] ?? null;
const files = {
  "apps/backend/src/perfume/market-price.ts": ["LAREDO_STORES"],
  "apps/backend/src/perfume/market-price.loader.ts": ["LAREDO_NAMES"],
  "apps/backend/src/perfume/desk.testers.service.ts": ["LAREDO_FOR_ENGINE"],
  "apps/backend/src/perfume/testers-pricing.service.ts": ["LAREDO_FOR_LOWEST"],
  "apps/backend/src/perfume/all-reports.service.ts": ["LAREDO_COLS"],
};
for (const [f, names] of Object.entries(files)) {
  const src = read(f);
  if (!src) { p.push(`[1] ${f} missing`); continue; }
  for (const n of names) {
    const body = constList(src, n);
    if (body == null) p.push(`[1] ${f}: ${n} not found`);
    else if (SONIA.test(body)) p.push(`[1] ${f}: ${n} names "Sonia" — the list once filed as Sonia is Omni's (ROUND 179.4)`);
    else if (!/"Omni"/.test(body)) p.push(`[1] ${f}: ${n} has no "Omni" — the Laredo Omni column would be lost`);
  }
}
const ar = read("apps/backend/src/perfume/all-reports.service.ts");
if (/LAREDO_SON\b|laredo_son\b|"Laredo Sonia"/.test(ar)) p.push("[1] all-reports.service.ts still carries a Sonia store (LAREDO_SON / laredo_son / \"Laredo Sonia\")");
const rr = read("apps/backend/src/perfume/reports.routes.ts");
if (/comp\["Sonia"\]|header: "Sonia"/.test(rr)) p.push("[1] reports.routes.ts testers export still has a Sonia column");

const mig = read("db/migrations/202617920000_perfume_sonia_is_omni.sql");
if (!mig) p.push("[2] db/migrations/202617920000_perfume_sonia_is_omni.sql missing");
else {
  if (!/kept constant uuid := 'ad4d9abd-81e5-4bd3-9cfc-21a70d605b9c'/.test(mig) || !/twin constant uuid := '88c94a78-8475-4cfc-8a17-d46c5b6c9635'/.test(mig))
    p.push("[2] the fold migration no longer names the kept vendor and the twin");
  if (!/SET name = omni_name, short_name = 'OMNI'/.test(mig)) p.push("[2] the fold migration no longer gives the list holder the Omni name");
  if (!/SET archived_at = coalesce\(archived_at, now\(\)\)/.test(mig)) p.push("[2] the fold migration no longer archives the twin");
  if (/\b(DELETE\s+FROM|TRUNCATE)\b/i.test(mig.replace(/^--.*$/gm, ""))) p.push("[2] the fold migration deletes rows — archive only");
}

const li = process.argv.indexOf("--live");
let live = "";
if (li > 0) {
  const raw = JSON.parse(fs.readFileSync(process.argv[li + 1], "utf8"));
  const vs = Array.isArray(raw) ? raw : raw.vendors ?? [];
  if (!vs.length) p.push("[3] the live vendor list is empty — nothing was measured");
  const bad = vs.filter(isSoniaVendor);
  for (const v of bad) p.push(`[3] live vendor ${v.id} is named "${v.name}" / "${v.short_name ?? ""}" — Sonia is Omni`);
  live = ` · live: ${vs.filter((v) => !v.archived_at).length} live vendors, ${bad.length} named Sonia`;
}

if (p.length) { console.error(`[${LABEL}] FAIL`); for (const x of p) console.error("  " + x); process.exit(1); }
console.log(`[${LABEL}] OK — no Laredo store or vendor named Sonia; the list once filed as Sonia is Omni's (${CASES.length} self-test cases)${live}`);
