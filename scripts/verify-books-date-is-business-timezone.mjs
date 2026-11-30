#!/usr/bin/env node
// verify-books-date-is-business-timezone — an accounting / ScentsX "as of" date taken from an event timestamp (applied_at,
// unapplied_at, voided_at, paid_at, payment_cleared_at, refunded_at) is the company's BUSINESS date (America/Chicago,
// lib/company-business-date.ts), never the UTC date and never a bare ::date cast (the server session runs in UTC).
// Root defect 2026-11-29: a payment voided at 22:00 CT still relieved the invoice on that day's aging until midnight CT.
// Also checks the latest migration defining accounting.invoice_applied_cents_as_of / journal_entry_live_as_of.
import fs from "node:fs";
import path from "node:path";

const ROOTS = ["apps/backend/src/accounting", "apps/backend/src/scentsx", "apps/backend/src/perfume"];
const COLS = "applied_at|unapplied_at|voided_at|paid_at|payment_cleared_at|refunded_at";
const BAD = [
  new RegExp(`\\b(?:${COLS})\\s+AT TIME ZONE 'UTC'\\)::date`),
  new RegExp(`(?:\\b[a-z_]+|\\$\\{[a-z_]+\\})\\.(?:${COLS})::date\\b`),
];

export function scanText(text) {
  const hits = [];
  text.split("\n").forEach((line, i) => { if (BAD.some((re) => re.test(line))) hits.push(i + 1); });
  return hits;
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "__tests__") walk(p, out); }
    else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

function latestDef(fn) {
  const dir = "db/migrations";
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  let last = null;
  for (const f of files) {
    const t = fs.readFileSync(path.join(dir, f), "utf8");
    if (new RegExp(`CREATE OR REPLACE FUNCTION accounting\\.${fn}\\(`).test(t)) last = { f, t };
  }
  return last;
}

if (process.argv.includes("--selftest")) {
  const cases = [
    ["AND (p.voided_at AT TIME ZONE 'UTC')::date > $2::date", 1],
    ["AND (p.voided_at IS NULL OR p.voided_at::date > $2::date)", 1],
    ["AND (${a}.voided_at IS NULL OR ${a}.voided_at::date > $2::date)", 1],
    ["AND (p.voided_at AT TIME ZONE 'America/Chicago')::date > $2::date", 0],
    ["SELECT payment_date::date FROM x", 0],
  ];
  let bad = 0;
  for (const [t, n] of cases) if (scanText(t).length !== n) { console.error(`selftest FAIL: ${t}`); bad++; }
  if (bad) process.exit(1);
  console.log(`verify-books-date-is-business-timezone selftest OK (${cases.length} cases)`);
  process.exit(0);
}

const violations = [];
for (const root of ROOTS) for (const f of walk(root)) for (const ln of scanText(fs.readFileSync(f, "utf8"))) violations.push(`${f}:${ln}`);
for (const fn of ["invoice_applied_cents_as_of", "journal_entry_live_as_of"]) {
  const d = latestDef(fn);
  if (!d) { violations.push(`db/migrations: no definition of accounting.${fn}`); continue; }
  const body = d.t.slice(d.t.search(new RegExp(`FUNCTION accounting\\.${fn}\\(`)));
  const end = body.indexOf("$function$;");
  if (/AT TIME ZONE 'UTC'\)::date/.test(end > 0 ? body.slice(0, end) : body)) violations.push(`db/migrations/${d.f}: accounting.${fn} takes a UTC date`);
}
if (violations.length) {
  console.error(`verify-books-date-is-business-timezone FAIL — ${violations.length} books date(s) taken in UTC, use (x AT TIME ZONE 'America/Chicago')::date:`);
  for (const v of violations) console.error(`  ${v}`);
  process.exit(1);
}
console.log("verify-books-date-is-business-timezone OK — every accounting / ScentsX as-of date is the business date (America/Chicago)");
