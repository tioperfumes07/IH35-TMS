#!/usr/bin/env node
/**
 * NO-COMPANY-NUMBER-ON-PERSON (ROUND 171.3, owner 12-14-2026). Phone source law:
 *   CELL (his phone contacts) and DIRECT (an email signature) are the person's, cell first;
 *   OFFICE (website, registry, search engine) is the COMPANY's and is NEVER copied onto a person;
 *   a company number found on a person is labelled 'company main' — never deleted (DO NOT DELETE ANY DATA).
 *
 * Fails when:
 *   1. backend perfume code writes a person's phones from a company's phone / other_phones (co.phone, company.phone, other_phones);
 *   2. a later migration fills contact_people.phones from contact_companies, drops the labelling triggers, or deletes person phones;
 *   3. migration 202617870900 loses its triggers or its labelling pass, or a company number can be labelled cell / direct;
 *   4. the reads stop using perfume.person_own_phones (the list's main phone, the company card's people);
 *   5. the company card stops showing the labels (PersonPhones) or takes a person's number from the stored list instead of own_phones.
 * Run: node scripts/verify-no-company-number-on-person.mjs [--selftest]   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-no-company-number-on-person";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIG = "db/migrations/202617870900_perfume_phone_source_labels.sql";
const READS = "apps/backend/src/perfume/contacts.service.ts";
const CARD = "apps/frontend/src/pages/perfume/PerfumeCompanyProfile.tsx";
const BACKEND_DIR = "apps/backend/src/perfume";

const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
const stripSql = (s) => s.replace(/--[^\n]*/g, "");

/** Every SQL statement text (template literal) that writes a person's phones. */
function personPhoneWrites(src) {
  const out = [];
  for (const m of src.matchAll(/`([^`]*)`/g)) {
    const q = m[1];
    if (/(UPDATE\s+perfume\.contact_people\b[\s\S]*\bSET\b[\s\S]*\bphones\s*=|INSERT\s+INTO\s+perfume\.contact_people\b[^;]*\bphones\b)/i.test(q)) out.push({ q, at: m.index });
  }
  return out;
}

export function checkBackend(files) {
  const f = [];
  for (const [name, raw] of Object.entries(files)) {
    const src = strip(raw);
    for (const { q, at } of personPhoneWrites(src)) {
      if (/contact_companies|\bco\.phone\b|\bc\.phone\b|other_phones/.test(q)) f.push(`${name}: a person's phones are filled from the company's number`);
      // the values bound to this statement: the next ~400 characters after it
      const args = src.slice(at, at + q.length + 400);
      if (/\[\s*[^\]]*\b(co|company|cur|k0)\??\.(phone|other_phones)\b/.test(args.slice(q.length))) f.push(`${name}: a person's phones are bound to the company's number`);
    }
    if (/\b(addPerson|createPerson|insertPerson|updatePerson)\([^;]*?phones\s*:\s*\[[^\]]*\b(co|company)\??\.(phone|other_phones)\b/.test(src)) f.push(`${name}: a person is built with the company's phone`);
  }
  return f;
}

export function checkMigrations(later) {
  const f = [];
  for (const [name, raw] of Object.entries(later)) {
    const sql = stripSql(raw);
    if (/(UPDATE\s+perfume\.contact_people[\s\S]{0,400}?SET[\s\S]{0,200}?\bphones\s*=[^;]*contact_companies)|(INSERT\s+INTO\s+perfume\.contact_people[^;]*SELECT[^;]*\b(c|co)\.phone\b)/i.test(sql)) f.push(`${name}: fills a person's phones from the company`);
    if (/DROP\s+TRIGGER[^;]*(person_phone_labels|phone_contact_cell_labels)/i.test(sql) && !/CREATE\s+TRIGGER\s+(person_phone_labels|phone_contact_cell_labels)/i.test(sql)) f.push(`${name}: drops a phone-label trigger`);
    if (/UPDATE\s+perfume\.contact_people[^;]*SET[^;]*\bphones\s*=\s*(array_remove|'\{\}'|ARRAY\[\]|\(SELECT)[^;]*/i.test(sql) && /company/i.test(sql)) f.push(`${name}: removes numbers from a person (label them; never delete)`);
    if (/DROP\s+COLUMN[^;]*phone_labels/i.test(sql)) f.push(`${name}: drops contact_people.phone_labels`);
  }
  return f;
}

export function checkMain(t) {
  const f = [];
  const sql = stripSql(t.mig);
  if (!sql) return [`${MIG} is missing`];
  for (const [re, why] of [
    [/CREATE TRIGGER person_phone_labels BEFORE INSERT OR UPDATE OF phones, company_id ON perfume\.contact_people/, "the trigger that labels a company number on a person"],
    [/CREATE TRIGGER phone_contact_cell_labels AFTER INSERT OR UPDATE OF assigned_person_id ON perfume\.phone_contacts/, "the trigger that labels his phone-contact numbers 'cell'"],
    [/'label', 'company main'[\s\S]*'label', 'company main'/, "the 'company main' label in the trigger and the one pass"],
    [/'label', 'cell'/, "the 'cell' label"],
    [/'label', 'direct'/, "the 'direct' label"],
    [/WHEN 'cell' THEN 1/, "cell first in the person's list"],
  ]) if (!re.test(sql)) f.push(`${MIG}: missing ${why}`);
  // a company number is never labelled cell or direct
  const cellFn = sql.match(/FUNCTION perfume\.phone_contact_cell_labels[\s\S]*?END \$\$;/)?.[0] ?? "";
  if (!/NOT k = ANY \(perfume\.company_phone_keys/.test(cellFn)) f.push(`${MIG}: the cell trigger can label a company number 'cell'`);
  const passes = sql.split(/-- \d\. /);
  if ((sql.match(/NOT (perfume\.phone_key10\(x\)|s\.k) = ANY \(perfume\.company_phone_keys/g) ?? []).length < 2) f.push(`${MIG}: the one pass can label a company number cell / direct`);
  if (/DELETE\s+FROM|SET\s+phones\s*=/i.test(sql)) f.push(`${MIG}: changes or deletes stored numbers (label only)`);
  void passes;
  const reads = strip(t.reads);
  if ((reads.match(/perfume\.person_own_phones\(/g) ?? []).length < 2) f.push(`${READS}: the main phone and the card's people must read perfume.person_own_phones`);
  if (/coalesce\(mp\.phones\[1\]/.test(reads)) f.push(`${READS}: the list's main phone takes the first stored number (can be the company's)`);
  if (!/<PersonPhones /.test(t.card)) f.push(`${CARD}: the people table no longer shows each number's label`);
  if (/people\.find\(\(x\) => x\.phones\.length\)\?\.phones\[0\]/.test(t.card)) f.push(`${CARD}: the main phone takes a person's first stored number`);
  return f;
}

const read = (p) => (fs.existsSync(path.join(ROOT, p)) ? fs.readFileSync(path.join(ROOT, p), "utf8") : "");
function load() {
  const dir = path.join(ROOT, BACKEND_DIR);
  const backend = Object.fromEntries(fs.readdirSync(dir).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts")).map((n) => [`${BACKEND_DIR}/${n}`, read(`${BACKEND_DIR}/${n}`)]));
  const later = Object.fromEntries(fs.readdirSync(path.join(ROOT, "db/migrations")).filter((n) => n.endsWith(".sql") && n > path.basename(MIG)).map((n) => [n, read(`db/migrations/${n}`)]));
  return { backend, later, main: { mig: read(MIG), reads: read(READS), card: read(CARD) } };
}
const all = (x) => [...checkBackend(x.backend), ...checkMigrations(x.later), ...checkMain(x.main)];

function selfTest() {
  const x = load();
  const plants = [
    ["a writer copies the company phone", { ...x, backend: { ...x.backend, "plant.ts": "await c.query(`UPDATE perfume.contact_people SET phones = ARRAY[co.phone] FROM perfume.contact_companies co WHERE co.id = company_id`);" } }],
    ["a writer binds the company phone", { ...x, backend: { ...x.backend, "plant2.ts": "await c.query(`UPDATE perfume.contact_people SET phones = $2 WHERE id = $1`, [p.id, [company.phone]]);" } }],
    ["a person built with the company phone", { ...x, backend: { ...x.backend, "plant3.ts": "await addPerson(c, uid, id, { name, phones: [co.phone] });" } }],
    ["a later migration copies", { ...x, later: { ...x.later, "209999990000_x.sql": "UPDATE perfume.contact_people p SET phones = ARRAY[c.phone] FROM perfume.contact_companies c WHERE c.id = p.company_id;" } }],
    ["a later migration drops the trigger", { ...x, later: { ...x.later, "209999990001_x.sql": "DROP TRIGGER IF EXISTS person_phone_labels ON perfume.contact_people;" } }],
    ["the main phone reads the stored list", { ...x, main: { ...x.main, reads: x.main.reads.replace("perfume.person_own_phones(mp.phones, mp.phone_labels)[1]", "mp.phones[1]") } }],
    ["the labels removed from the card", { ...x, main: { ...x.main, card: x.main.card.replace("<PersonPhones ", "<span ") } }],
    ["a company number labelled cell", { ...x, main: { ...x.main, mig: x.main.mig.replace("AND NOT k = ANY (perfume.company_phone_keys(p.company_id));", ";") } }],
  ];
  const missed = plants.filter(([, p]) => all(p).length === 0).map(([n]) => n);
  if (missed.length) { console.error(`${LABEL} --selftest FAILED — not caught: ${missed.join("; ")}`); return 1; }
  console.log(`${LABEL} --selftest OK — ${plants.length} plants caught`);
  return 0;
}
export function main() {
  if (process.argv.includes("--selftest")) return selfTest();
  const f = all(load());
  if (f.length) { console.error(`${LABEL}: FAIL\n  - ${f.join("\n  - ")}`); return 1; }
  console.log(`${LABEL}: PASS — no company number is copied onto a person; company numbers on people are labelled, never deleted; cell first`);
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main());
