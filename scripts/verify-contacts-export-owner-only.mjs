#!/usr/bin/env node
/**
 * ROUND 141.1 — the bulk contacts reads are owner-only.
 * GET /api/v1/perfume/contacts/companies/export returns every live company (phones, addresses, emails) 2,000 at a time and
 * GET /api/v1/perfume/contacts/completeness counts them. Reached without the owner check, either would hand the whole
 * contact book to any signed-in user. This guard fails when either route:
 *   - is not registered in contacts.routes.ts, or is registered anywhere else;
 *   - does not begin with `const uid = await ownerOnly(req, reply); if (!uid) return;`;
 *   - reads outside withCurrentUser(uid, …) (which is what makes row security apply), or names a bypass;
 * or when ownerOnly itself loses requireAuth, the Owner role test or the desk grant.
 */
import fs from "node:fs";
import path from "node:path";

const LABEL = "verify-contacts-export-owner-only";
const ROUTES = "apps/backend/src/perfume/contacts.routes.ts";
const SERVICE = "apps/backend/src/perfume/contacts-export.service.ts";
const PATHS = ["/api/v1/perfume/contacts/companies/export", "/api/v1/perfume/contacts/completeness"];

/** @param {string} routes @param {string} service @param {Array<{file: string, text: string}>} others */
export function check(routes, service, others = []) {
  const f = [];
  const owner = /async function ownerOnly\(req: FastifyRequest, reply: FastifyReply\): Promise<string \| null> \{([\s\S]*?)\n\}/.exec(routes)?.[1] ?? "";
  if (!owner) f.push(`${ROUTES}: ownerOnly is missing`);
  else {
    if (!/if \(!requireAuth\(req, reply\)\) return null;/.test(owner)) f.push(`${ROUTES}: ownerOnly no longer requires a signed-in user`);
    if (!/req\.user\?\.role \?\? ""\) !== "Owner"\) \{ void reply\.code\(403\)/.test(owner)) f.push(`${ROUTES}: ownerOnly no longer refuses a non-Owner role with 403`);
    if (!/if \(!\(await deskAllowed\(uid\)\)\) \{ void reply\.code\(403\)/.test(owner)) f.push(`${ROUTES}: ownerOnly no longer checks the perfume desk grant`);
  }
  for (const p of PATHS) {
    const at = routes.indexOf(`app.get("${p}"`);
    if (at < 0) { f.push(`${ROUTES}: GET ${p} is not registered`); continue; }
    if (routes.indexOf(`"${p}"`, at + 10) >= 0) f.push(`${ROUTES}: ${p} is registered more than once`);
    const end = routes.indexOf("\n  });", at);
    const body = routes.slice(at, end < 0 ? at + 1200 : end);
    const handler = body.slice(body.indexOf("=> {") + 4).trimStart();
    if (!handler.startsWith("const uid = await ownerOnly(req, reply); if (!uid) return;")) f.push(`${ROUTES}: GET ${p} does not begin with the owner check`);
    if (!/withCurrentUser\(uid, \(c\) => (?:exportCompanies|contactsCompleteness)\(c, q\.data\)\)/.test(body)) f.push(`${ROUTES}: GET ${p} does not read inside withCurrentUser(uid, …)`);
    if (/withLuciaBypass|bypass_rls|pool\.query|getPool\(/.test(body)) f.push(`${ROUTES}: GET ${p} names a row-security bypass or a raw pool`);
  }
  if (/bypass_rls|withLuciaBypass|SET\s+(?:LOCAL\s+)?ROLE|\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+perfume\./i.test(service)) f.push(`${SERVICE}: must stay read-only and never name a row-security bypass`);
  for (const o of others) for (const p of PATHS) if (o.text.includes(`"${p}"`)) f.push(`${o.file}: registers ${p} outside ${ROUTES}`);
  return f;
}

function otherRouteFiles() {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.routes\.ts$/.test(e.name) && p !== ROUTES) out.push({ file: p, text: fs.readFileSync(p, "utf8") }); } };
  walk("apps/backend/src");
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const routes = fs.readFileSync(ROUTES, "utf8"); const service = fs.readFileSync(SERVICE, "utf8");
  const findings = check(routes, service, otherRouteFiles());
  if (findings.length) { console.error(`${LABEL}: FAIL`); for (const x of findings) console.error(`  - ${x}`); process.exit(1); }
  const guardLine = "const uid = await ownerOnly(req, reply); if (!uid) return;\n    const q = exportQuery";
  const cases = [
    ["export without the owner check", routes.replace(guardLine, "const uid = req.user!.uuid;\n    const q = exportQuery"), service, []],
    ["completeness without the owner check", routes.replace("const uid = await ownerOnly(req, reply); if (!uid) return;\n    const q = completenessQuery", "const uid = req.user!.uuid;\n    const q = completenessQuery"), service, []],
    ["owner role test removed", routes.replace('if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }', ""), service, []],
    ["bypass in the service", routes, `${service}\nawait c.query("SET LOCAL app.bypass_rls = 'lucia'");`, []],
    ["second registration elsewhere", routes, service, [{ file: "x.routes.ts", text: 'app.get("/api/v1/perfume/contacts/completeness", h)' }]],
    ["route removed", routes.replace('app.get("/api/v1/perfume/contacts/companies/export"', 'app.get("/api/v1/perfume/contacts/companies/export-off"'), service, []],
  ];
  const missed = cases.filter(([, r, s, o]) => check(r, s, o).length === 0).map(([n]) => n);
  if (missed.length) { console.error(`${LABEL}: SELF-TEST FAIL — not caught: ${missed.join(", ")}`); process.exit(1); }
  console.log(`${LABEL}: PASS — export and completeness are owner-only and read inside row security (6 tampering cases caught by the self-test)`);
}
