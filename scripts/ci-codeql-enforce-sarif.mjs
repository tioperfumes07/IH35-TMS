#!/usr/bin/env node
// Enforce CodeQL findings from the SARIF on disk, because the Security-tab upload is unavailable.
//
// WHY: publishing SARIF is a GitHub Advanced Security feature. GHAS is free on public repositories
// and licensed on private ones, so when this repo went private on 2026-08-06 the upload began
// returning 403 "Code scanning is not enabled for this repository" and failed the job — while the
// scan itself was perfectly healthy (4,639 TS + 4,242 JS files analysed, zero findings).
//
// Losing the upload must not mean losing the CHECK. `continue-on-error` would have produced a green
// badge that verified nothing, which is exactly the fake-green this repo's rules forbid. Instead the
// analysis still runs in full and this reads its output directly, failing the build on real findings.
//
// Fails on results whose effective severity is error (CodeQL's default failure bar, matching what
// code-scanning would surface as an alert). Warnings and notes are printed, not fatal.
//
// SUPPRESSIONS (CI-F03b, 2026-08-06): SARIF carries a standard `result.suppressions` array, which is
// how CodeQL represents an in-source `// codeql[rule-id]` comment. This script used to ignore it and
// count every result, which meant the repo had NO supported way to mark a false positive — the only
// way to clear one was to change the flagged code. That is a dangerous incentive when the finding sits
// on a security control: js/user-controlled-bypass fires on the OAuth callback's
// `parsedState.state !== storedState`, which IS the CSRF check, and "fixing" it would break login.
// Suppressed results are now honoured AND PRINTED — never silently dropped — so a suppression is an
// auditable statement in the log rather than an invisible hole.
//
// --selftest proves it can go red: a synthetic SARIF with one error-level result must exit 1, and the
// same file with that result removed must exit 0.

import fs from "node:fs";
import path from "node:path";

const LABEL = "ci-codeql-enforce-sarif";

/**
 * REVIEWED FALSE POSITIVES (LEAD 2026-11-30, owner 13:08 CT "i follow your best recomendation … no patched system").
 * Before this, an in-source `// codeql[rule-id]` comment was the documented way to mark a false positive, but it never took effect:
 * the CodeQL CLI only writes SARIF `suppressions` when an alert-suppression query runs, and none did, so every justified comment
 * was silently ignored (0 suppressed in every run). It was also too loose: ANY accepted suppression cleared ANY finding.
 *
 * A finding is now cleared only when ALL of these hold:
 *   1. it is listed in scripts/ci-codeql-reviewed-false-positives.json — file + rule, with the reason, what the code actually
 *      handles, and who approved it (reviewable in a diff; the register can only be changed by a PR);
 *   2. the source line the finding points at, or the line directly above it, carries `codeql[<rule-id>]` followed by a written
 *      reason of at least 30 characters — so the justification sits next to the code a reader is looking at;
 *   3. at most `max` findings of that rule in that file are cleared (default 1) — a NEW finding of the same rule elsewhere in the
 *      same file is never hidden by an old review.
 * SARIF-native `suppressions` count only through the same register (an unregistered / rejected / external one clears nothing).
 * Every cleared finding is PRINTED with its reason — never silent.
 */
const registerPath = () => process.env.CODEQL_REVIEWED_REGISTER || path.join(path.dirname(process.argv[1]), "ci-codeql-reviewed-false-positives.json");
const sourceRoot = () => process.env.CODEQL_SOURCE_ROOT || process.cwd();
function loadRegister() {
  const REGISTER_PATH = registerPath();
  if (!fs.existsSync(REGISTER_PATH)) return [];
  const entries = JSON.parse(fs.readFileSync(REGISTER_PATH, "utf8")).entries || [];
  for (const e of entries) {
    for (const k of ["file", "rule", "reason", "approved_by"]) {
      if (typeof e[k] !== "string" || e[k].trim().length === 0) throw new Error(`${REGISTER_PATH}: entry missing "${k}": ${JSON.stringify(e)}`);
    }
    if (e.reason.trim().length < 30) throw new Error(`${REGISTER_PATH}: reason under 30 characters for ${e.file} ${e.rule}`);
  }
  return entries;
}
const sourceCache = new Map();
function sourceLines(file) {
  if (!sourceCache.has(file)) {
    const abs = path.join(sourceRoot(), file);
    sourceCache.set(file, fs.existsSync(abs) ? fs.readFileSync(abs, "utf8").split("\n") : null);
  }
  return sourceCache.get(file);
}
function markerReason(file, line, ruleId) {
  const lines = sourceLines(file);
  if (!lines || !line) return null;
  const tag = `codeql[${ruleId}]`;
  for (const text of [lines[line - 1], lines[line - 2]]) {
    if (typeof text !== "string") continue;
    const at = text.indexOf(tag);
    if (at < 0) continue;
    const reason = text.slice(at + tag.length).replace(/^[\s—–:-]+/, "").replace(/\*\/\s*}?\s*$/, "").trim();
    if (reason.length >= 30) return reason;
  }
  return null;
}
function nativeSuppressionAccepted(result) {
  const list = Array.isArray(result.suppressions) ? result.suppressions : [];
  return list.some((s) => (s.kind === "inSource" || s.kind === undefined) && (s.status === undefined || s.status === "accepted"));
}

function severityOf(result, rulesById) {
  // SARIF precedence: result.level, then the rule's defaultConfiguration.level, then "warning".
  if (result.level) return result.level;
  const ruleId = result.ruleId || result.rule?.id;
  const rule = ruleId ? rulesById.get(ruleId) : undefined;
  return rule?.defaultConfiguration?.level || "warning";
}

function analyze(sarifPath) {
  const sarif = JSON.parse(fs.readFileSync(sarifPath, "utf8"));
  const register = loadRegister();
  const used = new Map(); // "file|rule" → findings cleared so far
  const findings = [];
  let total = 0;
  for (const run of sarif.runs || []) {
    const rulesById = new Map();
    for (const r of run.tool?.driver?.rules || []) rulesById.set(r.id, r);
    for (const ext of run.tool?.extensions || []) {
      for (const r of ext.rules || []) rulesById.set(r.id, r);
    }
    for (const result of run.results || []) {
      total++;
      const level = severityOf(result, rulesById);
      const loc = result.locations?.[0]?.physicalLocation;
      const ruleId = result.ruleId || result.rule?.id || "(unknown rule)";
      const file = loc?.artifactLocation?.uri || "(no location)";
      const line = loc?.region?.startLine ?? 0;
      const entry = register.find((e) => e.file === file && e.rule === ruleId);
      const key = `${file}|${ruleId}`;
      const marker = entry ? markerReason(file, line, ruleId) : null;
      let suppressed = false;
      let justification = "";
      if (entry && (marker || nativeSuppressionAccepted(result)) && (used.get(key) || 0) < (entry.max ?? 1)) {
        suppressed = true;
        used.set(key, (used.get(key) || 0) + 1);
        justification = `${marker ?? "(SARIF suppression)"} · register: ${entry.reason} · approved: ${entry.approved_by}`;
      }
      findings.push({ level, suppressed, justification, ruleId, message: (result.message?.text || "").split("\n")[0], file, line });
    }
  }
  return { total, findings };
}

if (process.argv.includes("--selftest")) {
  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "sarifsel-"));
  const withError = {
    runs: [
      {
        tool: { driver: { rules: [{ id: "js/sql-injection", defaultConfiguration: { level: "error" } }] } },
        results: [
          {
            ruleId: "js/sql-injection",
            message: { text: "planted finding" },
            locations: [
              { physicalLocation: { artifactLocation: { uri: "a.ts" }, region: { startLine: 7 } } },
            ],
          },
        ],
      },
    ],
  };
  const p1 = path.join(tmp, "bad.sarif");
  fs.writeFileSync(p1, JSON.stringify(withError));
  const bad = analyze(p1);
  const badErrors = bad.findings.filter((f) => f.level === "error");
  if (badErrors.length !== 1) {
    console.error(`${LABEL}: SELFTEST FAIL — planted error-level finding not detected`);
    process.exit(1);
  }
  const p2 = path.join(tmp, "clean.sarif");
  fs.writeFileSync(p2, JSON.stringify({ runs: [{ tool: { driver: { rules: [] } }, results: [] }] }));
  const clean = analyze(p2);
  if (clean.findings.length !== 0) {
    console.error(`${LABEL}: SELFTEST FAIL — clean SARIF reported findings`);
    process.exit(1);
  }
  // REVIEWED FALSE POSITIVES. Selftest runs with its own register + source tree.
  const src = path.join(tmp, "src");
  fs.mkdirSync(src);
  process.env.CODEQL_SOURCE_ROOT = src;
  const lines = Array.from({ length: 10 }, (_, i) => `const x${i} = ${i};`);
  const writeSource = (markerLine) => {
    const l = [...lines];
    if (markerLine) l[5] = markerLine; // line 6, directly above the finding on line 7
    fs.writeFileSync(path.join(src, "a.ts"), l.join("\n"));
    sourceCache.clear();
  };
  const reg = path.join(tmp, "register.json");
  const writeRegister = (entries) => fs.writeFileSync(reg, JSON.stringify({ entries }));
  process.env.CODEQL_REVIEWED_REGISTER = reg;
  const ENTRY = { file: "a.ts", rule: "js/sql-injection", reason: "planted: the value is a constant from a fixed map", approved_by: "selftest" };
  const GOOD = "// codeql[js/sql-injection] — the value comes from a fixed constant map, never request text";
  const cleared = (sarifObj) => {
    const pp = path.join(tmp, `t${Math.random()}.sarif`); fs.writeFileSync(pp, JSON.stringify(sarifObj));
    return analyze(pp).findings.filter((f) => f.level === "error" && !f.suppressed).length === 0;
  };
  const cases = [];
  // a) registered + marker with a reason → cleared, and REPORTED as suppressed (never dropped)
  writeRegister([ENTRY]); writeSource(GOOD);
  { const pp = path.join(tmp, "a.sarif"); fs.writeFileSync(pp, JSON.stringify(withError)); const r = analyze(pp);
    cases.push(["registered + marker clears and is reported", r.findings.length === 1 && r.findings[0].suppressed]); }
  // b) marker but NOT registered → not cleared
  writeRegister([]); writeSource(GOOD);
  cases.push(["marker without register entry does NOT clear", !cleared(withError)]);
  // c) registered but no marker → not cleared
  writeRegister([ENTRY]); writeSource(null);
  cases.push(["register entry without marker does NOT clear", !cleared(withError)]);
  // d) marker with a reason under 30 chars → not cleared
  writeRegister([ENTRY]); writeSource("// codeql[js/sql-injection] — fine");
  cases.push(["marker with a too-short reason does NOT clear", !cleared(withError)]);
  // e) marker for a DIFFERENT rule → not cleared
  writeRegister([ENTRY]); writeSource("// codeql[js/log-injection] — the value comes from a fixed constant map, never request text");
  cases.push(["marker for another rule does NOT clear", !cleared(withError)]);
  // f) a SECOND finding of the same rule in the same file is never hidden by the one review (max 1)
  writeRegister([ENTRY]); writeSource(GOOD);
  { const two = JSON.parse(JSON.stringify(withError)); two.runs[0].results.push({ ...two.runs[0].results[0] });
    cases.push(["a second finding of the same rule+file stays counted", !cleared(two)]); }
  // g) a SARIF-native accepted suppression clears only when registered; rejected / external never
  writeRegister([]); writeSource(null);
  { const n = JSON.parse(JSON.stringify(withError)); n.runs[0].results[0].suppressions = [{ kind: "inSource", status: "accepted" }];
    cases.push(["unregistered SARIF suppression does NOT clear", !cleared(n)]);
    writeRegister([ENTRY]); cases.push(["registered SARIF suppression clears", cleared(n)]);
    const rj = JSON.parse(JSON.stringify(withError)); rj.runs[0].results[0].suppressions = [{ kind: "inSource", status: "rejected" }];
    cases.push(["rejected SARIF suppression does NOT clear", !cleared(rj)]);
    const ex = JSON.parse(JSON.stringify(withError)); ex.runs[0].results[0].suppressions = [{ kind: "external", status: "accepted" }];
    cases.push(["external SARIF suppression does NOT clear", !cleared(ex)]); }
  // h) a register entry without an approver or with a short reason is refused outright
  writeRegister([{ file: "a.ts", rule: "js/sql-injection", reason: "short", approved_by: "x" }]);
  { let threw = false; try { loadRegister(); } catch { threw = true; } cases.push(["register entry with a short reason is refused", threw]); }
  const failed = cases.filter(([, ok]) => !ok);
  if (failed.length) {
    console.error(`${LABEL}: SELFTEST FAIL — ${failed.map(([n]) => n).join("; ")}`);
    process.exit(1);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`${LABEL}: selftest PASS — RED on a planted error-level finding, GREEN on a clean SARIF, ` +
    `reviewed false positive clears only when registered + marked + reasoned (and is reported); ${cases.length} suppression cases hold.`);
  process.exit(0);
}

const dir = process.argv[2];
if (!dir) {
  console.error(`${LABEL}: usage: ${path.basename(process.argv[1])} <sarif-output-dir>`);
  process.exit(2);
}
if (!fs.existsSync(dir)) {
  // Refuse to pass silently: a missing output directory means the analysis did not produce results,
  // which is indistinguishable from "the check did not run" and must not read as success.
  console.error(`${LABEL} FAILED — no SARIF output at ${dir}. The analysis produced nothing to check.`);
  process.exit(1);
}
const sarifs = fs.readdirSync(dir).filter((f) => f.endsWith(".sarif"));
// A register entry must still point at a marked line — a stale entry (code moved / marker removed) is refused, so the register
// can never quietly cover a different finding later.
for (const e of loadRegister()) {
  const lines = sourceLines(e.file);
  if (!lines || !lines.some((t) => t.includes(`codeql[${e.rule}]`))) {
    console.error(`${LABEL} FAILED — reviewed-false-positive register entry is stale: ${e.file} has no codeql[${e.rule}] marker.`);
    process.exit(1);
  }
}
if (sarifs.length === 0) {
  console.error(`${LABEL} FAILED — ${dir} contains no .sarif file. Nothing was verified.`);
  process.exit(1);
}

let errors = 0;
let warnings = 0;
let suppressed = 0;
let scanned = 0;
for (const f of sarifs) {
  const { total, findings } = analyze(path.join(dir, f));
  scanned += total;
  for (const x of findings) {
    const line = `  [${x.level}] ${x.ruleId} — ${x.file}:${x.line} — ${x.message}`;
    if (x.suppressed) {
      // PRINTED, never silent: a suppression must be as visible in the log as the finding it clears,
      // so reviewing "what are we ignoring?" is reading the output, not auditing the source tree.
      suppressed++;
      console.log(`  [suppressed:${x.level}] ${x.ruleId} — ${x.file}:${x.line} — ${x.message}` +
        (x.justification ? `\n      justification: ${x.justification}` : ""));
    } else if (x.level === "error") {
      errors++;
      console.error(line);
    } else {
      warnings++;
      console.log(line);
    }
  }
}

// SHRINK-ONLY RATCHET. UNSUPPRESSED error-level findings are baselined per rule id so a NEW finding
// is never hidden inside a wall of old red — the failure mode where a permanently-red check stops
// being read. A rule may only ever go DOWN: exceeding its baseline fails, and coming in under it
// fails too, loudly, demanding the baseline be lowered so the win is locked in.
//
// SUPPRESSED findings (reviewed false positives with an in-source // codeql[rule-id] comment) are
// PRINTED above but NOT counted in the ratchet — a suppression with a justification comment is the
// auditable record. Counting suppressed findings would forbid any new false-positive annotation without
// raising the baseline, which is the wrong incentive. (CI-F03b-2026-11-29)
const baselinePath = path.join(path.dirname(process.argv[1]), "ci-codeql-baseline.json");
let baseline = {};
if (fs.existsSync(baselinePath)) {
  baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8")).baseline || {};
}

const byRule = new Map();
for (const f of sarifs) {
  for (const x of analyze(path.join(dir, f)).findings) {
    if (x.level !== "error" || x.suppressed) continue;
    byRule.set(x.ruleId, (byRule.get(x.ruleId) || 0) + 1);
  }
}

const regressions = [];
const improvements = [];
for (const [ruleId, count] of byRule) {
  const allowed = baseline[ruleId]?.count ?? 0;
  if (count > allowed) regressions.push(`${ruleId}: ${count} error-level finding(s), baseline allows ${allowed}`);
}
for (const [ruleId, entry] of Object.entries(baseline)) {
  const now = byRule.get(ruleId) || 0;
  if (now < entry.count) improvements.push(`${ruleId}: now ${now}, baseline says ${entry.count} — LOWER the baseline to lock this in`);
}

if (regressions.length) {
  console.error(`\n${LABEL} FAILED — CodeQL findings ABOVE baseline:\n`);
  for (const r of regressions) console.error(`  - ${r}`);
  console.error(`\nFix the finding. Do NOT raise ${path.basename(baselinePath)} to make this pass.\n`);
  process.exit(1);
}
if (improvements.length) {
  console.error(`\n${LABEL} FAILED — a finding was FIXED but the baseline still allows it:\n`);
  for (const r of improvements) console.error(`  - ${r}`);
  console.error(`\nLower the count in ${path.basename(baselinePath)} so the improvement cannot silently regress.\n`);
  process.exit(1);
}
console.log(
  `${LABEL} OK — ${sarifs.length} SARIF file(s), ${scanned} result(s), 0 unsuppressed error-level ` +
    `findings (${warnings} warning/note, ${suppressed} suppressed in-source).`
);
