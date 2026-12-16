#!/usr/bin/env node
/**
 * verify-queue-drain-fill-blank-only — ROUND 179.1 (drain the research queue). Fails when the drain:
 *   1. could overwrite a field (passes overwrite, writes contact_companies itself, or applies outside decideQueueCandidate);
 *   2. could apply without evidence_url on the company's own domain, or from a source other than own_site / own_social / registry / linkedin,
 *      or a kind other than phone / address / city / state / country / website / company_name (+ 179.5: person_name / person_title / zip /
 *      google_place_id / maps_uri);
 *   3. could delete a candidate (DELETE / TRUNCATE) instead of rejecting it with a reason;
 *   4. lets the engine's login do more than the dry run (GET /research/engine/drain-preview), or is not dry_run by default.
 * Run: node scripts/verify-queue-drain-fill-blank-only.mjs   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-queue-drain-fill-blank-only";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch { return ""; } };
const p = [];
const svc = read("apps/backend/src/perfume/drain-queue.service.ts");
const routes = read("apps/backend/src/perfume/research-ledger.routes.ts");
if (!svc) p.push("[0] drain-queue.service.ts missing");
const code = svc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
if (/overwrite\s*:/.test(code)) p.push("[1] the drain passes overwrite — it fills blank fields only");
if (/UPDATE\s+perfume\.contact_companies|INSERT\s+INTO\s+perfume\.contact_companies|updateCompanyDetails/.test(code)) p.push("[1] the drain writes a company itself — apply only through decideQueueCandidate");
if (!/decideQueueCandidate\(c, uid, cand\.id, \{ decision: "applied", reason: v\.reason \}\)/.test(code)) p.push("[1] the apply no longer goes through decideQueueCandidate");
if (!/if \(!blank\(onFileOf\(c\.kind, co\)\)\) return/.test(code)) p.push("[1] the blank-field check is gone");
// ROUND 179.6 added google_place to AUTO_SOURCES (with its own listing test, verify-google-place-needs-listing-id); own evidence is OWN_SOURCES.
if (!/AUTO_SOURCES = new Set\(\["own_site", "own_social", "registry", "linkedin",\s*"google_place"\]\)/.test(code)) p.push("[2] AUTO_SOURCES changed — own_site, own_social, registry, linkedin, google_place only");
if (!/OWN_SOURCES = new Set\(\["own_site", "own_social", "registry", "linkedin"\]\)/.test(code)) p.push("[2] OWN_SOURCES changed — own evidence is own_site, own_social, registry, linkedin only");
// ROUND 179.5 added person_name, person_title, zip, google_place_id, maps_uri (owner order); nothing else.
if (!/new Set\(\["phone", "address", "city", "state", "country", "website", "company_name",\s*(\/\/[^\n]*\n\s*)?"person_name", "person_title", "zip", "google_place_id", "maps_uri"\]\)/.test(code)) p.push("[2] AUTO_KINDS changed");
if (!/if \(blank\(c\.source_url\)\) return "no evidence_url"/.test(code)) p.push("[2] a value without evidence_url could be applied");
if (!/if \(!ev \|\| !own\.includes\(ev\)\) return/.test(code)) p.push("[2] the evidence host is no longer matched to the company's own domain");
if (/\b(DELETE\s+FROM|TRUNCATE)\b/i.test(code)) p.push("[3] the drain deletes rows — a candidate is rejected with a reason, never deleted");
if (!/dry_run: z\.boolean\(\)\.default\(true\)/.test(code)) p.push("[4] dry_run is not the default");
const eng = read("apps/backend/src/perfume/research-engine.routes.ts");
const drainRoute = /app\.post\("\/api\/v1\/perfume\/research\/drain"[\s\S]*?\n  \}\);/.exec(routes)?.[0] ?? "";
if (!/const uid = await ownerOnly\(req, reply\)/.test(drainRoute)) p.push("[4] POST /research/drain is not owner-only");
if (!/drainQueue\(c, uid, \{ dry_run: true \}\)/.test(eng)) p.push("[4] the engine's drain-preview is not a fixed dry run");
if (/drainQueue\(c, uid, b\.data\)/.test(eng)) p.push("[4] the engine's login could drain for real");
if (p.length) { console.error(`[${LABEL}] FAIL`); for (const x of p) console.error("  " + x); process.exit(1); }
console.log(`[${LABEL}] OK — the drain fills blank fields only, from own sources with evidence on the company's own domain; rejects with a reason, never deletes; the engine only measures`);
