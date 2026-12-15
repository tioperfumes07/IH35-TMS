#!/usr/bin/env node
/**
 * L9 — PROSPECT SCOPE, JUDGED PER ADDRESS (TIO contact-research law, ROUND 174.2).
 * Out of scope: freight, logistics, trucking, transportation, customs brokers, payroll, staffing, legal, accounting.
 * In scope: perfume, fragrance, cosmetics, beauty, duty free, wholesale, import/export, distribution.
 * A junk / out-of-scope ADDRESS is dropped; a real business is never dropped because ONE of its addresses was junk (that bug
 * cost MB Fragrances and Notino). Every domain token is ANCHORED: bare "uber" matched inside "Maubert", "spectrum" matched
 * Spectrum Cosmetics.
 * Fails when: the case table fails (MB Fragrances, Notino, Maubert, Spectrum Cosmetics, Border Freight ...); a research
 * script defines its own unanchored freight regex instead of research_law.OUT; the judge stops refusing junk/out addresses;
 * or (data mode, local) a judged file keeps a junk or out-of-scope address.
 * Run: node scripts/verify-prospect-scope.mjs [--selftest]
 */
import fs from "node:fs";
import path from "node:path";
import { finish, has, selftest, dataScan, PR } from "./lib/tio-research-law.mjs";

const LABEL = "verify-prospect-scope";
const p = [];
if (!has("scripts/perfume-research/corr_match.py", /from research_law import OUT as TRUCKING/)) p.push("corr_match.py no longer takes its freight test from research_law.OUT (anchored)");
if (!has("scripts/perfume-research/check_evidence.py", /address_scope\(v\) in \("junk", "out"\)/)) p.push("check_evidence.py keeps junk / out-of-scope addresses");
// an unanchored alternation of carrier names inside a regex literal is the Maubert / Spectrum bug coming back
const CARRIER_ALT = /\|(uber|echo|dat|swift|knight|spectrum|arrive)\|/;
export function unanchoredCarrierRegexes(src) {
  // a regex literal that alternates a short carrier name with NO word anchor (\b or a lookbehind) matches inside other words
  return [...src.matchAll(/re\.compile\(r?"([^"]*)"/g)].map((m) => m[1]).filter((rx) => CARRIER_ALT.test(rx) && !/\\b|\(\?<!/.test(rx));
}
if (unanchoredCarrierRegexes('X = re.compile(r"ih35|freight|uber|echo|truckstop", re.I)').length !== 1) p.push("selftest: an unanchored carrier regex was not caught");
if (unanchoredCarrierRegexes('B = re.compile(r"\\b(?:bank|swift|aba)\\b", re.I)').length !== 0) p.push("selftest: an anchored regex was flagged");
for (const f of fs.readdirSync(PR).filter((n) => n.endsWith(".py"))) {
  for (const rx of unanchoredCarrierRegexes(fs.readFileSync(path.join(PR, f), "utf8")))
    p.push(`scripts/perfume-research/${f}: unanchored carrier-name alternation /${rx.slice(0, 80)}/ (use research_law.OUT / address_scope)`);
}
p.push(...selftest());
if (!process.argv.includes("--selftest")) p.push(...dataScan("L9"));
finish(LABEL, p);
