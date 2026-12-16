#!/usr/bin/env node
/**
 * ROUND 178.4 — A MAIL-FILL VALUE IS WRITTEN ONLY WITH ITS SOURCE QUOTED. A record read from the owner's mail (a sender's signature, an
 * invoice letterhead) carries `evidence`: the printed lines the values came from. A value that is not printed in its evidence is not
 * written — no inference, no "probably".
 *
 * Fails when:
 *   1. mailFillRecordSchema (POST /contacts/fill-from-mail) stops refusing a record whose evidence does not print every value it writes
 *      (superRefine + evidenceQuotes over MAIL_FILL_FIELDS = address, city, state, zip, country, phone, website);
 *   2. the extractor (scripts/perfume-research/mail_fill_extractor.py) stops passing every record through quoted_record before it is
 *      saved or sent, loses its 1000-character evidence cap, or reads the live mail index / writes under ~/Library/Mail;
 *   3. --records FILE: any record writes a value its evidence does not print (case aside), or has no evidence.
 * Run: node scripts/verify-mail-fill-evidence-quotes-source.mjs [--selftest | --records FILE]   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-mail-fill-evidence-quotes-source";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVICE = "apps/backend/src/perfume/mail-fill.service.ts";
const EXTRACTOR = "scripts/perfume-research/mail_fill_extractor.py";
const SCALE = "scripts/perfume-research/mail_fill_scale.py";
export const FIELDS = ["address", "city", "state", "zip", "country", "phone", "website"];
const stripJs = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
const stripPy = (s) => s.replace(/"""[\s\S]*?"""/g, "").replace(/(^|\s)#[^\n]*/g, "$1");

export function checkService(src) {
  const s = stripJs(src), f = [];
  const fields = s.match(/MAIL_FILL_FIELDS\s*=\s*\[([^\]]*)\]/)?.[1] ?? "";
  const missing = FIELDS.filter((k) => !new RegExp(`"${k}"`).test(fields));
  if (missing.length) f.push(`${SERVICE}: MAIL_FILL_FIELDS lost ${missing.join(", ")}`);
  if (!/mailFillRecordSchema\s*=\s*z\.object\([\s\S]*?\}\)\.superRefine\([\s\S]*?for \(const k of MAIL_FILL_FIELDS\)[\s\S]*?!evidenceQuotes\(r\.evidence, v\)[\s\S]*?addIssue/.test(s))
    f.push(`${SERVICE}: mailFillRecordSchema must refuse a value its evidence does not print (superRefine over MAIL_FILL_FIELDS with evidenceQuotes)`);
  if (!/evidenceQuotes\s*=\s*\(evidence: string, value: string\): boolean =>\s*!!value\.trim\(\) && evidence\.toLowerCase\(\)\.includes\(value\.trim\(\)\.toLowerCase\(\)\)/.test(s))
    f.push(`${SERVICE}: evidenceQuotes must be the literal (case-blind) containment test`);
  return f;
}
export function checkExtractor(src) {
  const s = stripPy(src), f = [];
  if (!/def quoted_record\(rec: dict\) -> dict:[\s\S]*?ev = quoted\(rec\.get\("evidence"\) or ""\)[\s\S]*?if v and _has\(ev, str\(v\)\):/.test(s)) f.push(`${EXTRACTOR}: quoted_record must keep a field only when its evidence prints it`);
  if (!/records = \[\{k: v for k, v in r\.items\(\) if not k\.startswith\("_"\)\} for r in merge\(sig, head\)\]/.test(s) || !/out\.append\(quoted_record\(keep\)\)/.test(s))
    f.push(`${EXTRACTOR}: every saved / sent record must come out of quoted_record`);
  if (!/EVIDENCE_MAX = 1000\b/.test(s)) f.push(`${EXTRACTOR}: the evidence cap must be 1000 characters`);
  if (!/refusing to open the live index/.test(s) || !/must not be under ~\/Library\/Mail/.test(s)) f.push(`${EXTRACTOR}: the live mail index must never be opened and the copy never written under ~/Library/Mail`);
  if (/open\([^)]*Library\/Mail[^)]*,\s*["'](?:w|a)/.test(s)) f.push(`${EXTRACTOR}: writes under ~/Library/Mail`);
  return f;
}
/** ROUND 179.3: the whole-store runner builds records only through the extractor's quoting functions and reads only an index copy. */
export function checkScale(src) {
  const s = stripPy(src), f = [];
  if (!/X\.record_from_blocks\(/.test(s) || !/X\.from_letterheads\(/.test(s)) f.push(`${SCALE}: records must be built by record_from_blocks / from_letterheads (quoted_record)`);
  if (/["']evidence["']\s*:/.test(s) || /\[["']evidence["']\]\s*=/.test(s)) f.push(`${SCALE}: writes evidence itself — only the extractor quotes`);
  if (!/refusing to open the live index/.test(s) || !/X\.copy_index\(/.test(s)) f.push(`${SCALE}: must read an index copy, never the live index`);
  if (!/len\(cs\) > 1:[\s\S]*?ambiguous_emails/.test(s) || !/len\(cs\) > 1:[\s\S]*?ambiguous_domains/.test(s)) f.push(`${SCALE}: an address or a domain of two companies must be left alone (ambiguous)`);
  return f;
}
export function checkRecords(records) {
  const f = [];
  for (const [i, r] of (records ?? []).entries()) {
    const ev0 = String(r.evidence ?? "");
    if (!ev0.trim()) { f.push(`record ${i}: no evidence`); continue; }
    // The printed lines are the quoted parts; a prefix ("signature of a@acme.com") is not a source — a value found only there fails.
    const parts = [...ev0.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    const ev = parts.length ? parts.join("\n") : ev0;
    if (ev0.length > 1000) f.push(`record ${i}: evidence over 1000 characters`);
    for (const k of FIELDS) {
      const v = r[k];
      if (v && !ev.toLowerCase().includes(String(v).trim().toLowerCase())) f.push(`record ${i}: ${k} "${String(v).slice(0, 60)}" is not printed in its evidence`);
    }
  }
  return f;
}

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const load = () => ({ service: read(SERVICE), extractor: read(EXTRACTOR), scale: read(SCALE) });
const all = (x) => [...checkService(x.service), ...checkExtractor(x.extractor), ...checkScale(x.scale)];

function selfTest() {
  const x = load();
  const plants = [
    ["the schema stops checking", { ...x, service: x.service.replace("if (v && !evidenceQuotes(r.evidence, v))", "if (false)") }],
    ["a field dropped from the check", { ...x, service: x.service.replace('"phone", "website"] as const', '"website"] as const') }],
    ["containment loosened", { ...x, service: x.service.replace("evidence.toLowerCase().includes(value.trim().toLowerCase())", "true") }],
    ["the extractor keeps unquoted values", { ...x, extractor: x.extractor.replace("if v and _has(ev, str(v)):", "if v:") }],
    ["records skip quoted_record", { ...x, extractor: x.extractor.replace("out.append(quoted_record(keep))", "out.append(keep)") }],
    ["the prefix counted as a source", { ...x, extractor: x.extractor.replace('ev = quoted(rec.get("evidence") or "")', 'ev = rec.get("evidence") or ""') }],
    ["evidence cap raised", { ...x, extractor: x.extractor.replace("EVIDENCE_MAX = 1000", "EVIDENCE_MAX = 5000") }],
    ["the runner quotes on its own", { ...x, scale: `${x.scale}\nrec["evidence"] = "x"\n` }],
    ["the runner picks one of two companies", { ...x, scale: x.scale.replace('n["ambiguous_domains"] += 1', "pass") }],
    ["the live index opened", { ...x, extractor: x.extractor.replace("refusing to open the live index", "ok") }],
  ];
  const missed = plants.filter(([, p]) => all(p).length === 0).map(([n]) => n);
  if (checkRecords([{ emails: ["a@b.com"], phone: "+1 305 555 0100", evidence: 'a@b.com signature: "Tel +1 305 555 0101"' }]).length !== 1) missed.push("--records: a phone not in its evidence");
  if (checkRecords([{ emails: ["a@b.com"], website: "acme.com", evidence: 'signature: "www.ACME.com"' }]).length !== 0) missed.push("--records: case-blind quote refused");
  if (checkRecords([{ emails: ["a@acme.com"], website: "acme.com", evidence: 'a@acme.com signature: "Tel 305 555 0100"' }]).length !== 1) missed.push("--records: a value found only in the prefix");
  if (missed.length) { console.error(`${LABEL} --selftest FAILED — not caught: ${missed.join("; ")}`); return 1; }
  console.log(`${LABEL} --selftest OK — ${plants.length + 3} plants caught`);
  return 0;
}
export function main(argv = process.argv.slice(2)) {
  if (argv.includes("--selftest")) return selfTest();
  const f = all(load());
  const ri = argv.indexOf("--records");
  let n = null;
  if (ri >= 0) { const recs = JSON.parse(fs.readFileSync(argv[ri + 1], "utf8")); n = recs.length; f.push(...checkRecords(recs)); }
  if (f.length) { console.error(`${LABEL}: FAIL\n  - ${f.join("\n  - ")}`); return 1; }
  console.log(`${LABEL}: PASS — every mail-fill value is printed in its quoted evidence (route schema + extractor)${n === null ? "" : `; ${n} records checked`}`);
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main());
