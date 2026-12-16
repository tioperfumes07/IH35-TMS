#!/usr/bin/env node
/**
 * verify-google-place-needs-listing-id — ROUND 179.6 (google_place joins AUTO_SOURCES). Fails CI if a google_place candidate could apply
 * without a google_place_id or maps_uri for that company: listingBlocker must require evidence_url, and for any kind other than the
 * listing id / link itself, a place id or maps link on file or one applied for the company in the same run; applyBlocker must route
 * google_place through listingBlocker (not around it), keep the blank-field test first, and never let google_place satisfy own evidence;
 * the drain must hold back a company's other Google values when its listing was refused.
 * Self-test: each protection is removed in a planted copy; every plant must be caught.
 * Run: node scripts/verify-google-place-needs-listing-id.mjs   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-google-place-needs-listing-id";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch { return ""; } };
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const fnBody = (src, sig) => { const i = src.indexOf(sig); if (i < 0) return ""; const j = src.indexOf("\n}", i); return src.slice(i, j + 2); };

export function check(drain) {
  const p = [], d = strip(drain);
  if (!/export const LISTING_KINDS = new Set\(\["google_place_id", "maps_uri"\]\)/.test(d)) p.push("LISTING_KINDS is not exactly google_place_id / maps_uri");
  const lb = fnBody(d, "export function listingBlocker(");
  if (!lb) p.push("listingBlocker is gone");
  else {
    if (!/if \(blank\(c\.source_url\)\) return "no evidence_url"/.test(lb)) p.push("a google_place value can apply without evidence_url");
    if (!/if \(!blank\(co\.fields\.google_place_id\) \|\| !blank\(co\.fields\.maps_uri\) \|\| listed\) return null;/.test(lb)) p.push("listingBlocker no longer requires the company's place id / maps link");
    if (!/return "source google_place: the company has no Google place id or maps link/.test(lb)) p.push("listingBlocker no longer refuses a company without a listing");
    const lines = lb.split("\n").filter((x) => /return null/.test(x));
    if (lines.length !== 2) p.push("listingBlocker has an extra way to say yes");
  }
  const ab = fnBody(d, "export function applyBlocker(");
  if (!/if \(c\.source_type === "google_place" && !PERSON_KINDS\.has\(c\.kind\)\) return listingBlocker\(c, co, listed\);/.test(ab)) p.push("applyBlocker no longer sends google_place through listingBlocker");
  const iBlank = ab.indexOf("never overwritten"), iList = ab.indexOf("listingBlocker(");
  if (iBlank < 0 || iList < 0 || iList < iBlank) p.push("the blank-field test no longer comes before the listing test");
  if (/OWN_SOURCES = new Set\([^)]*google_place/.test(d)) p.push("google_place counts as own evidence");
  if (!/listingRefused\.has\(cand\.company_id\)/.test(d) || !/listingRefused\.add\(cand\.company_id\)/.test(d)) p.push("a refused listing no longer holds back the company's other Google values");
  if (!/for \(const c of kept\) if \(LISTING_KINDS\.has\(c\.kind\)\) judgeOne\(c\);/.test(d)) p.push("the listing is no longer judged before the values that lean on it");
  return p;
}

const drain = read("apps/backend/src/perfume/drain-queue.service.ts");
const problems = drain ? check(drain) : ["drain-queue.service.ts missing"];
const PLANTS = [
  ["no evidence_url", drain.replace('if (blank(c.source_url)) return "no evidence_url";\n  if (LISTING_KINDS', 'if (false) return "no evidence_url";\n  if (LISTING_KINDS')],
  ["listing not required", drain.replace("if (!blank(co.fields.google_place_id) || !blank(co.fields.maps_uri) || listed) return null;", "return null;")],
  ["google_place around the listing test", drain.replace('if (c.source_type === "google_place" && !PERSON_KINDS.has(c.kind)) return listingBlocker(c, co, listed);', "")],
  ["google_place as own evidence", drain.replace('export const OWN_SOURCES = new Set(["own_site", "own_social", "registry", "linkedin"])', 'export const OWN_SOURCES = new Set(["own_site", "own_social", "registry", "linkedin", "google_place"])')],
  ["refused listing ignored", drain.replace("listingRefused.add(cand.company_id)", "void 0")],
];
if (!problems.length) for (const [name, s] of PLANTS) if (!check(s).length) problems.push(`[self-test] plant "${name}" was not caught`);
if (problems.length) { console.error(`[${LABEL}] FAIL`); for (const x of problems) console.error("  " + x); process.exit(1); }
console.log(`[${LABEL}] OK — a google_place value applies only with evidence_url and the company's place id / maps link (${PLANTS.length} plants caught)`);
