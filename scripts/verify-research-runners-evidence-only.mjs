#!/usr/bin/env node
/**
 * RESEARCH-RUNNERS-EVIDENCE-ONLY (ROUND 134.2, Contact Match Engine PR-C, design section 7 and scenario 21).
 *
 * A source runner may emit a candidate ONLY with a saved evidence file and ONLY from a source type that is evidence.
 * Directories, people-search sites, press and search summaries may suggest where to look next and nothing else.
 * Measured 2026-12-13: 707 "nothing found" answers and several values copied from directory listings by hand; the
 * engine's answer is that a runner cannot write a fact at all — it calls candidate(), and candidate() refuses.
 *
 * Fails when:
 *  - a runner builds a candidate by hand (a dict with "evidence_file" / "source_type") instead of calling candidate();
 *  - a runner passes a NOT_EVIDENCE source type to candidate() / facts() / open_leads();
 *  - base.candidate() stops refusing a missing evidence file or a NOT_EVIDENCE source, or finish() stops calling
 *    valueInEvidence;
 *  - the LinkedIn runner gains fetching code, or the engine reads the search key from anywhere but the environment;
 *  - the job authenticates with a person's browser session: the string PERFUME_API_COOKIE or a Cookie header anywhere
 *    under scripts/perfume-research/ (ROUND 135.2: a nightly job cannot depend on a session that expires and that makes
 *    every write look like the owner clicked it);
 *  - (when python3 is present) candidate() actually accepts a fact with no evidence file or from a directory.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const LABEL = "verify-research-runners-evidence-only";
const DIR = "scripts/perfume-research/runners";
const ENGINE = "scripts/perfume-research/run_engine.py";
const METHODS = ["owner_data", "own_site", "exact_email_search", "name_place_search", "tenant_pages", "registry", "linkedin"];
const NOT_EVIDENCE = ["search_summary", "directory", "people_search", "press"];
const HELPERS = new Set(["base.py", "extract.py", "__init__.py"]);
const ROOT = "scripts/perfume-research";
// Built from parts so this guard file never contains the strings it forbids.
const SESSION_AUTH = [new RegExp(["PERFUME", "API", "COOKIE"].join("_")), new RegExp(`["']Coo${"kie"}["']\\s*:`, "i"), new RegExp(`\\bCoo${"kie"}:\\s`, "i")];

/** Text of every call to one of the candidate-producing helpers, up to its closing parenthesis. */
export function calls(src, names) {
  const out = [];
  for (const m of src.matchAll(new RegExp(`\\b(${names.join("|")})\\(`, "g"))) {
    let depth = 0, i = m.index + m[0].length - 1;
    for (; i < src.length; i++) { if (src[i] === "(") depth++; else if (src[i] === ")" && --depth === 0) break; }
    out.push(src.slice(m.index, i + 1));
  }
  return out;
}

export function check({ files, engine, tree = {} }) {
  const f = [];
  for (const [name, src] of Object.entries(tree)) for (const re of SESSION_AUTH)
    if (re.test(src)) { f.push(`${ROOT}/${name} authenticates with a browser session (${re.source}); the job uses the engine's own login (engine_session.py), never a person's session`); break; }
  // ROUND 152.3 (owner decision 12-14-2026): the engine sends on ITS OWN login (engine_session.py) — never a shared secret that acts as the owner.
  if (!/return self\.session\.call\(method, path, body\)/.test(engine) || !/engine_session\.from_host\(/.test(engine)) f.push(`${ENGINE} must send on the engine's own login (engine_session.from_host -> session.call)`);
  for (const [name, src] of Object.entries({ "run_engine.py": engine, ...tree })) if (new RegExp(`service_${"token"}|Bea${"rer"} `).test(src)) { f.push(`${ROOT}/${name} carries a service secret; the engine has its own login and no shared secret`); break; }
  if (!/ACTOR = "engine"/.test(engine) || !/c\["found_by"\], c\["decided_by"\], c\["decided_at"\] = ACTOR, ACTOR/.test(engine)) f.push(`${ENGINE} must stamp found_by / decided_by = "engine" on every candidate`);
  for (const m of METHODS) if (!files[`${m}.py`]) f.push(`${DIR}/${m}.py is missing (one runner per source)`);
  const base = files["base.py"] ?? "";
  const cand = base.slice(base.indexOf("def candidate("), base.indexOf("def attempt("));
  if (!/NOT_EVIDENCE = frozenset\(\{[^}]*"search_summary"[^}]*"directory"[^}]*"people_search"[^}]*"press"[^}]*\}\)/.test(base)) f.push(`${DIR}/base.py must define NOT_EVIDENCE with the four source types that are never evidence`);
  if (!/source_type in NOT_EVIDENCE[^\n]*\n\s*raise EvidenceError/.test(cand)) f.push(`${DIR}/base.py candidate() must refuse a NOT_EVIDENCE source type`);
  if (!/not os\.path\.isfile\(page\.evidence_file\)[^\n]*\n\s*raise EvidenceError/.test(cand)) f.push(`${DIR}/base.py candidate() must refuse a candidate without a saved evidence file`);
  if (!/"evidence_file": page\.evidence_file/.test(cand)) f.push(`${DIR}/base.py candidate() must carry the evidence file on every candidate`);
  if (!/def finish\([\s\S]*?"fn": "valueInEvidence"/.test(base)) f.push(`${DIR}/base.py finish() must keep a candidate only when valueInEvidence() is true`);
  for (const [name, src] of Object.entries(files)) {
    if (HELPERS.has(name)) continue;
    if (/["']evidence_file["']\s*:|["']source_type["']\s*:/.test(src)) f.push(`${DIR}/${name} builds a candidate by hand; it must call candidate() so the evidence rules apply`);
    if (!/def run\(company: dict, ctx\)/.test(src)) f.push(`${DIR}/${name} must expose run(company, ctx)`);
    for (const c of calls(src, ["candidate", "facts", "open_leads"])) for (const bad of NOT_EVIDENCE)
      if (new RegExp(`["']${bad}["']`).test(c)) f.push(`${DIR}/${name} passes the NOT_EVIDENCE source type "${bad}" to ${c.slice(0, c.indexOf("("))}()`);
    for (const m of src.matchAll(/^ALLOW\s*=\s*\(([^)]*)\)/gm)) for (const bad of NOT_EVIDENCE)
      if (new RegExp(`["']${bad}["']`).test(m[1])) f.push(`${DIR}/${name} allows opening "${bad}" pages as evidence`);
  }
  const li = files["linkedin.py"] ?? "";
  if (/ctx\.fetch|ctx\.paid_search|urllib|requests|subprocess/.test(li)) f.push(`${DIR}/linkedin.py must stay an interface: no fetching or scraping code`);
  if (!/blocked: needs the owner's signed-in browser/.test(li)) f.push(`${DIR}/linkedin.py must record a blocked attempt, never a done one`);
  if (!/kept = finish\(cands, rules\)/.test(engine)) f.push(`${ENGINE} must pass every runner candidate through finish() before scoring`);
  if (/api[_-]?key\s*=\s*["'][A-Za-z0-9_-]{16,}["']/i.test(engine) || !/os\.environ\.get\("EXA_API_KEY"\)/.test(engine)) f.push(`${ENGINE} must read the search key from the environment only`);
  if (!/ap\.add_argument\("--post", action="store_true"/.test(engine)) f.push(`${ENGINE} must be a dry run unless --post is given`);
  return f;
}

function walk(dir, out = {}) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "__pycache__") walk(p, out); }
    else if (/\.(py|ts|mjs|md|json|sh|txt)$/.test(e.name) && !p.includes(`${path.sep}fixtures${path.sep}`)) out[path.relative(ROOT, p)] = fs.readFileSync(p, "utf8");
  }
  return out;
}
const live = () => ({
  tree: walk(ROOT),
  files: Object.fromEntries(fs.readdirSync(DIR).filter((n) => n.endsWith(".py")).map((n) => [n, fs.readFileSync(path.join(DIR, n), "utf8")])),
  engine: fs.readFileSync(ENGINE, "utf8"),
});

/** Runs the real candidate() with a missing evidence file and with a directory source. Skipped when python3 is absent. */
function dynamic() {
  const code = [
    "import os, sys, tempfile", `sys.path.insert(0, ${JSON.stringify(path.resolve("scripts/perfume-research"))})`,
    "from runners.base import EvidenceError, Page, candidate", "t = tempfile.NamedTemporaryFile('w', suffix='.txt', delete=False); t.write('URL: https://x.example\\nFETCHED: now\\n\\nCall (305) 555-0100'); t.close()",
    "good = Page('https://x.example', t.name, 'Call (305) 555-0100'); bad = []",
    "for src, page in (('directory', good), ('search_summary', good), ('people_search', good), ('press', good), ('own_site', Page('https://x.example', t.name + '.missing', 'x')), ('own_site', Page('https://x.example', '', 'x'))):",
    "    try:\n        candidate('c', 'phone', '(305) 555-0100', src, page); bad.append(src)\n    except EvidenceError:\n        pass",
    "assert candidate('c', 'phone', '(305) 555-0100', 'own_site', good)['evidence_file'] == t.name", "os.unlink(t.name); print('ACCEPTED:' + ','.join(bad))",
  ].join("\n");
  const r = spawnSync("python3", ["-c", code], { encoding: "utf8" });
  if (r.error) return { skipped: true, findings: [] };
  if (r.status !== 0) return { skipped: false, findings: [`candidate() self-check crashed: ${(r.stderr || "").trim().split("\n").pop()}`] };
  const accepted = (/ACCEPTED:(.*)/.exec(r.stdout)?.[1] ?? "").split(",").filter(Boolean);
  return { skipped: false, findings: accepted.map((s) => `candidate() ACCEPTED a fact it must refuse (${s})`) };
}

if (process.argv.includes("--selftest")) {
  const good = live();
  const clean = check(good);
  if (clean.length) { console.error(`${LABEL} --selftest FAILED: live tree should pass`, clean); process.exit(1); }
  const edit = (name, from, to) => ({ ...good, files: { ...good.files, [name]: good.files[name].replace(from, to) } });
  const plants = [
    ["a runner builds a candidate by hand", edit("own_site.py", "return out, attempt(", 'out.append({"company_id": cid, "kind": "phone", "value": "x", "source_type": "own_site", "evidence_file": ""})\n    return out, attempt(')],
    ["a runner opens directory pages as evidence", edit("exact_email_search.py", 'ALLOW = ("own_site",', 'ALLOW = ("directory", "own_site",')],
    ["a runner emits from a search summary", edit("tenant_pages.py", "facts(company, page, source,", 'facts(company, page, "search_summary",')],
    ["candidate() stops checking the evidence file", edit("base.py", "not os.path.isfile(page.evidence_file)", "False")],
    ["candidate() stops refusing NOT_EVIDENCE sources", edit("base.py", "if source_type in NOT_EVIDENCE or source_type not in EVIDENCE_SOURCES:", "if False:")],
    ["finish() stops checking the page text", edit("base.py", '"fn": "valueInEvidence"', '"fn": "nameKey"')],
    ["the LinkedIn runner starts fetching", edit("linkedin.py", "return [], attempt(", "ctx.fetch(company['company_id'], 'https://www.linkedin.com')\n    return [], attempt(")],
    ["the engine scores unchecked candidates", { ...good, engine: good.engine.replace("kept = finish(cands, rules) if cands else []", "kept = cands") }],
    ["a runner file is deleted", { ...good, files: Object.fromEntries(Object.entries(good.files).filter(([n]) => n !== "registry.py")) }],
    ["the engine goes back to a browser session", { ...good, tree: { ...good.tree, "run_engine.py": good.tree["run_engine.py"] + `\nos.environ.get("${["PERFUME", "API", "COOKIE"].join("_")}")\n` } }],
    ["the engine goes back to a shared service secret", { ...good, engine: good.engine.replace("return self.session.call(method, path, body)", `return post(path, body, {"Authorization": f"Bea${"rer"} {self.service_${"token"}}"})`) }],
    ["a runner sends a session header", { ...good, tree: { ...good.tree, "runners/base.py": good.tree["runners/base.py"] + `\nheaders = {"Coo${"kie"}": "session=x"}\n` } }],
    ["the engine stops stamping found_by=engine", { ...good, engine: good.engine.replace('ACTOR = "engine"', 'ACTOR = "owner"') }],
    ["the engine posts by default", { ...good, engine: good.engine.replace('ap.add_argument("--post", action="store_true"', 'ap.add_argument("--post", action="store_false"') }],
  ];
  for (const [what, planted] of plants) {
    if (JSON.stringify(planted) === JSON.stringify(good)) { console.error(`${LABEL} --selftest FAILED: plant "${what}" changed nothing`); process.exit(1); }
    if (!check(planted).length) { console.error(`${LABEL} --selftest FAILED: did not catch "${what}"`); process.exit(1); }
  }
  console.log(`${LABEL} --selftest OK (${plants.length} planted defects caught)`);
  process.exit(0);
}

const dyn = dynamic();
const findings = [...check(live()), ...dyn.findings];
if (findings.length) { console.error(`${LABEL} FAILED:\n  - ${findings.join("\n  - ")}`); process.exit(1); }
console.log(`${LABEL} OK — ${METHODS.length} runners emit candidates only through candidate() with an evidence file${dyn.skipped ? " (python3 not found: live self-check skipped)" : "; live refusal check passed"}`);
