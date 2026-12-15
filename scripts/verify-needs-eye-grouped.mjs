#!/usr/bin/env node
/**
 * NEEDS-YOUR-EYE GROUPED (ROUND 167.1, owner 12-14-2026: "for needs my eye, you put different lines for address, that is stupid").
 * "Needs your eye" is one card per company, the address parts are ONE line, and a value that is the value on file written
 * another way ("732-515-9357" vs "+1 (732) 515-9357") is never queued and never shown.
 *
 * Fails when:
 *   1. buildCards(), run on fixed cases, returns two cards of one company, two address lines in one card, an address line
 *      missing a part of the address (street, city, state, country), two lines of one
 *      field for the same value, or any line whose found value equals the value on file;
 *   2. sameAsOnFile() misses the owner's phone case or the normalised address case, or calls a different address the same;
 *   3. the cards route stops filtering through buildCards, the insert path stops turning same-as-on-file values into
 *      confirmations, or the screen stops rendering the queued tab as cards.
 * Run: node scripts/verify-needs-eye-grouped.mjs   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LABEL = "verify-needs-eye-grouped";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RULES = "apps/backend/src/perfume/contact-match.rules.ts";
const CARDS = "apps/backend/src/perfume/research-queue-cards.service.ts";
const LEDGER_SERVICE = "apps/backend/src/perfume/research-ledger.service.ts";
const LEDGER_ROUTES = "apps/backend/src/perfume/research-ledger.routes.ts";
const SCREEN = "apps/frontend/src/pages/perfume/PerfumeResearchQueue.tsx";

const row = (id, kind, value, company_id = "v1") => ({ id, company_id, company: company_id, kind, value, source_type: "owner_mail", source_url: "", score: 60, reason: null });
/** [name, rows, profiles {id: {fields, other_phones, people}}] */
export const CASES = [
  ["Vanity Trading: five rows -> one card, one address line, the same phone not asked",
    [row("1", "state", "NJ"), row("2", "city", "EDISON"), row("3", "address", "125 NEW FIELD AVE"), row("4", "phone", "732-515-9357"), row("5", "country", "USA")],
    { v1: { fields: { phone: "+1 (732) 515-9357" }, other_phones: [], people: [] } }],
  ["different address on file stays one line",
    [row("1", "address", "125 New Field Ave"), row("2", "city", "Edison"), row("3", "address", "125 New Field Avenue")],
    { v1: { fields: { address: "1 Wall Street", city: "New York" }, other_phones: [], people: [] } }],
  ["same number twice in two formats, one person on file",
    [row("1", "phone", "305 555 0100"), row("2", "phone", "+1-305-555-0100"), row("3", "person_name", "José Pérez"), row("4", "phone", "3055550100", "k2")],
    { v1: { fields: { phone: null }, other_phones: [], people: [{ name: "Jose Perez", title: null }] }, k2: { fields: { phone: "(305) 555-0100" }, other_phones: [], people: [] } }],
];
export const SAME = [["phone", "732-515-9357", "+1 (732) 515-9357", true], ["address", "125 NEW FIELD AVE", "125 New Field Avenue", true],
  ["address", "125 New Field Ave, Edison NJ", "1 Wall Street, New York", false], ["website", "https://www.vanity.test/", "vanity.test", true],
  ["company_name", "JOSÉ PÉREZ", "Jose Perez", true]];

function runCases() {
  const tsx = path.join(ROOT, "node_modules/.bin/tsx");
  if (!fs.existsSync(tsx)) return [`${LABEL}: node_modules/.bin/tsx is missing (npm ci first)`];
  const code = `(async () => { const { buildCards } = await import(${JSON.stringify(path.join(ROOT, CARDS))});
const { sameAsOnFile } = await import(${JSON.stringify(path.join(ROOT, RULES))});
const cases = ${JSON.stringify(CASES)}; const same = ${JSON.stringify(SAME)};
console.log(JSON.stringify({ cards: cases.map(([n, rows, p]) => [n, buildCards(rows, new Map(Object.entries(p)))]),
  same: same.map(([k, a, b]) => sameAsOnFile(k, a, [b])) })); })();`;
  const r = spawnSync(tsx, ["--eval", code], { cwd: ROOT, encoding: "utf8", timeout: 60_000 });
  if (r.status !== 0) return [`${LABEL}: the rules could not be run: ${(r.stderr || r.stdout).slice(0, 400)}`];
  const out = JSON.parse(r.stdout.trim().split("\n").pop());
  const f = [];
  out.same.forEach((v, i) => { const [k, a, b, want] = SAME[i]; if (v !== want) f.push(`${RULES}: sameAsOnFile(${k}, "${a}", "${b}") = ${v}, expected ${want}`); });
  for (const [name, { cards }] of out.cards) {
    const caseRows = CASES.find((c) => c[0] === name)[1];
    const ids = cards.map((c) => c.company_id);
    if (new Set(ids).size !== ids.length) f.push(`${CARDS}: "${name}" — one company has two cards`);
    for (const c of cards) {
      if (c.lines.filter((l) => l.group === "address").length > 1) f.push(`${CARDS}: "${name}" — ${c.company_id} has two address lines`);
      const seen = new Set();
      for (const l of c.lines) {
        const k = `${l.group}|${l.kinds.join(",")}|${l.found.toLowerCase().replace(/\D/g, l.group === "phone" ? "" : "$&")}`;
        if (l.group !== "address" && seen.has(k)) f.push(`${CARDS}: "${name}" — ${c.company_id} shows ${l.group} "${l.found}" twice`);
        seen.add(k);
        if (l.on_file && l.group !== "address" && l.on_file.split(" · ").some((v) => v.replace(/\D/g, "").slice(-10) === l.found.replace(/\D/g, "").slice(-10) && l.group === "phone"))
          f.push(`${CARDS}: "${name}" — ${c.company_id} asks about ${l.found}, the number on file`);
      }
    }
    if (name.startsWith("Vanity")) {
      const c = cards[0];
      if (cards.length !== 1 || c.lines.length !== 1 || c.lines[0].group !== "address") f.push(`${CARDS}: Vanity Trading is not one card with one address line (${JSON.stringify(c?.lines?.map((l) => l.group))})`);
      if (c && c.lines.some((l) => l.candidate_ids.includes("4"))) f.push(`${CARDS}: Vanity Trading's phone (same as on file) is still asked`);
      // L5 (ROUND 174.1): the WHOLE postal address is on that one line — street, city, state, country — never split.
      const line = c?.lines?.[0]?.found ?? "";
      for (const part of ["125 NEW FIELD AVE", "EDISON", "NJ", "USA"]) if (!String(line).includes(part)) f.push(`${CARDS}: Vanity Trading's address line "${line}" is missing "${part}" — an address is one line`);
    }
    if (name.startsWith("same number") && cards.some((c) => c.company_id === "k2")) f.push(`${CARDS}: a phone equal to the one on file made a card`);
    void caseRows;
  }
  return f;
}

/** Static checks over the files' text (exported for the test). */
export function staticChecks(read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8")) {
  const f = [];
  const has = (file, re, why) => { let t = ""; try { t = read(file); } catch { f.push(`${file}: missing`); return; } if (!re.test(t)) f.push(`${file}: ${why}`); };
  has(RULES, /export function sameAsOnFile\(/, "sameAsOnFile() is gone");
  has(CARDS, /isWritten\(/, "buildCards no longer drops values the profile already holds");
  has(CARDS, /export async function listQueueCards[\s\S]*buildCards\(/, "the cards route no longer goes through buildCards");
  has(LEDGER_ROUTES, /\/api\/v1\/perfume\/research\/candidates\/cards"[\s\S]{0,400}listQueueCards/, "the cards route is gone");
  has(LEDGER_SERVICE, /isWritten\(\{[^}]*\}, on\)[\s\S]{0,400}SAME_AS_ON_FILE/, "insertCandidates no longer stores same-as-on-file values as confirmations");
  has(SCREEN, /return <PerfumeResearchCards mode=\{mode\}/, "Needs your eye / Rejected are no longer the company cards");
  // D5 (owner 12-14 16:52 CT): a company once, in one tab; dead companies drop off; every card says it is already in the list.
  has(CARDS, /LIVE_COMPANY_SQL = `\(rc\.company_id IS NULL OR \(co\.id IS NOT NULL AND co\.archived_at IS NULL AND co\.merged_into_id IS NULL\)\)`/, "values of archived / merged / deleted companies are no longer dropped");
  has(CARDS, /rc\.decision = \$1 AND \$\{LIVE_COMPANY_SQL\}/, "the cards query no longer applies the live-company filter");
  has(CARDS, /x\.decision === "rejected" \? ` AND \(rc\.company_id IS NULL OR \$\{NOT_QUEUED_SQL\}\)`/, "Rejected can list a company that is also under Needs your eye");
  has(SCREEN, /already in your list\. These values are proposed for it\./, "the card no longer says the company is already in the list");
  has(SCREEN, /Accept all[\s\S]*Reject all/, "the card's Accept all / Reject all are gone");
  return f;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const failures = [...staticChecks(), ...runCases()];
  if (failures.length) { console.error(`${LABEL}: FAIL (${failures.length})`); for (const x of failures) console.error(`  - ${x}`); process.exit(1); }
  console.log(`${LABEL}: OK — ${CASES.length} card cases, ${SAME.length} same-as-on-file cases, static wiring present`);
}
