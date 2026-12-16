#!/usr/bin/env node
/**
 * L2 — NO NAME FROM AN ADDRESS (TIO contact-research law, ROUND 174.2).
 * A written company or person name is never the local part or the domain of one of its own addresses:
 * "_contabilidad.perfumeria@gmail.com" is not a company called Contabilidad Perfumeria; "danhera.com" is not a name.
 * A name that equals its address is kept only when its evidence prints the name AS WRITTEN apart from the address
 * (a signature "Lorena Gudiño" above lorenagudino@...).
 * Fails when: the judge (check_evidence.py), the name lanes (harvest_names.py, profile_fix_173.py) or the extractor
 * (extract_leaked.py) stop calling research_law.name_from_address; harvest_names reads a name off a local part again;
 * the case table fails; or (data mode, local) a judged file keeps such a name.
 * L11: page text is not a name — the case table must refuse exactly "Santa Cruz", "Order Confirmation", "Middle East",
 * "Legal Notice", "Boolean Number String" (what the stopped person extractor proposed).
 * Run: node scripts/verify-no-name-from-address.mjs [--selftest]
 */
import { finish, has, selftest, dataScan } from "./lib/tio-research-law.mjs";

const LABEL = "verify-no-name-from-address";
const p = [];
const callers = {
  "scripts/perfume-research/check_evidence.py": [/name_from_address\(row\["company_name_found"\]/, /name_from_address\(pp\.get\("name"\)/],
  "scripts/perfume-research/profile_fix_173.py": [/name_from_address\(nm, emails\)/, /name_from_address\(nm2, emails\)/],
  "scripts/perfume-research/extract_leaked.py": [/name_from_address\(best_name/],
};
for (const [f, res] of Object.entries(callers))
  for (const re of [res].flat()) if (!has(f, re)) p.push(`${f} no longer refuses a name read off an address (${re})`);
// L11: the page-text person extractor is STOPPED (0 real names of 216) and must not come back into the extractor
if (has("scripts/perfume-research/extract_leaked.py", /persons\[|PERSON\.finditer/)) p.push("extract_leaked.py extracts person names from page text again (stopped under L11)");
if (has("scripts/perfume-research/harvest_names.py", /return [^\n]*"local part"/)) p.push("harvest_names.person_name reads a person's name off the local part again");
p.push(...selftest());
if (!process.argv.includes("--selftest")) p.push(...dataScan("L2"));
finish(LABEL, p);
