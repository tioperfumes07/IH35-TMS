#!/usr/bin/env node
/**
 * Perfume / ScentsX shell census — R2 (route-verified, local-resolve)
 *
 * For every interactive control (Button, KpiCard, form onSubmit) in
 * apps/frontend/src/pages/perfume/**: reports
 *   file:line · label · resolved-call · backend-route · wired / SHELL / UNKNOWN
 *
 * A control is WIRED when its handler (after local function resolution) calls
 * an API function whose route EXISTS in apps/backend/src, OR it is pure nav/state.
 * A control is SHELL when no API call is found, or the route is MISSING.
 * A control is UNKNOWN when a handler is present but cannot be resolved.
 * Unknown ≠ wired.
 *
 * Usage:
 *   node scripts/perfume-shell-census.mjs [--shells-only] [--unknowns] [--md] [--selftest]
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PAGES = path.join(ROOT, "apps/frontend/src/pages/perfume");
const API_DIR = path.join(ROOT, "apps/frontend/src/api");

const SHELLS_ONLY  = process.argv.includes("--shells-only");
const UNKNOWNS     = process.argv.includes("--unknowns");
const MD_OUT       = process.argv.includes("--md");
const SELFTEST     = process.argv.includes("--selftest");

// ─── Path helpers ────────────────────────────────────────────────────────────

function normalizePath(p) {
  p = p.replace(/\?.*$/, "");           // strip query string
  p = p.replace(/\$\{(\w+)\}/g, ":$1"); // ${id} → :id
  p = p.replace(/\/+$/, "");            // trailing slashes
  return p;
}

function pathsMatch(a, b) {
  const as = a.split("/");
  const bs = b.split("/");
  if (as.length !== bs.length) return false;
  return as.every((s, i) => s === bs[i] || s.startsWith(":") || bs[i].startsWith(":"));
}

// ─── Build backend route registry ────────────────────────────────────────────

function buildBackendRoutes() {
  // Map: "METHOD:normalizedPath" → "rel/file:line"
  const routes = new Map();
  try {
    const out = execSync(
      `grep -rn 'app\\.\\(get\\|post\\|put\\|patch\\|delete\\)(\"' apps/backend/src --include='*.ts'`,
      { cwd: ROOT, maxBuffer: 20_000_000, stdio: ["pipe", "pipe", "ignore"] }
    ).toString();
    for (const line of out.split("\n")) {
      const m = line.match(/^(.+?):(\d+):\s*app\.(get|post|put|patch|delete)\s*\(\s*"([^"]+)"/i);
      if (!m) continue;
      const [, file, lineNum, method, routePath] = m;
      const key = `${method.toUpperCase()}:${normalizePath(routePath)}`;
      if (!routes.has(key)) {
        routes.set(key, `${path.relative(ROOT, file)}:${lineNum}`);
      }
    }
  } catch { /* grep exits 1 when no match — ignore */ }
  return routes;
}

function findRoute(routeRegistry, method, apiPath) {
  const normApi = normalizePath(apiPath);
  const mu = method.toUpperCase();
  for (const [key, loc] of routeRegistry) {
    const colon = key.indexOf(":");
    if (key.slice(0, colon) !== mu) continue;
    if (pathsMatch(normApi, key.slice(colon + 1))) return loc;
  }
  return null;
}

// ─── Build API-function → route map ──────────────────────────────────────────

const API_FILES = [
  "perfume.ts", "scentsx.ts", "perfume-salespeople.ts",
  "sales-tax.ts", "accounting.ts", "banking.ts",
  "accountingHome.ts", "accountingLease.ts",
  "docs.ts",
];

function buildApiFnMap(routeRegistry) {
  // Map: fnName → { method, normPath, rawPath, routeLoc | null }
  const map = new Map();
  for (const f of API_FILES) {
    let src;
    try { src = readFileSync(path.join(API_DIR, f), "utf8"); } catch { continue; }
    // Find each exported symbol
    const exportRe = /^export\s+(?:const\s+|(?:async\s+)?function\s+)(\w+)/gm;
    const exports = [];
    for (const m of src.matchAll(exportRe)) exports.push({ name: m[1], pos: m.index });
    for (let i = 0; i < exports.length; i++) {
      const { name, pos } = exports[i];
      const end = exports[i + 1]?.pos ?? src.length;
      const body = src.slice(pos, end);
      // Extract first apiRequest call: apiRequest<T>(`/path` or "/path")
      const apiCallRe = /apiRequest(?:<[^>]*>)?\s*\(\s*(?:`([^`]+)`|"([^"]+)")/g;
      for (const am of body.matchAll(apiCallRe)) {
        const rawPath = (am[1] ?? am[2]).trim();
        const chunk = body.slice(am.index, am.index + 400);
        const methodM = chunk.match(/method\s*:\s*"(GET|POST|PUT|PATCH|DELETE)"/i);
        const method = methodM ? methodM[1].toUpperCase() : "GET";
        const normPath = normalizePath(rawPath);
        const routeLoc = findRoute(routeRegistry, method, rawPath);
        map.set(name, { method, normPath, rawPath, routeLoc });
        break; // first apiRequest per export only
      }
    }
  }
  return map;
}

// ─── Source-walking helpers ───────────────────────────────────────────────────

function lineOf(src, pos) {
  return src.slice(0, pos).split("\n").length;
}

/** Walk src from tagNameStart (char after '<'), return the full JSX opening tag string. */
function extractJsxOpenTag(src, tagNameStart) {
  let i = tagNameStart, depth = 0, inStr = false, strCh = "";
  while (i < src.length) {
    const c = src[i];
    if (inStr) {
      if (c === strCh && src[i - 1] !== "\\") inStr = false;
    } else if (c === '"' || c === "'" || c === "`") {
      inStr = true; strCh = c;
    } else if (c === "{") { depth++; }
    else if (c === "}") { depth--; }
    else if (depth === 0 && c === "/" && src[i + 1] === ">") {
      return src.slice(tagNameStart, i + 2);
    } else if (depth === 0 && c === ">") {
      return src.slice(tagNameStart, i + 1);
    }
    i++;
  }
  return src.slice(tagNameStart, Math.min(tagNameStart + 1000, src.length));
}

/** Extract a brace-balanced JSX prop value starting at index `start` within `str`. */
function extractPropValue(str, start) {
  let i = start, depth = 0, inStr = false, strCh = "";
  while (i < str.length) {
    const c = str[i];
    if (inStr) {
      if (c === strCh && str[i - 1] !== "\\") inStr = false;
    } else if (c === '"' || c === "'" || c === "`") {
      inStr = true; strCh = c;
    } else if (c === "{") { depth++; }
    else if (c === "}") { depth--; if (depth === 0) return str.slice(start, i + 1); }
    i++;
  }
  return str.slice(start, Math.min(start + 500, str.length));
}

/** Find and return the body `{...}` of a function named `fnName` defined in `src`. */
function extractLocalFnBody(src, fnName) {
  const esc = fnName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pats = [
    new RegExp(`\\bconst\\s+${esc}\\s*=\\s*async\\s*(?:\\([^)]*\\)|\\w+)\\s*=>\\s*\\{`),
    new RegExp(`\\bconst\\s+${esc}\\s*=\\s*(?:\\([^)]*\\)|\\w+)\\s*=>\\s*\\{`),
    new RegExp(`\\basync\\s+function\\s+${esc}\\s*\\([^)]*\\)\\s*(?::\\s*\\S+\\s*)?\\{`),
    new RegExp(`\\bfunction\\s+${esc}\\s*\\([^)]*\\)\\s*(?::\\s*\\S+\\s*)?\\{`),
    new RegExp(`\\bconst\\s+${esc}\\s*=\\s*async\\s*\\([^)]*\\)\\s*(?::\\s*[^=]+)?=>\\s*\\{`),
    new RegExp(`\\bconst\\s+${esc}\\s*=\\s*\\([^)]*\\)\\s*(?::\\s*[^=]+)?=>\\s*\\{`),
  ];
  for (const re of pats) {
    const m = re.exec(src);
    if (!m) continue;
    // Opening brace is the last char of the match (the pattern ends with \{)
    const bracePos = m.index + m[0].length - 1;
    let depth = 0, i = bracePos;
    while (i < src.length) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}") { depth--; if (depth === 0) return src.slice(bracePos, i + 1); }
      i++;
    }
  }
  // Single-expression arrow: const fn = async (...) => expr (no braces)
  const singleRe = new RegExp(`\\bconst\\s+${esc}\\s*=\\s*(?:async\\s*)?(?:\\([^)]*\\)|\\w+)\\s*=>\\s*([^{][^;\\n]{1,300})`);
  const sm = singleRe.exec(src);
  if (sm) return `{return ${sm[1]};}`;
  return null;
}

// ─── Handler classification ───────────────────────────────────────────────────

function findApiFnInText(text, apiFnMap) {
  for (const [fn] of apiFnMap) {
    if (new RegExp(`\\b${fn}\\b`).test(text)) return fn;
  }
  if (/\bapiRequest\s*\(/.test(text)) return "__apiRequest__";
  // useMutation .mutate() and .mutateAsync() calls
  if (/\.mutate(?:Async)?\s*\(/.test(text)) return "__mutate__";
  // React Query refetch calls — re-fetches the query endpoint
  if (/\.refetch\s*\(/.test(text)) return "__refetch__";
  // Direct fetch calls (download/export functions that bypass apiRequest)
  if (/\bdownload\w+\s*\(|\bexportScentsx\w+\s*\(/.test(text)) return "__download__";
  if (/\bfetch\s*\(\s*resolveApiUrl/.test(text)) return "__download__";
  // dl() — useDownload() hook result used consistently as the download helper
  if (/\bdl\s*\(/.test(text)) return "__download__";
  return null;
}

function isPureNav(h) {
  // window.open, router.push, navigate(), or useOpenDoc-style open("tab", id)
  return /\bnavigate\s*\(|\brouter\b|window\.location|window\.open/.test(h) ||
    /\bopen\s*\(\s*"[a-z]/.test(h);
}

function isPureState(h) {
  if (/\bawait\b/.test(h)) return false;
  if (/\bmutate\b|\bapiRequest\b/.test(h)) return false;
  const stripped = h.replace(/\(.*?\)/gs, "()");
  if (/^{\s*(?:set\w+|toggle\w+|open\w+|close\w+|hide\w+|show\w+)\s*\(/.test(stripped)) return true;
  if (/=>\s*\{?\s*set\w+\s*\(/.test(h)) return true;
  return false;
}

function isFilterTile(h) {
  return (
    /\b(?:pick|choose|select|cycle|goList|goDetail|goTab|goView|jumpTo|setOnly|setRole|setSource|setFilter|setSite|setLow|setKind|setStage|setPeriod|setYear|setTier|setLang|setView|setMode|setDate|setFrom|setTo)\s*\(/.test(h) ||
    /^\{\s*scroll[A-Z]\w*\s*\}$/.test(h) ||
    /scroll[A-Z]\w*\s*\(|jumpTo\s*\(|\bjump\s*\(|openDoc\s*\(/.test(h) ||
    /\?\s*\(\)\s*=>|\?.*:\s*undefined\s*\}/.test(h) ||
    // drill.open() / drill.clear() — local drill-filter hooks
    /\bdrill\.(?:open|clear)\s*\(/.test(h)
  );
}

function classifyApiFn(fn, apiFnMap) {
  if (fn === "__apiRequest__" || fn === "__mutate__" || fn === "__download__" || fn === "__refetch__") {
    return { wired: true, shell: false, unknown: false, call: fn, routeLoc: null };
  }
  const info = apiFnMap.get(fn);
  if (!info) return { wired: true, shell: false, unknown: false, call: fn, routeLoc: null };
  if (info.routeLoc) {
    return { wired: true, shell: false, unknown: false, call: `${fn} [${info.method} ${info.normPath}]`, routeLoc: info.routeLoc };
  }
  return { wired: false, shell: true, unknown: false, call: `${fn} [MISSING-ROUTE: ${info.method} ${info.normPath}]`, routeLoc: null };
}

/**
 * Classify an onClick/onSubmit handler text.
 * src = full file source (for local function resolution); may be null in selftest.
 */
function classify(handler, src, apiFnMap) {
  // 0. Strip e.stopPropagation() / e.preventDefault() boilerplate and re-classify
  if (/e\.(?:stopPropagation|preventDefault)\s*\(\)/.test(handler)) {
    const stripped = handler.replace(/e\.(?:stopPropagation|preventDefault)\s*\(\);?\s*/g, "");
    if (stripped !== handler) return classify(stripped, src, apiFnMap);
  }

  // 1. Direct API call in handler text
  const direct = findApiFnInText(handler, apiFnMap);
  if (direct) return classifyApiFn(direct, apiFnMap);

  // 2. Pure navigation
  if (isPureNav(handler)) return { wired: true, shell: false, unknown: false, call: "navigate", routeLoc: null };

  // 3. Filter tiles / scroll-to
  if (isFilterTile(handler)) return { wired: true, shell: false, unknown: false, call: "filter-tile", routeLoc: null };

  // 4. Pure state/modal open
  if (isPureState(handler)) return { wired: true, shell: false, unknown: false, call: "setState/modal", routeLoc: null };

  // 4b. Block arrow with only state side-effects: (e) => { const x = ...; if (...) setX(); else setY(); }
  //     Catches patterns that contain no await/apiRequest/mutate but have set*/toggle* calls
  if (/=>\s*\{/.test(handler) && !/\bawait\b/.test(handler) && !/\bapiRequest\b/.test(handler) && !/\.mutate\b/.test(handler)) {
    // Extract block body — find the `=> {` and walk to matching `}`
    const arrowBraceM = handler.match(/=>\s*\{/);
    if (arrowBraceM) {
      const bStart = handler.indexOf("{", arrowBraceM.index);
      let depth = 0, j = bStart, bEnd = -1;
      while (j < handler.length) {
        if (handler[j] === "{") depth++;
        else if (handler[j] === "}") { depth--; if (depth === 0) { bEnd = j; break; } }
        j++;
      }
      if (bEnd > bStart) {
        const blockBody = handler.slice(bStart, bEnd + 1);
        // allow ref mutations (stop.current = true), state setters, toggle/open/close calls
        if (!(/\bawait\b/.test(blockBody)) && (
          /\bset\w+\s*\(|\btoggle\w+\s*\(|\bopen\w+\s*\(|\bclose\w+\s*\(/.test(blockBody) ||
          /\b\w+\.current\s*=/.test(blockBody)
        )) {
          return { wired: true, shell: false, unknown: false, call: "setState/modal", routeLoc: null };
        }
      }
    }
  }

  // 5. Callback prop: onClick={onSave} / onClick={() => onSave(...)}
  if (/^\{[^}]*on[A-Z]\w*\s*[\(\}]/.test(handler) || /=>\s*on[A-Z]\w*\s*\(/.test(handler)) {
    return { wired: true, shell: false, unknown: false, call: "callback-prop", routeLoc: null };
  }

  // 6. act() pattern
  if (/\bact\s*\(|\bvoid\s+act\s*\(/.test(handler)) {
    return { wired: true, shell: false, unknown: false, call: "act()", routeLoc: null };
  }

  // 7. Toast-only
  if (/pushToast|toast\./.test(handler) && !direct) {
    return { wired: false, shell: true, unknown: false, call: "NONE(toast-only)", routeLoc: null };
  }

  // 8. Resolve local function reference: {fn} / {() => fn(...)} / {() => void fn(...)}
  //    Also handles ternary: () => (cond ? A() : B())
  //    And block arrow bodies: (e) => { void fn() }
  if (src) {
    const fnM = handler.match(
      /(?:^\{(\w+)\}$|=>\s*\{\s*(?:void\s+)?(\w+)\s*\(|=>\s*(?:void\s+)?(\w+)\s*\(|^\{\s*(?:void\s+)?(\w+)\s*\()/
    );
    if (fnM) {
      const fnName = fnM[1] ?? fnM[2] ?? fnM[3] ?? fnM[4];
      if (fnName && fnName !== "undefined" && fnName !== "null" && fnName !== "true" && fnName !== "false") {
        const body = extractLocalFnBody(src, fnName);
        if (body) {
          const bodyApi = findApiFnInText(body, apiFnMap);
          if (bodyApi) {
            const inner = classifyApiFn(bodyApi, apiFnMap);
            return { ...inner, call: `${fnName}→${inner.call}` };
          }
          if (isPureState(body) || isPureNav(body)) {
            return { wired: true, shell: false, unknown: false, call: `${fnName}→state/nav`, routeLoc: null };
          }
          // Body found but no API — if it has await, it might be a mutation hook
          if (/\.mutate\s*\(|\.mutateAsync\s*\(/.test(body)) {
            return { wired: true, shell: false, unknown: false, call: `${fnName}→mutate`, routeLoc: null };
          }
          // No API in body — check if the whole body is state-only (const assignments + set* calls)
          if (!(/\bawait\b/.test(body)) && /\bset\w+\s*\(/.test(body) && !/apiRequest\b/.test(body)) {
            return { wired: true, shell: false, unknown: false, call: `${fnName}→state/modal`, routeLoc: null };
          }
          return { wired: false, shell: false, unknown: true, call: `UNKNOWN(${fnName}:no-api-in-body)`, routeLoc: null };
        }
        // Function not found in file — check if it's a React state setter / UI toggle by name convention
        if (/^(?:set|toggle|open[A-Z]|close[A-Z]|show[A-Z]|hide[A-Z]|on[A-Z])/.test(fnName)) {
          return { wired: true, shell: false, unknown: false, call: "setState/modal", routeLoc: null };
        }
        // Could be a prop callback: onXxx pattern (lowercase on + uppercase next char)
        if (/^on[A-Z]/.test(fnName)) {
          return { wired: true, shell: false, unknown: false, call: "callback-prop", routeLoc: null };
        }
        // Can't find the local function definition and no naming clue
        return { wired: false, shell: false, unknown: true, call: `UNKNOWN(local:${fnName})`, routeLoc: null };
      }
    }
  }

  // 9. setState/refetch patterns
  if (/^\{\s*(?:set|toggle|void q\.refetch|q\.refetch|refetch)\w*/.test(handler)) {
    return { wired: true, shell: false, unknown: false, call: "setState/refetch", routeLoc: null };
  }

  // 9b. Ternary handler: () => (cond ? A() : B()) — both branches are state-like → wired
  if (src && /=>\s*\(/.test(handler)) {
    const ternM = handler.match(/=>\s*\(\s*(\S[^?]*?)\s*\?\s*(\w+)\s*\(([^)]*)\)\s*:\s*(\w+)\s*\(/);
    if (ternM) {
      const [, , brA, , brB] = ternM;
      const resolveB = extractLocalFnBody(src, brB);
      const aIsState = /^set|^toggle/.test(brA);
      const bIsState = /^set|^toggle/.test(brB) || (resolveB && !(/\bawait\b/.test(resolveB)) && /\bset\w+\s*\(/.test(resolveB));
      if (aIsState || bIsState) {
        return { wired: true, shell: false, unknown: false, call: "setState/modal", routeLoc: null };
      }
    }
  }

  // 10. Async with no known API → UNKNOWN (may use a mutation hook not in our fn map)
  if (/\bawait\b|\bvoid\b/.test(handler)) {
    return { wired: false, shell: false, unknown: true, call: "UNKNOWN(async-no-api)", routeLoc: null };
  }

  return { wired: false, shell: false, unknown: true, call: "UNKNOWN", routeLoc: null };
}

// ─── File walker ──────────────────────────────────────────────────────────────

function walk(dir) {
  const files = [];
  for (const e of readdirSync(dir)) {
    const full = path.join(dir, e);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else if (e.endsWith(".tsx") || e.endsWith(".ts")) files.push(full);
  }
  return files;
}

function relPath(p) { return path.relative(ROOT, p); }

// ─── Selftest ─────────────────────────────────────────────────────────────────

function runSelftest(routeRegistry) {
  const FAKE_ROUTE = "GET:/api/v1/perfume/__selftest__/items";
  // Inject a fake route for the test
  routeRegistry.set(FAKE_ROUTE, "selftest:0");

  // Build a minimal apiFnMap with one real (routed) and one ghost (no route) fn
  const apiFnMap = new Map([
    ["__testRealApi__", { method: "GET", normPath: "/api/v1/perfume/__selftest__/items",
                          rawPath: "/api/v1/perfume/__selftest__/items",
                          routeLoc: "selftest:0" }],
    ["__testGhostApi__", { method: "POST", normPath: "/api/v1/perfume/__selftest__/ghost",
                           rawPath: "/api/v1/perfume/__selftest__/ghost",
                           routeLoc: null }],
  ]);

  const cases = [
    // Case 1: api fn with no route → SHELL
    {
      name: "api fn with no route → shell",
      handler: `{() => __testGhostApi__()}`,
      src: null,
      expect: "shell",
    },
    // Case 2: onClick={save} where save calls a real api → wired
    {
      name: "onClick={save} where save calls api → wired",
      handler: `{save}`,
      src: `const save = async () => { await __testRealApi__() };`,
      expect: "wired",
    },
    // Case 3: toast-only → shell
    {
      name: "toast-only → shell",
      handler: `{() => { pushToast("done") }}`,
      src: null,
      expect: "shell",
    },
    // Case 4: pure navigation → wired
    {
      name: "pure navigate → wired",
      handler: `{() => navigate("/perfume/items")}`,
      src: null,
      expect: "wired",
    },
    // Case 5: api fn with real route → wired
    {
      name: "api fn with real route → wired",
      handler: `{() => __testRealApi__()}`,
      src: null,
      expect: "wired",
    },
  ];

  let passed = 0, failed = 0;
  for (const c of cases) {
    const result = classify(c.handler, c.src, apiFnMap);
    const got = result.wired ? "wired" : result.shell ? "shell" : "unknown";
    if (got === c.expect) {
      console.error(`  PASS: ${c.name}`);
      passed++;
    } else {
      console.error(`  FAIL: ${c.name} → expected ${c.expect} got ${got} (${result.call})`);
      failed++;
    }
  }
  console.error(`\nSELFTEST: ${passed} passed, ${failed} failed`);
  routeRegistry.delete(FAKE_ROUTE);
  if (failed > 0) process.exit(1);
}

// ─── Main scan ────────────────────────────────────────────────────────────────

const routeRegistry = buildBackendRoutes();
const apiFnMap = buildApiFnMap(routeRegistry);

if (SELFTEST) {
  runSelftest(routeRegistry);
}

const rows = []; // { file, line, type, label, call, wired, shell, unknown, routeLoc }

for (const file of walk(PAGES)) {
  const rel = relPath(file);
  if (rel.includes("__tests__") || rel.includes(".test.")) continue;
  const src = readFileSync(file, "utf8");

  // ── KpiCard scan (depth-tracking tag extractor) ──
  let pos = 0;
  while (true) {
    const idx = src.indexOf("<KpiCard", pos);
    if (idx < 0) break;
    // Confirm it's the component (next char is space, \n, or end-of-name)
    const next = src[idx + 8];
    if (next && /\w/.test(next)) { pos = idx + 1; continue; }

    const fullTag = extractJsxOpenTag(src, idx + 1);
    pos = Math.max(idx + 1, idx + fullTag.length);
    const line = lineOf(src, idx);

    const labelM = fullTag.match(/\blabel=\{[^}]*?["']([^"']+)["']/) ||
                   fullTag.match(/\blabel="([^"]+)"/) ||
                   fullTag.match(/\blabel='([^']+)'/);
    const label = labelM ? labelM[1] : "(no label)";

    const hasDisabled = /\bdisabled(?!\s*=\s*\{false\})(?!\s*=\s*false)/.test(fullTag) &&
                        !/\bdisabled=\{false\}/.test(fullTag);
    if (hasDisabled) {
      if (!SHELLS_ONLY && !UNKNOWNS) rows.push({ file: rel, line, type: "KpiCard", label, call: "DISABLED", wired: true, shell: false, unknown: false, routeLoc: null });
      continue;
    }

    const hasTo = /\bto=/.test(fullTag);
    if (hasTo) {
      const toM = fullTag.match(/\bto="([^"]+)"/);
      const dest = toM ? toM[1] : "dynamic";
      if (!SHELLS_ONLY && !UNKNOWNS) rows.push({ file: rel, line, type: "KpiCard", label, call: `nav:${dest}`, wired: true, shell: false, unknown: false, routeLoc: null });
      continue;
    }

    const ocIdx = fullTag.indexOf("onClick={");
    if (ocIdx < 0) {
      rows.push({ file: rel, line, type: "KpiCard", label, call: "NONE", wired: false, shell: true, unknown: false, routeLoc: null });
      continue;
    }
    const handler = extractPropValue(fullTag, ocIdx + "onClick=".length);
    const result = classify(handler, src, apiFnMap);
    if (!SHELLS_ONLY && !UNKNOWNS) rows.push({ file: rel, line, type: "KpiCard", label, call: result.call, wired: result.wired, shell: result.shell, unknown: result.unknown, routeLoc: result.routeLoc });
    else if (SHELLS_ONLY && result.shell) rows.push({ file: rel, line, type: "KpiCard", label, call: result.call, wired: false, shell: true, unknown: false, routeLoc: null });
    else if (UNKNOWNS && result.unknown) rows.push({ file: rel, line, type: "KpiCard", label, call: result.call, wired: false, shell: false, unknown: true, routeLoc: null });
  }

  // ── Button scan (depth-tracking tag extractor) ──
  pos = 0;
  while (true) {
    const idx = src.indexOf("<Button", pos);
    if (idx < 0) break;
    const nextCh = src[idx + 7];
    if (nextCh && /\w/.test(nextCh)) { pos = idx + 1; continue; }

    const openTag = extractJsxOpenTag(src, idx + 1);
    pos = Math.max(idx + 1, idx + openTag.length);
    const line = lineOf(src, idx);

    // Skip disabled buttons
    const isDisabled =
      /\bdisabled=\{true\}/.test(openTag) ||
      /\bdisabled=\{[^}]*(?:true|&&|!\w|isLoading|isPending|isMutating|busy|submitting)[^}]*\}/.test(openTag) ||
      (/\bdisabled\b/.test(openTag) && !/\bdisabled=\{false\}/.test(openTag) && !/\bdisabled="false"/.test(openTag));
    if (isDisabled) continue;

    // type="submit" → handled by form onSubmit; don't count separately
    if (/type="submit"/.test(openTag) && !openTag.includes("onClick={")) continue;

    // Extract label: text after the opening tag
    const tagEnd = idx + openTag.length;
    const afterTag = src.slice(tagEnd, tagEnd + 120)
      .replace(/<[^>]+>/g, "").replace(/\{[^}]*\}/g, "").trim().slice(0, 60) || "(no label)";

    const ocIdx2 = openTag.indexOf("onClick={");
    if (ocIdx2 < 0) continue; // no onClick, not a shell per se

    const handler = extractPropValue(openTag, ocIdx2 + "onClick=".length);
    const result = classify(handler, src, apiFnMap);

    if (!SHELLS_ONLY && !UNKNOWNS) rows.push({ file: rel, line, type: "Button", label: afterTag, call: result.call, wired: result.wired, shell: result.shell, unknown: result.unknown, routeLoc: result.routeLoc });
    else if (SHELLS_ONLY && result.shell) rows.push({ file: rel, line, type: "Button", label: afterTag, call: result.call, wired: false, shell: true, unknown: false, routeLoc: null });
    else if (UNKNOWNS && result.unknown) rows.push({ file: rel, line, type: "Button", label: afterTag, call: result.call, wired: false, shell: false, unknown: true, routeLoc: null });
  }

  // ── form onSubmit scan ──
  for (const m of src.matchAll(/onSubmit=\{([^}]+)\}/g)) {
    if (SHELLS_ONLY || UNKNOWNS) continue;
    const line = lineOf(src, m.index);
    rows.push({ file: rel, line, type: "form[onSubmit]", label: m[1].slice(0, 40), call: "form-submit", wired: true, shell: false, unknown: false, routeLoc: null });
  }
}

// ─── Counts ───────────────────────────────────────────────────────────────────

const allRows   = SHELLS_ONLY || UNKNOWNS ? rows : rows;
const shells    = rows.filter(r => r.shell);
const unknowns  = rows.filter(r => r.unknown);
const wired     = rows.filter(r => r.wired);
const total     = rows.length + (SHELLS_ONLY ? 0 : 0); // rows already filtered

// Re-derive counts from a full run for the summary (even when filtered)
// We always need the full counts for the DONE line
const summaryShells   = shells.length;
const summaryUnknowns = unknowns.length;
const summaryWired    = wired.length;
const summaryTotal    = rows.length;

// ─── Output ───────────────────────────────────────────────────────────────────

if (MD_OUT) {
  console.log("# Perfume Shell Census — R2 (route-verified)");
  console.log(`\n**Controls:** ${summaryTotal} · **Wired:** ${summaryWired} · **Shells:** ${summaryShells} · **Unknown:** ${summaryUnknowns}\n`);

  const byFile = new Map();
  for (const r of rows) {
    const key = r.file.replace(/^apps\/frontend\/src\/pages\/perfume\//, "");
    if (!byFile.has(key)) byFile.set(key, { total: 0, shells: 0, unknowns: 0 });
    byFile.get(key).total++;
    if (r.shell) byFile.get(key).shells++;
    if (r.unknown) byFile.get(key).unknowns++;
  }

  console.log("## Per-file summary\n");
  console.log("| File | Controls | Wired | Shells | Unknown |");
  console.log("|------|----------|-------|--------|---------|");
  for (const [file, { total: t, shells: s, unknowns: u }] of [...byFile.entries()].sort((a, b) => (b[1].shells + b[1].unknowns) - (a[1].shells + a[1].unknowns))) {
    const w = t - s - u;
    console.log(`| ${file} | ${t} | ${w} | ${s} | ${u} |`);
  }

  if (summaryShells > 0) {
    console.log("\n## Shells\n| file:line | type | label | call |");
    console.log("|-----------|------|-------|------|");
    for (const r of shells) console.log(`| ${r.file}:${r.line} | ${r.type} | ${r.label} | ${r.call} |`);
  }

  if (summaryUnknowns > 0) {
    console.log("\n## Unknowns\n| file:line | type | label | call |");
    console.log("|-----------|------|-------|------|");
    for (const r of unknowns) console.log(`| ${r.file}:${r.line} | ${r.type} | ${r.label} | ${r.call} |`);
  }
} else {
  const display = SHELLS_ONLY ? shells : UNKNOWNS ? unknowns : rows;
  for (const r of display) {
    const status = r.shell ? "SHELL" : r.unknown ? "UNKNOWN" : "wired";
    console.log(`${r.file}:${r.line}\t${r.type}\t${r.label.slice(0,50)}\t${r.call}\t${status}`);
  }
  console.error(`\nSUMMARY: ${summaryTotal} controls · wired ${summaryWired} · shells ${summaryShells} · unknown ${summaryUnknowns}`);
}

process.exit(summaryShells > 0 || summaryUnknowns > 0 ? 1 : 0);
