#!/usr/bin/env node
/**
 * verify-own-site-evidence-url-required — ROUND 178.2 (CC-2).
 *
 * Every own-site research candidate of kind phone | address | city | state | zip | country | legal name (company_name) |
 * person (person_name) must carry an evidence_url, and the registrable host of that URL must equal the registrable host of
 * the company's own `website` (company_website on the candidate). A candidate with no evidence_url, no evidence_text, or a
 * URL on any other host (a directory, a marketplace, a social page, another firm) fails.
 *
 * Scans: docs/perfume/candidates/*.json (the queued candidate files, committed with their lane) and any file given as an
 * argument. Also checks the crawler (scripts/perfume-research/own_site_crawler_178.py) still writes evidence_url and fetches
 * only its own host. --selftest runs the case table, including the cases that must FAIL.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KINDS = new Set(["phone", "address", "city", "state", "zip", "country", "legal_name", "company_name", "person", "person_name"]);
const SECOND_LEVEL = new Set(["com", "co", "net", "org", "gob", "gov", "edu", "ac", "or", "ne", "go"]);

/** example.com / example.com.mx / example.co.uk — the same rule as registrable() in own_site_crawler_178.py */
export function registrableHost(urlOrHost) {
  let s = String(urlOrHost || "").trim().toLowerCase();
  if (!s) return "";
  if (!s.includes("://")) s = "https://" + s.replace(/^\/+/, "");
  let host;
  try { host = new URL(s).hostname; } catch { return ""; }
  host = host.replace(/^www\d?\./, "");
  const parts = host.split(".").filter(Boolean);
  if (parts.length < 2) return "";
  const last = parts[parts.length - 1];
  const second = parts[parts.length - 2];
  if (parts.length > 2 && SECOND_LEVEL.has(second) && last.length === 2) return parts.slice(-3).join(".");
  return parts.slice(-2).join(".");
}

/** '' when the candidate is fine, else why it fails */
export function judgeCandidate(c) {
  if (!c || !KINDS.has(c.kind)) return "";
  if (c.source_type && c.source_type !== "own_site") return "";
  const url = String(c.evidence_url || "").trim();
  if (!url) return "no evidence_url";
  if (!/^https?:\/\//i.test(url)) return `evidence_url is not a web page: ${url.slice(0, 80)}`;
  if (!String(c.evidence_text || "").trim()) return "no evidence_text";
  const own = registrableHost(c.company_website);
  if (!own) return "no company_website to compare the evidence_url with";
  const got = registrableHost(url);
  if (got !== own) return `evidence_url host ${got || "?"} is not the company's own site ${own}`;
  return "";
}

const CASES = [
  [{ kind: "phone", value: "(305) 555-0142", evidence_url: "https://www.acme.com/contact", evidence_text: "Call us: (305) 555-0142", company_website: "acme.com" }, ""],
  [{ kind: "address", value: "x", evidence_url: "https://shop.acme.com.mx/contacto", evidence_text: "x", company_website: "https://www.acme.com.mx" }, ""],
  [{ kind: "person_name", value: "Jane Roe", evidence_url: "https://acme.co.uk/about", evidence_text: "Jane Roe, CEO", company_website: "http://acme.co.uk/" }, ""],
  [{ kind: "phone", value: "1", evidence_url: "", evidence_text: "x", company_website: "acme.com" }, "no evidence_url"],
  [{ kind: "country", value: "Mexico", evidence_text: "x", company_website: "acme.com" }, "no evidence_url"],
  [{ kind: "company_name", value: "Acme LLC", evidence_url: "https://www.yelp.com/biz/acme", evidence_text: "x", company_website: "acme.com" }, "evidence_url host yelp.com"],
  [{ kind: "address", value: "x", evidence_url: "https://acme.mx/contact", evidence_text: "x", company_website: "acme.com" }, "evidence_url host acme.mx"],
  [{ kind: "phone", value: "x", evidence_url: "https://acme.com.evil.net/", evidence_text: "x", company_website: "acme.com" }, "evidence_url host evil.net"],
  [{ kind: "legal_name", value: "x", evidence_url: "https://acme.com/", evidence_text: "x", company_website: "" }, "no company_website"],
  [{ kind: "phone", value: "x", evidence_url: "https://acme.com/", evidence_text: "", company_website: "acme.com" }, "no evidence_text"],
  [{ kind: "phone", value: "x", evidence_url: "file:///tmp/x.txt", evidence_text: "x", company_website: "acme.com" }, "not a web page"],
  [{ kind: "facebook", value: "x", evidence_url: "https://facebook.com/acme", evidence_text: "x", company_website: "acme.com" }, ""],
];

function selftest() {
  const bad = [];
  for (const [c, want] of CASES) {
    const got = judgeCandidate(c);
    if (want === "" ? got !== "" : !got.includes(want)) bad.push(`case ${JSON.stringify(c).slice(0, 90)}: want "${want}", got "${got}"`);
  }
  return bad;
}

function candidatesIn(file) {
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  return Array.isArray(j) ? j : Array.isArray(j.candidates) ? j.candidates : [];
}

function scan(files) {
  const bad = [];
  let n = 0;
  for (const f of files) {
    for (const c of candidatesIn(f)) {
      if (!KINDS.has(c.kind)) continue;
      n += 1;
      const why = judgeCandidate({ source_type: "own_site", ...c });
      if (why) bad.push(`${path.relative(ROOT, f)}: ${c.company_id || "?"} ${c.kind} "${String(c.value).slice(0, 40)}": ${why}`);
    }
  }
  return { n, bad };
}

function staticChecks() {
  const rel = "scripts/perfume-research/own_site_crawler_178.py";
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return [`${rel} is missing`];
  const src = fs.readFileSync(p, "utf8");
  const bad = [];
  if (!src.includes('"evidence_url": url')) bad.push(`${rel}: a candidate no longer carries evidence_url = the page fetched`);
  if (!src.includes('"evidence_text": ev')) bad.push(`${rel}: a candidate no longer carries evidence_text = the saved line`);
  if (!src.includes("registrable(final) != site")) bad.push(`${rel}: a page that redirects off the company's own site is no longer refused`);
  if (!src.includes("pg.page_verdict(")) bad.push(`${rel}: pages are no longer judged by page_guard before they are saved`);
  // ROUND 179.8: the lines the 179.2 extractor missed on saved own-site pages (a bare phone line, "T:" / "Tél" labels, a street
  // line above "City, ST 12345", a name with a middle initial ...) stay found, and the refusals stay refused.
  if (!src.includes("def selftest()")) bad.push(`${rel}: the extractor case table (--selftest, ROUND 179.8) is gone`);
  else {
    const r = spawnSync("python3", ["-W", "ignore", p, "--selftest"], { encoding: "utf8", timeout: 60000 });
    if (r.error) bad.push(`${rel} --selftest could not run: ${r.error.message}`);
    else if (r.status !== 0) bad.push(`${rel} --selftest: ${(r.stdout + r.stderr).trim().split("\n").slice(0, 8).join(" / ")}`);
  }
  return bad;
}

const args = process.argv.slice(2);
const problems = selftest();
if (args.includes("--selftest")) {
  if (problems.length) { console.error("verify-own-site-evidence-url-required --selftest: FAIL"); for (const p of problems) console.error("  - " + p); process.exit(1); }
  console.log(`verify-own-site-evidence-url-required --selftest: PASS (${CASES.length} cases)`);
  process.exit(0);
}
problems.push(...staticChecks());
const dir = path.join(ROOT, "docs", "perfume", "candidates");
const files = [
  ...(fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => path.join(dir, f)) : []),
  ...args.filter((a) => !a.startsWith("--")).map((a) => path.resolve(a)),
];
const { n, bad } = scan(files);
problems.push(...bad.slice(0, 40));
if (bad.length > 40) problems.push(`... ${bad.length} in all`);
if (problems.length) {
  console.error(`verify-own-site-evidence-url-required: FAIL (${problems.length})`);
  for (const p of problems) console.error("  - " + p);
  process.exit(1);
}
console.log(`verify-own-site-evidence-url-required: PASS — ${CASES.length} cases, ${n} candidate(s) in ${files.length} file(s), every one on its company's own site`);
