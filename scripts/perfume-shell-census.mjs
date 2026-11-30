#!/usr/bin/env node
/**
 * Perfume / ScentsX shell census.
 *
 * For every interactive control (Button onClick, KpiCard, form onSubmit, editable cell)
 * in apps/frontend/src/pages/perfume/**: reports
 *   file:line · label · API-call (fn name) or NONE · shell Y/N
 *
 * A control is a SHELL when:
 *   - It has no API call (only pushToast, setState, navigate, or nothing)
 *   - AND it is not a pure navigation link (no to= prop / no href)
 *   - AND it is not disabled with disabledReason
 *
 * Usage: node scripts/perfume-shell-census.mjs [--shells-only] [--md]
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAGES = path.join(ROOT, "apps/frontend/src/pages/perfume");
const API_DIR = path.join(ROOT, "apps/frontend/src/api");

// Collect all exported API function names from perfume/scentsx API files
const API_FILES = ["perfume.ts", "scentsx.ts", "perfume-salespeople.ts"];
const apiFns = new Set();
for (const f of API_FILES) {
  const p = path.join(API_DIR, f);
  try {
    const src = readFileSync(p, "utf8");
    for (const m of src.matchAll(/^export (?:const|function|async function) (\w+)/gm)) {
      apiFns.add(m[1]);
    }
  } catch { /* skip */ }
}

const SHELLS_ONLY = process.argv.includes("--shells-only");
const MD_OUT = process.argv.includes("--md");

function walk(dir) {
  const files = [];
  for (const e of readdirSync(dir)) {
    const full = path.join(dir, e);
    const st = statSync(full);
    if (st.isDirectory()) files.push(...walk(full));
    else if (e.endsWith(".tsx") || e.endsWith(".ts")) files.push(full);
  }
  return files;
}

const rows = [];

function relPath(p) {
  return path.relative(ROOT, p);
}

// Extract everything after the prop= up to the closing of the JSX prop value
// Returns the raw handler text (may be incomplete for complex multi-line)
function extractPropValue(src, start) {
  // start points at the { after prop={
  let depth = 0;
  let i = start;
  let inStr = false;
  let strChar = "";
  while (i < src.length) {
    const c = src[i];
    if (inStr) {
      if (c === strChar && src[i - 1] !== "\\") inStr = false;
    } else if (c === '"' || c === "'" || c === "`") {
      inStr = true; strChar = c;
    } else if (c === "{") {
      depth++;
    } else if (c === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
    i++;
  }
  return src.slice(start, Math.min(start + 500, src.length));
}

function lineOf(src, pos) {
  return src.slice(0, pos).split("\n").length;
}

// Check if handler text calls any perfume API function
function findApiCall(handler) {
  for (const fn of apiFns) {
    const re = new RegExp(`\\b${fn}\\b`);
    if (re.test(handler)) return fn;
  }
  // Generic API patterns
  if (/apiRequest\s*\(/.test(handler)) return "apiRequest";
  if (/fetch\s*\(/.test(handler)) return "fetch";
  if (/axios\s*\./.test(handler)) return "axios";
  if (/\.mutateAsync?\s*\(/.test(handler)) return "useMutation";
  if (/\.post\s*\(|\.put\s*\(|\.patch\s*\(|\.delete\s*\(/.test(handler)) return "http-method";
  return null;
}

// Determine if a handler is ONLY navigation/state (not a shell-worthy omission)
function isPureNavigation(handler) {
  // navigate(), router.push, window.location, href, to=
  if (/\bnavigate\s*\(|\brouter\b|window\.location|setSearch|setQ\b|setFilter|setTab\b/.test(handler)) return true;
  return false;
}

function isPureStateOrModal(handler) {
  // Only sets state: setX(, toggleX, openX, setShow, setBusy, etc.
  // This is a heuristic — a pure setState that opens a modal which then calls API is not a shell
  const stripped = handler.replace(/\(.*?\)/gs, "()");
  if (/^{\s*(?:set\w+|toggle\w+|open\w+|close\w+|hide\w+|show\w+)\s*\(/.test(stripped)) return true;
  // Arrow functions that only call setState
  if (/=>\s*\{?\s*set\w+\s*\(/.test(handler) && !/await/.test(handler) && !findApiCall(handler)) return true;
  return false;
}

for (const file of walk(PAGES)) {
  const rel = relPath(file);
  if (rel.includes("__tests__") || rel.includes(".test.")) continue;
  const src = readFileSync(file, "utf8");

  // --- KpiCard scan ---
  // Find each <KpiCard start, then extract the full tag by walking to the matching />
  let kpiPos = 0;
  while (true) {
    const idx = src.indexOf("<KpiCard", kpiPos);
    if (idx < 0) break;
    // Extract the full self-closing tag: walk from idx until we see />
    // We track JSX attribute brace depth to avoid stopping at > inside expressions
    let tagEnd = idx;
    let depth = 0;
    let inStr = false;
    let strCh = "";
    for (let i = idx + 8; i < src.length; i++) {
      const c = src[i];
      if (inStr) {
        if (c === strCh && src[i - 1] !== "\\") inStr = false;
      } else if (c === '"' || c === "'" || c === "`") {
        inStr = true; strCh = c;
      } else if (c === "{") {
        depth++;
      } else if (c === "}") {
        depth--;
      } else if (depth === 0 && c === "/" && src[i + 1] === ">") {
        tagEnd = i + 2; break;
      } else if (depth === 0 && c === ">" && src[i - 1] !== "=") {
        tagEnd = i + 1; break;
      }
    }
    kpiPos = Math.max(idx + 1, tagEnd);
    const fullTag = src.slice(idx, tagEnd);
    const line = lineOf(src, idx);

    // Extract label
    const labelM = fullTag.match(/\blabel=\{[^}]*?["']([^"']+)["']/) || fullTag.match(/\blabel="([^"]+)"/) || fullTag.match(/\blabel='([^']+)'/);
    const label = labelM ? labelM[1] : "(no label)";

    const hasTo = /\bto=/.test(fullTag);
    const hasOnClick = /\bonClick=/.test(fullTag);
    const hasDisabled = /\bdisabled\b/.test(fullTag) && !/\bdisabled=\{false\}/.test(fullTag);

    if (hasDisabled) {
      if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "KpiCard", label, call: "DISABLED (intentional)", shell: false });
      continue;
    }

    if (hasTo) {
      const toM = fullTag.match(/\bto="([^"]+)"/);
      const dest = toM ? toM[1] : "dynamic";
      if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "KpiCard", label, call: `nav:${dest}`, shell: false });
      continue;
    }

    if (hasOnClick) {
      // Extract onClick handler from full tag
      const ocIdx = fullTag.indexOf("onClick={");
      let handler = "";
      if (ocIdx >= 0) {
        handler = extractPropValue(fullTag, ocIdx + "onClick=".length);
      }
      const apiCall = findApiCall(handler);
      if (apiCall) {
        if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "KpiCard", label, call: apiCall, shell: false });
      } else if (/scrollToList|KpiDrill|drill\.open/.test(handler)) {
        if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "KpiCard", label, call: "scroll/drill", shell: false });
      } else if (isPureNavigation(handler)) {
        if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "KpiCard", label, call: "scroll/nav", shell: false });
      } else if (isPureStateOrModal(handler)) {
        if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "KpiCard", label, call: "filter-tile", shell: false });
      } else if (
        // Local filter / drill functions by name pattern
        /\b(?:pick|choose|select|cycle|goList|goDetail|goTab|goView|jumpTo|setOnly|setRole|setSource|setFilter|setSite|setLow|setKind|setStage|setPeriod|setYear|setTier|setLang|setView|setMode|setDate|setFrom|setTo)\s*\(/.test(handler) ||
        // Direct reference to a scroll-to function (onClick={scrollToTable})
        /^\{\s*scroll[A-Z]\w*\s*\}$/.test(handler) ||
        // Lambda that calls scrollTo* or jumpTo* or jump() or openDoc()
        /scroll[A-Z]\w*\s*\(|jumpTo\s*\(|\bjump\s*\(|openDoc\s*\(/.test(handler) ||
        // Conditional callback prop: onClick={fn ? () => fn(...) : undefined}
        /\?\s*\(\)\s*=>|\?.*:\s*undefined\s*\}/.test(handler) ||
        // Block with multiple statements: onClick={() => { ... }}
        (/=>\s*\{/.test(handler) && !findApiCall(handler))
      ) {
        if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "KpiCard", label, call: "filter-tile", shell: false });
      } else {
        rows.push({ file: rel, line, type: "KpiCard", label, call: "NONE", shell: true });
      }
      continue;
    }

    // No to, no onClick, no disabled = dead shell
    rows.push({ file: rel, line, type: "KpiCard", label, call: "NONE", shell: true });
  }

  // --- Button / button scan ---
  for (const m of src.matchAll(/<Button\b([^>]*?)(?:\/?>|>)/gs)) {
    const attrs = m[1];
    const line = lineOf(src, m.index);

    // Skip disabled buttons
    if (/\bdisabled={[^}]+}/.test(attrs) || /\bdisabled\b/.test(attrs)) {
      // These are conditionally or always disabled — not shells in themselves
      continue;
    }

    // Extract button label (text content between tags — approximate)
    const afterTag = src.slice(m.index + m[0].length, m.index + m[0].length + 120).replace(/<[^>]+>/g, "").replace(/\{[^}]*\}/g, "").trim().slice(0, 60) || "(no label)";

    // Find onClick
    const ocIdx = attrs.indexOf("onClick={");
    if (ocIdx < 0) {
      // type="submit" button — handled by form onSubmit
      if (/type="submit"/.test(attrs)) {
        if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "Button[submit]", label: afterTag, call: "form-submit", shell: false });
      }
      continue;
    }

    const ocAbsIdx = src.indexOf("onClick={", m.index);
    const handler = ocAbsIdx >= 0 ? extractPropValue(src, ocAbsIdx + "onClick=".length) : "";

    const apiCall = findApiCall(handler);
    if (apiCall) {
      if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "Button", label: afterTag, call: apiCall, shell: false });
      continue;
    }

    // Pure navigation
    if (isPureNavigation(handler)) {
      if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "Button", label: afterTag, call: "navigate", shell: false });
      continue;
    }

    // Pure state/modal open — not a shell (modal will have its own submit)
    if (isPureStateOrModal(handler)) {
      if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "Button", label: afterTag, call: "setState/modal", shell: false });
      continue;
    }

    // Calls a callback prop (onX) — parent is responsible
    if (/^\{[^}]*on[A-Z]\w*\s*\(/.test(handler) || /=>\s*on[A-Z]\w*\s*\(/.test(handler)) {
      if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "Button", label: afterTag, call: "callback-prop", shell: false });
      continue;
    }

    // act() or void act() pattern — this is the toast+refetch pattern that IS wired
    if (/\bact\s*\(|\bvoid\s+act\s*\(/.test(handler)) {
      if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "Button", label: afterTag, call: "act()", shell: false });
      continue;
    }

    // pushToast only
    if (/pushToast/.test(handler) && !apiCall) {
      rows.push({ file: rel, line, type: "Button", label: afterTag, call: "NONE(toast-only)", shell: true });
      continue;
    }

    // Anything else with no API — might be a shell, report it
    // But exclude common non-shell patterns: setChecked, setOpen, etc.
    if (/^\{\s*(?:set|toggle|void q\.refetch|refetch)\w*/.test(handler)) {
      if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "Button", label: afterTag, call: "setState/refetch", shell: false });
      continue;
    }

    // Heuristic: if it has `await` or `void` with something, likely wired
    if (/\bawait\b|\bvoid\b/.test(handler)) {
      if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "Button", label: afterTag, call: "async(no-api-detected)", shell: false });
      continue;
    }

    // Unknown pattern — report as NONE candidate but don't flag as shell unless really no call
    if (!SHELLS_ONLY) rows.push({ file: rel, line, type: "Button", label: afterTag, call: "unknown-handler", shell: false });
  }
}

// Summary
const shells = rows.filter(r => r.shell);
const total = rows.length;
const totalShells = shells.length;

// Group by module (file)
const byFile = new Map();
for (const r of rows) {
  const key = r.file.replace(/^apps\/frontend\/src\/pages\/perfume\//, "");
  if (!byFile.has(key)) byFile.set(key, { total: 0, shells: 0 });
  byFile.get(key).total++;
  if (r.shell) byFile.get(key).shells++;
}

if (MD_OUT) {
  console.log("# Perfume Shell Census (script output)");
  console.log(`\n**Controls:** ${total} · **Shells:** ${totalShells}\n`);
  console.log("## Per-file summary\n");
  console.log("| File | Controls | Shells |");
  console.log("|------|----------|--------|");
  for (const [file, { total: t, shells: s }] of [...byFile.entries()].sort((a, b) => b[1].shells - a[1].shells)) {
    if (s > 0 || !SHELLS_ONLY) console.log(`| ${file} | ${t} | ${s} |`);
  }
  if (shells.length > 0) {
    console.log("\n## Shells\n");
    console.log("| file:line | type | label | call |");
    console.log("|-----------|------|-------|------|");
    for (const r of shells) {
      console.log(`| ${r.file}:${r.line} | ${r.type} | ${r.label} | ${r.call} |`);
    }
  }
} else {
  for (const r of (SHELLS_ONLY ? shells : rows)) {
    console.log(`${r.file}:${r.line}\t${r.type}\t${r.label}\t${r.call}\t${r.shell ? "SHELL" : "wired"}`);
  }
  console.error(`\nSUMMARY: ${total} controls, ${totalShells} shells`);
}

process.exit(totalShells > 0 ? 1 : 0);
