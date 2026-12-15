#!/usr/bin/env node
/**
 * OWN DOMAIN NEVER QUEUED (ROUND 172.1, owner law 12-14 16:45 CT: certain is written, never queued). An email at ONE company's own
 * domain (its domain, website host, or the host of an email already on it) belongs to that company and is written before Sort
 * contacts builds a single suggestion; a phone card with a business email no company owns becomes a company named from the card,
 * never from the domain; the same person twice on one company is merged through mergePeopleOne (archived, never deleted).
 *
 * Fails when:
 *   1. ownDomainCompany / planOwnDomain, run on fixed cases, miss an own-domain email, take a free-mail or shared host as certain,
 *      or name a created company from the domain;
 *   2. dedupeGroups misses Nithin / Nithin Muktesh or Acme Zach / Zach Shifflett, or groups two different people;
 *   3. the sort-queue route stops writing the own-domain pass (dry_run false) BEFORE sortQueue, the dedupe route stops merging through
 *      mergePeopleOne, or the own-domain service deletes anything.
 * Run: node scripts/verify-own-domain-never-queued.mjs   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LABEL = "verify-own-domain-never-queued";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RULES = "apps/backend/src/perfume/contact-match.rules.ts";
const SERVICE = "apps/backend/src/perfume/own-domain-assign.service.ts";
const MERGE = "apps/backend/src/perfume/people-merge-one.service.ts";
const ROUTES = "apps/backend/src/perfume/contacts.routes.ts";

export function staticChecks(read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8")) {
  const f = [];
  const t = (p) => { try { return read(p); } catch { f.push(`${p}: missing`); return ""; } };
  const routes = t(ROUTES), svc = t(SERVICE), merge = t(MERGE), rules = t(RULES);
  if (!/export function ownDomainCompany\(/.test(rules)) f.push(`${RULES}: ownDomainCompany() is gone`);
  if (!/"\/api\/v1\/perfume\/contacts\/sort-queue"[\s\S]{0,400}autoAssignOwnDomain\(c, uid, \{ dry_run: false \}\)[\s\S]{0,80}sortQueue\(c\)/.test(routes))
    f.push(`${ROUTES}: Sort contacts no longer writes the own-domain pass before it builds the queue`);
  if (!/"\/api\/v1\/perfume\/people\/dedupe"[\s\S]{0,300}ownerOnly\([\s\S]{0,300}dedupeAllPeople\(/.test(routes)) f.push(`${ROUTES}: POST /people/dedupe is gone or not owner-only`);
  if (!/export async function dedupeAllPeople[\s\S]*mergePeopleOne\(c, uid, g\.keep, g\.ids\)/.test(merge)) f.push(`${MERGE}: dedupe no longer merges through mergePeopleOne`);
  if (!/"\/api\/v1\/perfume\/people\/unmerge-one"[\s\S]{0,300}ownerOnly\(/.test(routes)) f.push(`${ROUTES}: POST /people/unmerge-one is gone or not owner-only`);
  if (!/would_add_a_value/.test(merge) || !/person_merged'[\s\S]{0,80}merged_id/.test(merge)) f.push(`${MERGE}: unmerge must only take values off and needs the person_merged event`);
  if (/\bDELETE\s+FROM\b/i.test(svc) || /\bDELETE\s+FROM\b/i.test(merge)) f.push(`${SERVICE} / ${MERGE}: deletes rows — losers are archived, never deleted`);
  if (!/const name = cardCompanyName\(c\)/.test(svc)) f.push(`${SERVICE}: a created company is no longer named from the card's own text`);
  return f;
}

function runCases() {
  const tsx = path.join(ROOT, "node_modules/.bin/tsx");
  if (!fs.existsSync(tsx)) return [`${LABEL}: node_modules/.bin/tsx is missing (npm ci first)`];
  const code = `(async () => { const r = await import(${JSON.stringify(path.join(ROOT, RULES))}); const s = await import(${JSON.stringify(path.join(ROOT, SERVICE))});
const m = await import(${JSON.stringify(path.join(ROOT, MERGE))});
const ix = r.ownHostIndex([{ id: "acme", website: "https://www.acme-lux.com", emails: ["z@acme-lux.com"] }, { id: "a", domain: "grp.test" }, { id: "b", website: "grp.test" }]);
const plan = s.planOwnDomain(ix, [{ id: "p1", email: "x@acme-lux.com" }, { id: "p2", email: "y@gmail.com" }, { id: "p3", email: "q@grp.test" }],
  [{ id: "k1", name: "Ana", company_text: "Ruiz Perfumes", emails: ["ana@ruiz.mx"] }, { id: "k2", name: "Bo", company_text: "", emails: ["bo@none.mx"] }]);
console.log(JSON.stringify({ acme: r.ownDomainCompany("info@ACME-LUX.com", ix), gmail: r.ownDomainCompany("a@gmail.com", ix), shared: r.ownDomainCompany("a@grp.test", ix),
  people: plan.people.map((p) => p.person_id), create: plan.create,
  nithin: m.dedupeGroups([{ id: "1", name: "Nithin" }, { id: "2", name: "Nithin Muktesh" }], "Kumar"),
  zach: m.dedupeGroups([{ id: "a", name: "Acme Zach" }, { id: "b", name: "Zach Shifflett" }], "Acme Lux"),
  bridge: m.dedupeGroups([{ id: "s", name: "Zach Smith" }, { id: "a", name: "Acme Zach" }, { id: "j", name: "Zach Jones" }], "Acme Lux"),
  foreign: m.dedupeGroups([{ id: "g", name: "Griselda Valle", emails: ["griseldavalle@magna.com"] }, { id: "t", name: "Griselda Valle", emails: ["jatorres@magna.com"] }], "Magna"),
  two: m.dedupeGroups([{ id: "a", name: "Maria Jose" }, { id: "b", name: "Jose Perez" }, { id: "c", name: "Ana Ruiz" }, { id: "d", name: "Ana Lopez" }], "Acme") })); })();`;
  const r = spawnSync(tsx, ["--eval", code], { cwd: ROOT, encoding: "utf8", timeout: 60_000 });
  if (r.status !== 0) return [`${LABEL}: the rules could not be run: ${(r.stderr || r.stdout).slice(0, 400)}`];
  const o = JSON.parse(r.stdout.trim().split("\n").pop());
  const f = [];
  if (o.acme !== "acme") f.push(`${RULES}: an @acme-lux.com address is not certain for Acme (${o.acme})`);
  if (o.gmail !== null) f.push(`${RULES}: free mail was taken as a company's own domain`);
  if (o.shared !== null) f.push(`${RULES}: a host two companies share was taken as certain`);
  if (JSON.stringify(o.people) !== JSON.stringify(["p1"])) f.push(`${SERVICE}: own-domain people plan is ${JSON.stringify(o.people)}, expected ["p1"]`);
  if (JSON.stringify(o.create) !== JSON.stringify([{ host: "ruiz.mx", name: "Ruiz Perfumes", card_ids: ["k1"] }])) f.push(`${SERVICE}: created companies ${JSON.stringify(o.create)} — must be named from the card text, never the domain`);
  if (JSON.stringify(o.nithin) !== JSON.stringify([{ keep: "2", ids: ["1"] }])) f.push(`${MERGE}: Nithin / Nithin Muktesh not one person (${JSON.stringify(o.nithin)})`);
  if (JSON.stringify(o.zach) !== JSON.stringify([{ keep: "b", ids: ["a"] }])) f.push(`${MERGE}: Acme Zach / Zach Shifflett not one person (${JSON.stringify(o.zach)})`);
  if (o.bridge.length) f.push(`${MERGE}: a company alias bridged two different full names (Zach Smith / Acme Zach / Zach Jones): ${JSON.stringify(o.bridge)}`);
  if (o.foreign.length) f.push(`${MERGE}: one label on two own-domain mailboxes of different people was merged (griseldavalle@ / jatorres@)`);
  if (o.two.length) f.push(`${MERGE}: different people grouped: ${JSON.stringify(o.two)}`);
  return f;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const failures = [...staticChecks(), ...runCases()];
  if (failures.length) { console.error(`${LABEL}: FAIL (${failures.length})`); for (const x of failures) console.error(`  - ${x}`); process.exit(1); }
  console.log(`${LABEL}: OK — own domain written before the queue, free/shared hosts never certain, created names from the card, dedupe through mergePeopleOne`);
}
