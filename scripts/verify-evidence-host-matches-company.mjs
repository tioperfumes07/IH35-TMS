#!/usr/bin/env node
/**
 * L4 — EVIDENCE HOST IS THE COMPANY'S OWN (TIO contact-research law, ROUND 174.2).
 * A saved page's host must be one of that company's own email domains or carry its name (an official government registry
 * is the one exception the evidence rule names). Never a search-result, social, directory, whois or parking host: 216 leaked
 * companies held Facebook / Microsoft / VoterDirectory / allbiz pages, which made an extractor propose "Microsoft Corporation".
 * Fails when: pagetext.py or site_email_lane.py fetch without page_guard.host_belongs; the extractor stops refusing foreign
 * pages; the case table fails; or (data mode, local, against the newest engine export) an evidence web page is foreign.
 * Run: node scripts/verify-evidence-host-matches-company.mjs [--selftest]
 */
import { finish, has, python, dataScan } from "./lib/tio-research-law.mjs";

const LABEL = "verify-evidence-host-matches-company";
const p = [];
if (!has("scripts/perfume-research/pagetext.py", /why = pg\.host_belongs\(url, doms, cname\)\s*\n\s*if why:[\s\S]*?continue/)) p.push("pagetext.py fetches without page_guard.host_belongs");
if (!has("scripts/perfume-research/site_email_lane.py", /why = pg\.host_belongs\(url, row\.get\("own_domains"\)/)) p.push("site_email_lane.py fetches without page_guard.host_belongs");
if (!has("scripts/perfume-research/extract_leaked.py", /why=pg\.host_belongs\(url, own, cname\)/)) p.push("extract_leaked.py trusts a page whose host is not the company's");
const cases = python(["-c", [
  "import page_guard as g",
  "F=[('https://www.facebook.com/babaperfumes',{'babaperfumes.com'},'Baba Perfumes'),('https://voterdirectory.com/x',set(),'Joe Smith'),",
  "   ('https://www.microsoft.com/en-us',{'gmail.com'},'Microsoft Perfumes'),('https://allbiz.com/x',{'gmail.com'},'Allbiz'),",
  "   ('https://who.is/whois/x.com',set(),'X'),('https://randomfirm.com/',{'gmail.com'},'Baba Perfumes'),",
  "   ('https://hotmail.com/',{'hotmail.com'},'perfumeattraction@hotmail.com')]",
  "K=[('https://jsdutyfreeagents.com/',{'jsdutyfreeagents.com'},'X'),('https://kasamasaryk.com/',{'gmail.com'},'Kasamasaryk'),",
  "   ('https://shop.babaperfumes.com/c',{'babaperfumes.com'},'Baba'),('https://data.ny.gov/r',set(),'Six Scents Parfums')]",
  "bad=[u for u,d,n in F if not g.host_belongs(u,d,n)]+[u+' refused' for u,d,n in K if g.host_belongs(u,d,n)]",
  "print(bad); raise SystemExit(1 if bad else 0)"].join("\n")]);
if (cases.code !== 0) p.push(`host_belongs case table: ${cases.out}${cases.err}`.trim());
if (!process.argv.includes("--selftest")) p.push(...dataScan("L4", process.env.TIO_EXPORT ? ["--export", process.env.TIO_EXPORT] : []));
finish(LABEL, p);
