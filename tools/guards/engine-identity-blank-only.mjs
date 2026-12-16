#!/usr/bin/env node
/**
 * engine-identity-blank-only (ROUND 152.3) — run by apps/backend/src/perfume/research-engine.test.ts; registered in docs/law/LAW.json.
 *
 * The perfume research engine has a login of its own (owner decision 12-14-2026, Option 1). This guard fails if a later change
 * widens what that login can do. It reads the migration, the routes and the engine's client; it opens no connection.
 *   1. perfume.is_research_engine() and is_engine_session() have no bypass arm.
 *   2. Every policy made for the engine is on one of five tables, and none is FOR DELETE or FOR ALL.
 *   3. The blank-only trigger names exactly the ten fields and the three blank values.
 *   4. No later migration adds an engine policy, or changes the engine's functions, outside this guard's sight.
 *   5. The engine's routes ask engineOnly(); the engine's service sends no DELETE and no statement to another perfume table.
 *   6. A research-engine session is confined by session-middleware.ts.
 *   7. The engine's client (engine_session.py) logs in with its own password and reads no browser cookie store, no service
 *      secret, and sets no bypass; nightly.py and run_engine.py hold no service-token path.
 * --self-test proves each check fails on a widened input.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "engine-identity-blank-only";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MIGRATION = "202617840900_perfume_research_engine_identity.sql";
const ENGINE_TABLES = ["research_candidates", "research_attempts", "contact_companies", "contact_people", "lead_events"];
const FIELDS = ["phone", "other_phones", "address", "city", "state", "zip", "country", "website", "facebook", "instagram"];
const stripSqlComments = (s) => s.replace(/--[^\n]*/g, "");
/** ROUND 162.3: the one later migration allowed to widen the engine, and exactly how far (checkGooglePlaceMigration). */
const GOOGLE_PLACE_MIGRATION = "202617850900_perfume_research_ledger_google_place.sql";
const GOOGLE_FIELDS = ["google_place_id", "maps_uri", "google_business_status", "google_fetched_at"];
const HISTORY_ACTIONS = ["engine_filled_blank", "engine_added_person", "engine_google_place_closed"];
/** ROUND 168.3: company relations — the engine reads and PROPOSES only (status 'proposed', proposed_by 'engine'); it never links. */
const RELATIONS_MIGRATION = "202617860900_perfume_company_relations.sql";
/** ROUND 175.1: two names per company — the blank-only trigger grows by legal_name and legal_name_source only (never name). */
const LEGAL_NAME_MIGRATION = "202617880000_perfume_company_legal_name.sql";
const LEGAL_FIELDS = ["legal_name", "legal_name_source"];
/** ROUND 175.2: the engine may set name ONLY from an email to the verified legal name on file; the field list is unchanged. */
const EMAIL_NAME_MIGRATION = "202617890000_perfume_email_named_company_takes_name.sql";
/** ROUND 176.1: the contact code — the list gains contact_code / contact_code_band (blank only; frozen for everyone); the name arm stays. */
const CONTACT_CODE_MIGRATION = "202617900000_perfume_contact_code.sql";
const CODE_FIELDS = ["contact_code", "contact_code_band"];

export function checkMigration(sqlRaw) {
  const sql = stripSqlComments(sqlRaw); const bad = [];
  for (const fn of ["is_research_engine", "is_engine_session"]) {
    const body = sql.match(new RegExp(`FUNCTION perfume\\.${fn}\\(\\)[\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$`))?.[1];
    if (!body) bad.push(`perfume.${fn}() is not defined`);
    else if (/bypass/i.test(body)) bad.push(`perfume.${fn}() has a bypass arm`);
  }
  const policies = [...sql.matchAll(/CREATE POLICY (\w+) ON perfume\.(\w+)\s+FOR (\w+)([\s\S]*?);/g)].map((m) => ({ name: m[1], table: m[2], cmd: m[3].toUpperCase(), body: m[4] }));
  const engine = policies.filter((p) => /is_research_engine/.test(p.body));
  if (engine.length < 8) bad.push(`expected the engine's 8+ policies, found ${engine.length}`);
  for (const p of engine) {
    if (!ENGINE_TABLES.includes(p.table)) bad.push(`engine policy ${p.name} is on perfume.${p.table}, a table the engine must not reach`);
    if (p.cmd === "DELETE" || p.cmd === "ALL") bad.push(`engine policy ${p.name} is FOR ${p.cmd}`);
  }
  if (engine.some((p) => p.table === "contact_people" && p.cmd === "UPDATE")) bad.push("the engine may not update a person");
  if (engine.some((p) => p.table === "lead_events" && p.cmd !== "INSERT")) bad.push("the engine may only insert history");
  if (engine.some((p) => p.table === "research_attempts" && p.cmd !== "INSERT")) bad.push("the engine may only insert attempts");
  const ins = engine.find((p) => p.table === "research_candidates" && p.cmd === "INSERT");
  if (!ins || !/found_by = 'engine'/.test(ins.body)) bad.push("the candidate insert policy must require found_by = 'engine'");
  const upd = engine.find((p) => p.table === "research_candidates" && p.cmd === "UPDATE");
  if (!upd || !/decision = 'queued'/.test(upd.body) || !/decided_by = 'engine'/.test(upd.body)) bad.push("the candidate decide policy must be own queued rows, decided_by = 'engine'");
  const trig = sql.match(/FUNCTION perfume\.engine_company_blank_only\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
  const list = trig.match(/k NOT IN \(([^)]*)\)/)?.[1]?.split(",").map((s) => s.trim().replace(/'/g, "")) ?? [];
  if (list.slice().sort().join() !== FIELDS.slice().sort().join()) bad.push(`the blank-only trigger must name exactly ${FIELDS.join(", ")} (found: ${list.join(", ") || "none"})`);
  if (!/'not verified'/.test(trig) || !/btrim\(ov #>> '\{\}'\) = ''/.test(trig) || !/jsonb_typeof\(ov\) = 'null'/.test(trig)) bad.push("the blank-only trigger must accept only NULL, empty or 'Not verified' as the old value");
  if (!/IF NOT perfume\.is_engine_session\(\) THEN RETURN NEW/.test(trig)) bad.push("the blank-only trigger must hold every engine session");
  if (!/CREATE TRIGGER zz_engine_company_blank_only BEFORE UPDATE ON perfume\.contact_companies/.test(sql)) bad.push("the blank-only trigger is not attached to perfume.contact_companies");
  if (!/CREATE TRIGGER zz_engine_person_add_only BEFORE INSERT OR UPDATE ON perfume\.contact_people/.test(sql)) bad.push("the person add-only trigger is not attached");
  if (/GRANT[^;]*\bDELETE\b/i.test(sql)) bad.push("the migration grants DELETE");
  return bad;
}

/** A later migration may not add an engine policy or redefine the engine's functions: such a change belongs in this guard first. */
export function checkOtherMigration(name, sqlRaw) {
  const sql = stripSqlComments(sqlRaw); const bad = [];
  if (/CREATE POLICY[\s\S]*?is_research_engine[\s\S]*?;/.test(sql) && /CREATE POLICY[^;]*is_research_engine/.test(sql)) bad.push(`${name} adds a policy for the research engine`);
  if (/FUNCTION perfume\.(is_research_engine|is_engine_session|engine_company_blank_only|engine_person_add_only)\(/.test(sql)) bad.push(`${name} redefines one of the engine's functions`);
  if (/DROP TRIGGER[^;]*zz_engine_/.test(sql)) bad.push(`${name} drops one of the engine's triggers`);
  return bad;
}

/** ROUND 162.3: the trigger list grows by the four Google fields only (still blank-only), and history gains one action. Nothing else. */
export function checkGooglePlaceMigration(sqlRaw) {
  const sql = stripSqlComments(sqlRaw); const bad = [];
  if (/bypass/i.test(sql)) bad.push(`${GOOGLE_PLACE_MIGRATION} mentions a bypass`);
  if (/GRANT[^;]*\bDELETE\b/i.test(sql)) bad.push(`${GOOGLE_PLACE_MIGRATION} grants DELETE`);
  if (/DROP TRIGGER[^;]*zz_engine_/.test(sql)) bad.push(`${GOOGLE_PLACE_MIGRATION} drops one of the engine's triggers`);
  if (/FUNCTION perfume\.(is_research_engine|is_engine_session|engine_person_add_only)\(/.test(sql)) bad.push(`${GOOGLE_PLACE_MIGRATION} redefines an engine function other than the blank-only trigger`);
  const policies = [...sql.matchAll(/CREATE POLICY (\w+) ON perfume\.(\w+)\s+FOR (\w+)([\s\S]*?);/g)].map((m) => ({ name: m[1], table: m[2], cmd: m[3].toUpperCase(), body: m[4] }));
  for (const p of policies) {
    if (p.name !== "lead_events_engine_insert" || p.table !== "lead_events" || p.cmd !== "INSERT") { bad.push(`${GOOGLE_PLACE_MIGRATION} adds policy ${p.name} on perfume.${p.table} FOR ${p.cmd}`); continue; }
    if (!/created_by = identity\.current_user_id\(\)/.test(p.body)) bad.push(`${GOOGLE_PLACE_MIGRATION}: the history policy no longer ties created_by to the engine`);
    const acts = p.body.match(/action IN \(([^)]*)\)/)?.[1]?.split(",").map((x) => x.trim().replace(/'/g, "")) ?? [];
    if (acts.slice().sort().join() !== HISTORY_ACTIONS.slice().sort().join()) bad.push(`${GOOGLE_PLACE_MIGRATION}: history actions must be exactly ${HISTORY_ACTIONS.join(", ")} (found: ${acts.join(", ")})`);
  }
  const trig = sql.match(/FUNCTION perfume\.engine_company_blank_only\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1];
  if (trig) {
    const list = trig.match(/k NOT IN \(([^)]*)\)/)?.[1]?.split(",").map((x) => x.trim().replace(/'/g, "")) ?? [];
    const want = [...FIELDS, ...GOOGLE_FIELDS];
    if (list.slice().sort().join() !== want.slice().sort().join()) bad.push(`${GOOGLE_PLACE_MIGRATION}: the blank-only trigger must name exactly ${want.join(", ")} (found: ${list.join(", ")})`);
    if (!/'not verified'/.test(trig) || !/btrim\(ov #>> '\{\}'\) = ''/.test(trig) || !/jsonb_typeof\(ov\) = 'null'/.test(trig)) bad.push(`${GOOGLE_PLACE_MIGRATION}: the blank-only trigger must accept only NULL, empty or 'Not verified'`);
    if (!/IF NOT perfume\.is_engine_session\(\) THEN RETURN NEW/.test(trig)) bad.push(`${GOOGLE_PLACE_MIGRATION}: the blank-only trigger must hold every engine session`);
  }
  return bad;
}

/** ROUND 175.1: the trigger list is exactly the earlier list + legal_name, legal_name_source (still blank-only); no policy, no grant of
 *  DELETE, no other engine function, no trigger dropped, never the trade name (name). */
export function checkLegalNameMigration(sqlRaw, extra = []) {
  const sql = stripSqlComments(sqlRaw); const bad = [];
  if (/bypass/i.test(sql)) bad.push(`${LEGAL_NAME_MIGRATION} mentions a bypass`);
  if (/GRANT[^;]*\bDELETE\b/i.test(sql)) bad.push(`${LEGAL_NAME_MIGRATION} grants DELETE`);
  if (/DROP TRIGGER[^;]*zz_engine_/.test(sql)) bad.push(`${LEGAL_NAME_MIGRATION} drops one of the engine's triggers`);
  if (/CREATE POLICY/.test(sql)) bad.push(`${LEGAL_NAME_MIGRATION} adds a policy`);
  if (/FUNCTION perfume\.(is_research_engine|is_engine_session|engine_person_add_only)\(/.test(sql)) bad.push(`${LEGAL_NAME_MIGRATION} redefines an engine function other than the blank-only trigger`);
  const trig = sql.match(/FUNCTION perfume\.engine_company_blank_only\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1];
  if (!trig) bad.push(`${LEGAL_NAME_MIGRATION}: the blank-only trigger is not redefined (the engine could not fill the legal name)`);
  else {
    const list = trig.match(/k NOT IN \(([^)]*)\)/)?.[1]?.split(",").map((x) => x.trim().replace(/'/g, "")) ?? [];
    const want = [...FIELDS, ...GOOGLE_FIELDS, ...LEGAL_FIELDS, ...extra];
    if (list.slice().sort().join() !== want.slice().sort().join()) bad.push(`${LEGAL_NAME_MIGRATION}: the blank-only trigger must name exactly ${want.join(", ")} (found: ${list.join(", ")})`);
    if (list.includes("name")) bad.push(`${LEGAL_NAME_MIGRATION}: the engine may never write name (the owner's trade name)`);
    if (!/'not verified'/.test(trig) || !/btrim\(ov #>> '\{\}'\) = ''/.test(trig) || !/jsonb_typeof\(ov\) = 'null'/.test(trig)) bad.push(`${LEGAL_NAME_MIGRATION}: the blank-only trigger must accept only NULL, empty or 'Not verified' on file`);
    if (!/IF NOT perfume\.is_engine_session\(\) THEN RETURN NEW/.test(trig)) bad.push(`${LEGAL_NAME_MIGRATION}: the blank-only trigger must hold every engine session`);
  }
  return bad;
}

/** ROUND 175.2: the same trigger as 175.1 (field list, blank-only rule, every engine session) plus ONE name arm: old name an email,
 *  new name not an email, new name = the legal name on file, its source verified; anything else on name is refused. */
export function checkEmailNameMigration(sqlRaw, extra = [], label = EMAIL_NAME_MIGRATION) {
  const sql = stripSqlComments(sqlRaw);
  const bad = checkLegalNameMigration(sqlRaw, extra).map((x) => x.replace(LEGAL_NAME_MIGRATION, label));
  const trig = sql.match(/FUNCTION perfume\.engine_company_blank_only\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
  const arm = trig.match(/IF k = 'name' THEN([\s\S]*?)END IF;\s*RAISE EXCEPTION[\s\S]*?USING ERRCODE = '42501';\s*END IF;/)?.[1] ?? "";
  if (!arm) bad.push(`${label}: the name arm is missing or no longer refuses every other name change`);
  else {
    for (const [re, what] of [[/\(o ->> 'name'\) LIKE '%@%'/, "the old name must be an email"], [/\(n ->> 'name'\) NOT LIKE '%@%'/, "the new name must not be an email"],
      [/\(n ->> 'name'\) = \(n ->> 'legal_name'\)/, "the new name must be the legal name on file"],
      [/\(n ->> 'legal_name_source'\) IN \('own_site', 'registry', 'mail', 'owner'\)/, "the legal name must come from a verified source"]])
      if (!re.test(arm)) bad.push(`${label}: ${what}`);
    if (/\bOR\b/.test(arm)) bad.push(`${label}: the name arm has an OR (every condition must hold)`);
  }
  return bad;
}

export function checkRelationsMigration(sqlRaw) {
  const sql = stripSqlComments(sqlRaw); const bad = [];
  if (/bypass/i.test(sql)) bad.push(`${RELATIONS_MIGRATION} mentions a bypass`);
  if (/GRANT[^;]*\bDELETE\b/i.test(sql)) bad.push(`${RELATIONS_MIGRATION} grants DELETE`);
  if (/FUNCTION perfume\.(is_research_engine|is_engine_session|engine_company_blank_only|engine_person_add_only)\(/.test(sql)) bad.push(`${RELATIONS_MIGRATION} redefines an engine function`);
  const policies = [...sql.matchAll(/CREATE POLICY (\w+) ON perfume\.(\w+)\s+FOR (\w+)([\s\S]*?);/g)].map((m) => ({ name: m[1], table: m[2], cmd: m[3].toUpperCase(), body: m[4] }));
  for (const p of policies.filter((x) => /is_research_engine/.test(x.body))) {
    if (p.table !== "company_relations") { bad.push(`${RELATIONS_MIGRATION} adds engine policy ${p.name} on perfume.${p.table}`); continue; }
    if (p.cmd === "SELECT") continue;
    if (p.cmd !== "INSERT") { bad.push(`${RELATIONS_MIGRATION}: engine policy ${p.name} is FOR ${p.cmd} (the engine only proposes)`); continue; }
    if (!/status = 'proposed'/.test(p.body) || !/proposed_by = 'engine'/.test(p.body) || !/decided_by IS NULL/.test(p.body) || !/voided_at IS NULL/.test(p.body))
      bad.push(`${RELATIONS_MIGRATION}: the engine's insert must be a bare proposal (status 'proposed', proposed_by 'engine', undecided, not voided)`);
  }
  return bad;
}

export function checkBackend({ routes, service, ledgerRoutes, middleware, scope }) {
  const bad = [];
  for (const p of ["fill-blank", "add-person", "queued"]) {
    const block = routes.match(new RegExp(`research/engine/${p}"[\\s\\S]*?\\n  \\}\\);`))?.[0] ?? "";
    if (!/await engineOnly\(req, reply\)/.test(block)) bad.push(`route engine/${p} does not ask engineOnly()`);
  }
  for (const p of ["switch\", RL_OWNER", "credential"]) {
    const block = routes.match(new RegExp(`research/engine/${p}[\\s\\S]*?\\n  \\}\\);`))?.[0] ?? "";
    if (!/await ownerOnly\(req, reply\)/.test(block)) bad.push(`route engine/${p.split('"')[0]} is not owner-only`);
  }
  for (const [name, src] of [["research-engine.routes.ts", routes], ["research-engine.service.ts", service]]) {
    if (/withLuciaBypass|bypass_rls|requireServiceToken|SERVICE_TOKEN/.test(src)) bad.push(`${name} uses a bypass or a service secret`);
  }
  const statements = [...service.matchAll(/`([^`]*)`/g)].map((m) => m[1]).filter((s) => /\b(SELECT|INSERT|UPDATE|DELETE)\b/.test(s));
  for (const s of statements) {
    if (/\bDELETE\b/.test(s)) bad.push("research-engine.service.ts sends a DELETE");
    for (const t of s.match(/perfume\.[a-z_]+/g) ?? []) {
      if (![...ENGINE_TABLES, "engine_switch"].includes(t.slice(8))) bad.push(`research-engine.service.ts reaches ${t}`);
    }
  }
  if (!/lower\(btrim\(\$\{field\}\)\) = 'not verified'/.test(service)) bad.push("the fill-blank UPDATE must repeat the blank rule in its WHERE");
  if (!/action: "engine_filled_blank"/.test(service) || !/action: "engine_added_person"/.test(service)) bad.push("every engine write must leave a history row");
  if (!/found_by !== ENGINE_ACTOR \|\| r\.decision === "applied"/.test(ledgerRoutes)) bad.push("the ledger insert route must hold the engine to its own, not-applied rows");
  if (!/req\.user\?\.role === RESEARCH_ENGINE_ROLE && !engineSessionMayCall\(url\)/.test(middleware)) bad.push("session-middleware.ts does not confine a research-engine session");
  if (/perfume\/(?!research)/.test(scope.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, ""))) bad.push("engine-session-scope.ts allows a perfume path outside research");
  return bad;
}

export function checkClient({ session, nightly, runEngine }) {
  const bad = [];
  if (!/\/api\/v1\/auth\/office\/email-login/.test(session)) bad.push("engine_session.py must log in through the office password login");
  for (const [name, src] of [["engine_session.py", session], ["nightly.py", nightly], ["run_engine.py", runEngine]]) {
    if (/SERVICE_TOKEN|service_token|Bearer /.test(src)) bad.push(`${name} holds a service-secret path`);
    if (/bypass/i.test(src.replace(/no bypass|never a bypass|without a bypass/gi, ""))) bad.push(`${name} mentions a bypass`);
    if (/browser_cookie|cookies\.sqlite|Cookies\b.*Chrome|chrome.*Cookies|keychain.*Chrome Safe/i.test(src)) bad.push(`${name} reads a browser cookie store`);
  }
  return bad;
}

function selfTest() {
  const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
  const mig = read(`db/migrations/${MIGRATION}`);
  const cases = [
    ["a bypass arm", checkMigration(mig.replace("SELECT perfume.is_engine_session()\n       AND", "SELECT identity.is_lucia_bypass() OR perfume.is_engine_session()\n       AND"))],
    ["an eleventh field", checkMigration(mig.replace("'website', 'facebook', 'instagram') THEN", "'website', 'facebook', 'instagram', 'name') THEN"))],
    ["a DELETE policy", checkMigration(mig.replace("research_attempts FOR INSERT\n  WITH CHECK ((SELECT perfume.is_research_engine()));", "research_attempts FOR DELETE\n  USING ((SELECT perfume.is_research_engine()));"))],
    ["a policy on another table", checkMigration(mig + "\nCREATE POLICY x ON perfume.mail_sends FOR SELECT USING ((SELECT perfume.is_research_engine()));")],
    ["162.3 migration: a field beyond the Google four", checkGooglePlaceMigration(read(`db/migrations/${GOOGLE_PLACE_MIGRATION}`).replace("'google_fetched_at') THEN", "'google_fetched_at', 'name') THEN"))],
    ["162.3 migration: a history action beyond the note", checkGooglePlaceMigration(read(`db/migrations/${GOOGLE_PLACE_MIGRATION}`).replace("'engine_google_place_closed')", "'engine_google_place_closed', 'company_archived')"))],
    ["168.3 migration: the engine links instead of proposing", checkRelationsMigration(read(`db/migrations/${RELATIONS_MIGRATION}`).replace("AND status = 'proposed' AND proposed_by = 'engine'", "AND proposed_by = 'engine'"))],
    ["168.3 migration: an engine UPDATE on relations", checkRelationsMigration(read(`db/migrations/${RELATIONS_MIGRATION}`) + "\nCREATE POLICY x ON perfume.company_relations FOR UPDATE USING ((SELECT perfume.is_research_engine()));")],
    ["175.1 migration: the engine may write the trade name", checkLegalNameMigration(read(`db/migrations/${LEGAL_NAME_MIGRATION}`).replace("'legal_name', 'legal_name_source') THEN", "'legal_name', 'legal_name_source', 'name') THEN"))],
    ["175.1 migration: a policy for the engine", checkLegalNameMigration(read(`db/migrations/${LEGAL_NAME_MIGRATION}`) + "\nCREATE POLICY z ON perfume.contact_companies FOR UPDATE USING ((SELECT perfume.is_research_engine()));")],
    ["175.1 migration: the legal name no longer blank-only", checkLegalNameMigration(read(`db/migrations/${LEGAL_NAME_MIGRATION}`).replace("lower(btrim(ov #>> '{}')) = 'not verified'", "true"))],
    ["175.2 migration: name from any old name", checkEmailNameMigration(read(`db/migrations/${EMAIL_NAME_MIGRATION}`).replace("IF (o ->> 'name') LIKE '%@%' AND", "IF"))],
    ["175.2 migration: name to anything, not the legal name", checkEmailNameMigration(read(`db/migrations/${EMAIL_NAME_MIGRATION}`).replace("AND (n ->> 'name') = (n ->> 'legal_name')", ""))],
    ["175.2 migration: an OR in the name arm", checkEmailNameMigration(read(`db/migrations/${EMAIL_NAME_MIGRATION}`).replace("AND (n ->> 'legal_name_source') IN", "OR (n ->> 'legal_name_source') IN"))],
    ["175.2 migration: other name changes no longer refused", checkEmailNameMigration(read(`db/migrations/${EMAIL_NAME_MIGRATION}`).replace("RAISE EXCEPTION 'research engine: name is the owner''s trade name; only a name that is an email takes the verified legal name' USING ERRCODE = '42501';", ""))],
    ["175.2 migration: name in the blank-only list", checkEmailNameMigration(read(`db/migrations/${EMAIL_NAME_MIGRATION}`).replace("'legal_name', 'legal_name_source') THEN", "'legal_name', 'legal_name_source', 'name') THEN"))],
    ["176.1 migration: the engine may write the trade name", checkEmailNameMigration(read(`db/migrations/${CONTACT_CODE_MIGRATION}`).replace("'contact_code', 'contact_code_band') THEN", "'contact_code', 'contact_code_band', 'name') THEN"), CODE_FIELDS, CONTACT_CODE_MIGRATION)],
    ["176.1 migration: the name arm loosened", checkEmailNameMigration(read(`db/migrations/${CONTACT_CODE_MIGRATION}`).replace("AND (n ->> 'name') = (n ->> 'legal_name')", ""), CODE_FIELDS, CONTACT_CODE_MIGRATION)],
    ["a later migration's policy", checkOtherMigration("later.sql", "CREATE POLICY y ON perfume.items FOR SELECT USING (perfume.is_research_engine());")],
    ["a service DELETE", checkBackend({ routes: read("apps/backend/src/perfume/research-engine.routes.ts"), service: read("apps/backend/src/perfume/research-engine.service.ts") + "\nconst q = `DELETE FROM perfume.contact_people WHERE id = $1`;",
      ledgerRoutes: read("apps/backend/src/perfume/research-ledger.routes.ts"), middleware: read("apps/backend/src/auth/session-middleware.ts"), scope: read("apps/backend/src/auth/engine-session-scope.ts") })],
    ["a service token in the client", checkClient({ session: read("scripts/perfume-research/engine_session.py") + "\nSERVICE_TOKEN_SECRET", nightly: "", runEngine: "" })],
  ];
  const missed = cases.filter(([, bad]) => bad.length === 0).map(([n]) => n);
  if (missed.length) { console.error(`${LABEL} SELF-TEST FAILED — not caught: ${missed.join("; ")}`); process.exit(1); }
  console.log(`${LABEL} self-test OK — ${cases.length} widened inputs each refused`);
}

function main() {
  const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
  if (process.argv.includes("--self-test")) return selfTest();
  const bad = [...checkMigration(read(`db/migrations/${MIGRATION}`))];
  for (const f of readdirSync(path.join(ROOT, "db/migrations")).filter((f) => f.endsWith(".sql") && f !== MIGRATION)) {
    const sql = read(`db/migrations/${f}`);
    if (f === GOOGLE_PLACE_MIGRATION) bad.push(...checkGooglePlaceMigration(sql));
    else if (f === RELATIONS_MIGRATION) bad.push(...checkRelationsMigration(sql));
    else if (f === LEGAL_NAME_MIGRATION) bad.push(...checkLegalNameMigration(sql));
    else if (f === EMAIL_NAME_MIGRATION) bad.push(...checkEmailNameMigration(sql));
    else if (f === CONTACT_CODE_MIGRATION) bad.push(...checkEmailNameMigration(sql, CODE_FIELDS, CONTACT_CODE_MIGRATION));
    else if (/engine/.test(sql)) bad.push(...checkOtherMigration(f, sql));
  }
  bad.push(...checkBackend({ routes: read("apps/backend/src/perfume/research-engine.routes.ts"), service: read("apps/backend/src/perfume/research-engine.service.ts"),
    ledgerRoutes: read("apps/backend/src/perfume/research-ledger.routes.ts"), middleware: read("apps/backend/src/auth/session-middleware.ts"), scope: read("apps/backend/src/auth/engine-session-scope.ts") }));
  bad.push(...checkClient({ session: read("scripts/perfume-research/engine_session.py"), nightly: read("scripts/perfume-research/nightly.py"), runEngine: read("scripts/perfume-research/run_engine.py") }));
  if (bad.length) { console.error(`${LABEL} FAILED — ${bad.length} problem(s):\n` + bad.map((b) => `  - ${b}`).join("\n")); process.exit(1); }
  console.log(`${LABEL} OK — the engine's login: 5 tables, no DELETE, blank-only trigger on ${FIELDS.length} fields, no bypass, session confined`);
}
main();
