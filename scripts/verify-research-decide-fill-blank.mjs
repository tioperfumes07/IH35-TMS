#!/usr/bin/env node
/**
 * ROUND 136.1 (Contact Match Engine PR-D) — applying a research value to a company is FILL-BLANK ONLY.
 * The owner's "Needs your eye" queue writes a found value into a company field. If that path could write over a value
 * already on file without the owner saying so, a good phone or address would be replaced silently — the loss the ledger
 * exists to stop. This guard reads the ledger service and fails when:
 *   - mayWriteField is not exactly "blank, or overwrite === true";
 *   - decideQueueCandidate calls updateCompanyDetails without the mayWriteField refusal in front of it;
 *   - the service calls updateCompanyDetails anywhere else, or writes perfume.contact_companies itself;
 *   - the route no longer answers a filled field with 409 and the value on file.
 */
import fs from "node:fs";

const LABEL = "verify-research-decide-fill-blank";
const SERVICE = "apps/backend/src/perfume/research-ledger.service.ts";
const ROUTES = "apps/backend/src/perfume/research-ledger.routes.ts";

/** @param {string} service @param {string} routes */
export function check(service, routes) {
  const f = [];
  const rule = /export function mayWriteField\(onFile: unknown, overwrite: boolean \| undefined\): boolean \{\s*return isBlank\(onFile\) \|\| overwrite === true;\s*\}/.test(service);
  if (!rule) f.push(`${SERVICE}: mayWriteField must be exactly "isBlank(onFile) || overwrite === true"`);
  if (!/const isBlank = \(v: unknown\): boolean => v == null \|\| String\(v\)\.trim\(\) === "";/.test(service)) f.push(`${SERVICE}: isBlank must treat only null / empty text as blank`);
  const start = service.indexOf("export async function decideQueueCandidate(");
  if (start < 0) f.push(`${SERVICE}: decideQueueCandidate is missing`);
  const body = start < 0 ? "" : service.slice(start);
  const writes = [...service.matchAll(/\bupdateCompanyDetails\(/g)].map((m) => m.index ?? 0);
  if (writes.length !== 1) f.push(`${SERVICE}: updateCompanyDetails must be called exactly once (found ${writes.length})`);
  else if (start >= 0 && writes[0] < start) f.push(`${SERVICE}: updateCompanyDetails is called outside decideQueueCandidate`);
  const refusal = body.search(/if \(!mayWriteField\(onFile, body\.overwrite\)\) throw new QueueDecideError\("field_not_blank"/);
  const write = body.indexOf("updateCompanyDetails(");
  if (refusal < 0) f.push(`${SERVICE}: decideQueueCandidate does not refuse a filled field (mayWriteField → field_not_blank)`);
  else if (write >= 0 && write < refusal) f.push(`${SERVICE}: decideQueueCandidate writes the company before the fill-blank check`);
  if (/(?:UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+perfume\.contact_companies/i.test(service)) f.push(`${SERVICE}: writes perfume.contact_companies directly (must go through updateCompanyDetails)`);
  if (/(?:UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+perfume\.contact_companies/i.test(routes)) f.push(`${ROUTES}: writes perfume.contact_companies directly`);
  if (/updateCompanyDetails\(/.test(routes)) f.push(`${ROUTES}: the route must not write the company itself`);
  if (!/e\.code === "field_not_blank" \|\| e\.code === "bad_state" \? 409/.test(routes) || !/on_file: e\.on_file/.test(routes)) f.push(`${ROUTES}: a filled field must answer 409 with the value on file`);
  return f;
}

function selfTest() {
  const service = fs.readFileSync(SERVICE, "utf8"); const routes = fs.readFileSync(ROUTES, "utf8");
  const cases = [
    ["rule loosened", service.replace("return isBlank(onFile) || overwrite === true;", "return true;"), routes],
    ["refusal removed", service.replace(/if \(!mayWriteField\(onFile, body\.overwrite\)\) throw new QueueDecideError\("field_not_blank"[^\n]*\n/, ""), routes],
    ["direct company write", `${service}\nawait c.query(\`UPDATE perfume.contact_companies SET phone = $2 WHERE id = $1\`);`, routes],
    ["second write path", `${service}\nexport const x = (c, u, i, d) => updateCompanyDetails(c, u, i, d);`, routes],
    ["409 removed", service, routes.replace('e.code === "field_not_blank" || e.code === "bad_state" ? 409', 'e.code === "bad_state" ? 409')],
  ];
  const missed = cases.filter(([, s, r]) => check(s, r).length === 0).map(([n]) => n);
  if (missed.length) { console.error(`${LABEL}: SELF-TEST FAIL — not caught: ${missed.join(", ")}`); process.exit(1); }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const findings = check(fs.readFileSync(SERVICE, "utf8"), fs.readFileSync(ROUTES, "utf8"));
  if (findings.length) { console.error(`${LABEL}: FAIL`); for (const x of findings) console.error(`  - ${x}`); process.exit(1); }
  selfTest();
  console.log(`${LABEL}: PASS — research values are applied fill-blank only (5 tampering cases caught by the self-test)`);
}
