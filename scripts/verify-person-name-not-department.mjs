#!/usr/bin/env node
/**
 * ROUND 178.3 — A PERSON NAME IS NEVER A DEPARTMENT OR THE COMPANY. agroleo.dir@ -> "Agroleo Dir", asgapharma.gerencia@ ->
 * "Asgapharma Gerencia", _contabilidad.perfumeria@ -> "Contabilidad Perfumeria", allure.dorient.pro@ -> "Allure Dorient Pro" are a
 * department and company names: they stay nameless. The resolver writes PERSON names only, never contact_companies.name.
 *
 * Fails when:
 *   1. the department stoplist loses a word of the round's list, or the TS rule (person-name-from-email.rules.ts) and the SQL copy
 *      (perfume.person_name_from_email, migration 202617910900) differ;
 *   2. the rule stops refusing a stoplist token, a token found in the company name / domain, a result equal to the company name, or a
 *      local part that is not 2+ alphabetic tokens;
 *   3. the one pass writes contact_companies at all, or writes a person name that is not blank (fill blank only);
 *   4. --live EXPORT (engine export {companies, people}): a person name read from its own email (the name is the local part's tokens)
 *      holds a stoplist token or equals its company name. Names typed before this lane are counted and shown, not failed: they were
 *      never this rule's output. --baseline BEFORE (an export taken before the pass) leaves out names already on file then: those
 *      are listed by the round report, not written by this lane.
 * Run: node scripts/verify-person-name-not-department.mjs [--selftest | --live EXPORT]   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-person-name-not-department";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RULES = "apps/backend/src/perfume/person-name-from-email.rules.ts";
const MIGRATION = "db/migrations/202617910900_perfume_leaked_person_name_from_email.sql";
export const ROUND_STOPLIST = ["dir", "direccion", "gerencia", "gerente", "contabilidad", "conta", "ventas", "sales", "compras", "purchasing", "admin",
  "administracion", "info", "contact", "contacto", "atencion", "office", "oficina", "finance", "facturacion", "billing", "hr", "rrhh", "export", "import",
  "logistics", "logistica", "ops", "operations", "marketing", "pro", "team", "store", "shop", "wholesale", "mayoreo", "service", "servicio",
  "support", "soporte", "orders", "pedidos"];
const stripJs = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
const stripSql = (s) => s.replace(/--[^\n]*/g, "");
const words = (block, q) => [...(block ?? "").matchAll(q === "'" ? /'([a-z]+)'/g : /"([a-z]+)"/g)].map((m) => m[1]).sort();

export function check(x) {
  const f = [];
  const ts = stripJs(x.rules), sql = stripSql(x.migration);
  const a = words(ts.match(/DEPARTMENT_STOPLIST\s*=\s*\[([\s\S]*?)\]\s*as const/)?.[1], '"');
  const b = words(sql.match(/stoplist text\[\]\s*:=\s*ARRAY\[([\s\S]*?)\];/)?.[1], "'");
  const lost = ROUND_STOPLIST.filter((w) => !a.includes(w));
  if (lost.length) f.push(`${RULES}: the stoplist lost ${lost.join(", ")}`);
  if (a.join() !== b.join()) f.push(`the stoplists of ${RULES} and perfume.person_name_from_email differ: only TS [${a.filter((w) => !b.includes(w))}] only SQL [${b.filter((w) => !a.includes(w))}]`);
  // 2. the four refusals, in both languages
  if (!/tokens\.length < 2 \|\| tokens\.some\(\(t\) => !\/\^\[a-z\]\{2,\}\$\/\.test\(t\)\)/.test(ts)) f.push(`${RULES}: the 2+ alphabetic tokens rule is gone`);
  if (!/tokens\.some\(\(t\) => STOP\.has\(t\)\)\) return \{ name: null, why: "stoplist" \}/.test(ts)) f.push(`${RULES}: a stoplist token is no longer refused`);
  if (!/co\.includes\(t\)[\s\S]*?labels\.some\(\(l\) => l\.includes\(t\)\)\)\) return \{ name: null, why: "company" \}/.test(ts)) f.push(`${RULES}: a token found in the company name or domain is no longer refused`);
  if (!/squash\(name\) === co\) return \{ name: null, why: "company" \}/.test(ts)) f.push(`${RULES}: a result equal to the company name is no longer refused`);
  if (!/cardinality\(toks\) < 2 OR EXISTS \(SELECT 1 FROM unnest\(toks\) t WHERE t !~ '\^\[a-z\]\{2,\}\$'\)/.test(sql)) f.push(`${MIGRATION}: the 2+ alphabetic tokens rule is gone`);
  if (!/IF toks && stoplist THEN RETURN jsonb_build_object\('name', NULL, 'why', 'stoplist'\)/.test(sql)) f.push(`${MIGRATION}: a stoplist token is no longer refused`);
  if (!/position\(t IN co\) > 0\) OR EXISTS \(SELECT 1 FROM unnest\(labels\)/.test(sql) || !/= co THEN RETURN jsonb_build_object\('name', NULL, 'why', 'company'\)/.test(sql)) f.push(`${MIGRATION}: the company name / domain refusals are gone`);
  // 3. person names only, blank only
  if (/UPDATE\s+perfume\.contact_companies/i.test(sql)) f.push(`${MIGRATION}: writes contact_companies — this lane writes person names only`);
  const upd = [...sql.matchAll(/UPDATE\s+perfume\.contact_people[\s\S]*?RETURNING/gi)].map((m) => m[0]);
  if (!upd.length || upd.some((u) => !/coalesce\(btrim\(p\.name\), ''\) = ''/.test(u) || !/r\.live/.test(u))) f.push(`${MIGRATION}: a person name must be filled blank only, on live rows`);
  return f;
}

const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const tok = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);
export function checkLive(e, baseline = null) {
  const had = new Set((baseline?.people ?? []).map((p) => `${p.company_id}|${String(p.name ?? "").trim()}`));
  const stop = new Set(ROUND_STOPLIST);
  const co = new Map((e.companies ?? []).map((c) => [c.id, c.name]));
  let fromEmail = 0, old = { stop: 0, company: 0 };
  const bad = [];
  for (const p of e.people ?? []) {
    const name = String(p.name ?? "").trim();
    if (!name) continue;
    const t = tok(name), local = p.email ? tok(String(p.email).split("@")[0]) : [];
    const isStop = t.some((w) => stop.has(w)), isCompany = t.join("") !== "" && t.join("") === tok(co.get(p.company_id)).join("");
    if (local.length >= 2 && t.join(" ") === local.join(" ") && !had.has(`${p.company_id}|${name}`)) {
      fromEmail++;
      if (isStop || isCompany) bad.push(`${p.company_id}: a name read from its email is ${isStop ? "a department" : "the company name"}`);
    } else { if (isStop) old.stop++; if (isCompany) old.company++; }
  }
  return { from_email: fromEmail, failures: bad, typed_before: old };
}

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const load = () => ({ rules: read(RULES), migration: read(MIGRATION) });
function selfTest() {
  const x = load();
  const plants = [
    ["stoplist loses dir", { ...x, rules: x.rules.replace('"dir", ', "").replace("'dir', ", "") }],
    ["SQL stoplist drifts", { ...x, migration: x.migration.replace("'pro', ", "") }],
    ["TS stops refusing a department", { ...x, rules: x.rules.replace('return { name: null, why: "stoplist" }', 'return { name: tokens.join(" ") }') }],
    ["SQL stops refusing a department", { ...x, migration: x.migration.replace("IF toks && stoplist THEN", "IF false THEN") }],
    ["TS takes the company name", { ...x, rules: x.rules.replace('if (co && squash(name) === co) return { name: null, why: "company" };', "") }],
    ["single token accepted", { ...x, rules: x.rules.replace("tokens.length < 2 ||", "tokens.length < 1 ||") }],
    ["the pass renames a company", { ...x, migration: `${x.migration}\nUPDATE perfume.contact_companies SET name = 'x' WHERE false;\n` }],
    ["the pass overwrites a name", { ...x, migration: x.migration.replace("AND coalesce(btrim(p.name), '') = ''", "") }],
  ];
  const missed = plants.filter(([, p]) => check(p).length === 0).map(([n]) => n);
  const live = checkLive({ companies: [{ id: "c", name: "Agroleo" }], people: [{ company_id: "c", name: "Agroleo Dir", email: "agroleo.dir@gmail.com" }, { company_id: "c", name: "Ventas", email: "x@y.com" }] });
  if (live.failures.length !== 1 || live.typed_before.stop !== 1) missed.push("--live");
  if (missed.length) { console.error(`${LABEL} --selftest FAILED — not caught: ${missed.join("; ")}`); return 1; }
  console.log(`${LABEL} --selftest OK — ${plants.length + 1} plants caught`);
  return 0;
}
export function main(argv = process.argv.slice(2)) {
  if (argv.includes("--selftest")) return selfTest();
  const f = check(load());
  const li = argv.indexOf("--live"), bi = argv.indexOf("--baseline");
  let note = "";
  if (li >= 0) {

    const r = checkLive(JSON.parse(fs.readFileSync(argv[li + 1], "utf8")), bi >= 0 ? JSON.parse(fs.readFileSync(argv[bi + 1], "utf8")) : null);
    f.push(...r.failures);
    note = `; live: ${r.from_email} names read from their email${bi >= 0 ? " (new since the baseline)" : ""}, 0 departments / company names (typed before this lane: ${r.typed_before.stop} with a department word, ${r.typed_before.company} equal to the company)`;
  }
  if (f.length) { console.error(`${LABEL}: FAIL\n  - ${f.join("\n  - ")}`); return 1; }
  console.log(`${LABEL}: PASS — a person name from an email is never a department or the company; person names only, blank only${note}`);
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main());
