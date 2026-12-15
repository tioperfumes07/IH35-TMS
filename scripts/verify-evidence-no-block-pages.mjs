#!/usr/bin/env node
/**
 * L3 — NO BLOCK PAGE IS EVIDENCE (TIO contact-research law, ROUND 174.2).
 * A Cloudflare "Attention Required" / "Just a moment", access-denied, 404, coming-soon, parked, captcha or 5xx page is
 * never saved as a company's evidence: it is recorded as BLOCKED with its reason (evidence/_refused-174-2.jsonl) so a retry
 * routes elsewhere. A blocked company is NOT a researched company (110 leaked companies counted as researched on block pages).
 * Fails when: a fetcher (pagetext.py, site_email_lane.py) writes a page without page_guard.page_verdict first; the
 * extractor stops dropping block pages; page_guard loses a signature; or (data mode, local) any evidence/<id>/*.txt web page
 * carries a block signature in its first 600 bytes.
 * Run: node scripts/verify-evidence-no-block-pages.mjs [--selftest]
 */
import { finish, has, python, dataScan } from "./lib/tio-research-law.mjs";

const LABEL = "verify-evidence-no-block-pages";
const p = [];
if (!has("scripts/perfume-research/pagetext.py", /why = pg\.page_verdict\(txt, code\)\s*\n\s*if why:\s*\n\s*pg\.refuse\([\s\S]*?continue\s*\n\s*n \+= 1/)) p.push("pagetext.py saves a page without page_guard.page_verdict refusing block pages first");
if (!has("scripts/perfume-research/site_email_lane.py", /why = guarded\(row, url, dom, root\)\s*\n\s*if why:[\s\S]*?saved = \[save\(/)) p.push("site_email_lane.py saves a home page without the guard");
if (!has("scripts/perfume-research/site_email_lane.py", /if sub and not guarded\(row, link, sub, root\):/)) p.push("site_email_lane.py saves a contact page without the guard");
if (!has("scripts/perfume-research/extract_leaked.py", /why=pg\.page_verdict\(body\)/)) p.push("extract_leaked.py trusts a saved page without page_guard.page_verdict");
const cases = python(["-c", [
  "import page_guard as g",
  "B=['Attention Required! | Cloudflare Sorry, you have been blocked. You are unable to access this site. Why have I been blocked? This website is using a security service.',",
  "   'Just a moment... Checking your browser before accessing the site. This process is automatic. Your browser will redirect to your requested content shortly.',",
  "   '404 Not Found The requested URL was not found on this server. Additionally, a 404 Not Found error was encountered while trying to use an ErrorDocument.',",
  "   'Coming Soon. Our new website is under construction and will be launching soon. Stay tuned for updates and sign up below to be the first to know.',",
  "   'This domain is for sale! Buy this domain today. The owner of this domain has listed it for sale. Make an offer now via our secure broker service.']",
  "bad=[b[:30] for b in B if not g.page_verdict(b)]",
  "bad+=['real page refused'] if g.page_verdict('Welcome to Baba Perfumes, wholesale fragrances since 1998. '*20) else []",
  "bad+=['HTTP 403 not refused'] if not g.page_verdict('x '*300, 403) else []",
  "print(bad); raise SystemExit(1 if bad else 0)"].join("\n")]);
if (cases.code !== 0) p.push(`page_guard case table: ${cases.out}${cases.err}`.trim());
if (!process.argv.includes("--selftest")) p.push(...dataScan("L3"));
finish(LABEL, p);
