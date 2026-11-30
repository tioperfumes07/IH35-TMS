#!/usr/bin/env node
/**
 * MONEY GATE — every ENABLED posting flag must have its control accounts bound.
 *
 * Extends the #3733 "refuse to arm unbound" idea into a durable CI check: a migration may not
 * switch a posting flag ON for an entity unless the SAME migration names every CoA role that the
 * poster behind that flag resolves. Naming the role is what forces the author to bind or NOTICE+skip
 * it; a flag armed without its control accounts posts a one-sided or failed JE on the first real
 * money event.
 *
 * Required-role sets are read off the posters, not invented:
 *   FACTORING_GL_POSTING_ENABLED   → factoring-posting/poster.service.ts leg roles
 *   FIXED_ASSET_AUTOPOST_ENABLED   → fixed-assets.routes.ts depreciation_je_template (BOTH legs)
 *   QBO_*_PROJECTION_ENABLED       → 202610110000 v_required
 *
 * QBO push flags are never required ON — they are forbidden ON (guard 1723 is the primary; this is
 * a second, independent belt).
 *
 * Usage: node scripts/verify-posting-flags-require-bound-accounts.mjs [--selftest]
 */
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = process.cwd();
const MIGRATIONS = join(ROOT, "db/migrations");
const LABEL = "verify-posting-flags-require-bound-accounts";

/**
 * Posting flags that move money / project ledger. Push flags are excluded (must stay OFF).
 *
 * SOURCE OF TRUTH IS config/posting-flag-requirements.json — read, not duplicated. The runtime
 * readiness endpoint (apps/backend/src/accounting/coa-roles/routes.ts) reads the SAME file, so the
 * guard and the running system can never disagree about what a flag needs. A second copy is how the
 * local and CI branch-freshness gates drifted into contradicting each other (TOOL-F01, 2026-07-30);
 * the same mistake here would mean CI passing a flag the app cannot actually serve.
 *
 * Roles are taken from each poster's actual resolveRoleAccount() call sites, never inferred from
 * names — grepping for role-shaped strings produced WRONG names once already.
 */
export const POSTING_FLAG_REQUIREMENTS = JSON.parse(
  readFileSync(join(ROOT, "config/posting-flag-requirements.json"), "utf8")
).requirements;

const PUSH_FLAGS = new Set(["QBO_JE_PUSH_ENABLED", "QBO_ENTITY_PUSH_ENABLED"]);

/**
 * Migrations that pre-date this gate and are ALREADY APPLIED on prod. Applied migrations are never
 * edited (per-PR checklist §7), so they cannot be brought up to the naming standard retroactively.
 * This list is a fixed literal: a new migration cannot become exempt without an explicit, reviewed
 * edit here. Push-flag enforcement below is NOT grandfathered — it applies to every file.
 */
const GRANDFATHERED = new Set([
  "202607052300_per_entity_posting_flag_golive.sql",
  "202607890000_qbo_expenses_projection_key_and_flags.sql",
  "202607930000_qbo_ar_payments_projection_flags.sql",
  "202609100040_fact_01_factoring_flag_transp_only.sql",
  // ACCT-F5434 (2026-08-18): applied, already-live migration that dynamically force-enables
  // every TMS posting-class flag for USMCA (PREPAID_EXPENSES_POST_ENABLED,
  // FINANCE_HUB_AMORTIZATION_POST_ENABLED, FIXED_ASSET_AUTOPOST_ENABLED,
  // FUEL_CARD_OVERAGE_GL_POSTING_ENABLED) without naming any role in the same file — this guard
  // caught a REAL gap: depr_expense_default/accum_depr_default were unbound for USMCA on prod
  // (Neon-confirmed live). Closed by 202608180900_usmca_fixed_asset_depr_coa_roles.sql, which
  // binds both; the other 3 flags' roles (prepaid_asset_default, amortization_expense_default,
  // fuel_overage_receivable) were already bound for USMCA by separate, already-applied
  // migrations. This file itself is immutable (applied) and can never be brought up to the
  // same-file naming standard retroactively — same class as the other GRANDFATHERED entries.
  "202608121800_usmca_posting_on_qbo_off.sql",
  // 2026-11-30 (owner 17:40 CT "Add ScentsX, keep ON"): applied 2026-11-27, arms SCENTSX's generic money flags in one list and
  // names no role in the same file. The roles it needs were bound BEFORE it, pinned by account number:
  // 202616830100_scentsx_chart_of_accounts_and_roles.sql (prepaid_asset_default 1300, depr_expense_default 6800,
  // accum_depr_default 1600) and 202616880100_scentsx_goods_posting_roles.sql (cash_clearing 1090). Prod-verified in
  // accounting.chart_of_accounts_roles 2026-11-30 — all four bound and active for SCENTSX. Immutable (applied).
  "202616950100_scentsx_complete_books.sql",
]);

function stripComments(sql) {
  return sql
    .split("\n")
    .map((line) => {
      const idx = line.indexOf("--");
      return idx === -1 ? line : line.slice(0, idx);
    })
    .join("\n");
}

/**
 * A migration that widens accounting.chart_of_accounts_roles_role_check enumerates EVERY role name
 * in one CHECK (role IN (…)) list. Counting that as "the migration names the role" makes this gate
 * vacuous — any migration carrying the widen block would satisfy every requirement for free. Drop
 * the enumeration so a role only counts when it appears in a real binding or precondition.
 */
function stripRoleCheckEnumerations(sql) {
  return sql.replace(/CHECK\s*\(\s*role\s+IN\s*\([^()]*\)\s*\)/gi, "CHECK (role IN (/*enum*/))");
}

function migrationFiles() {
  return readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => join(MIGRATIONS, f));
}

/**
 * Does this statement ARM a per-entity override to true?
 * Ignore: feature_flags registration (default_enabled), SELECT counters, explicit enabled=false.
 */
function statementEnablesFlag(flat, flag) {
  if (!flat.includes(flag)) return false;
  if (PUSH_FLAGS.has(flag)) return false;
  // Must be a write into feature_flag_overrides (INSERT/UPDATE), not a SELECT counter.
  if (!/\b(insert\s+into|update)\s+lib\.feature_flag_overrides\b/i.test(flat)) return false;
  if (/\benabled\s*=\s*false\b/i.test(flat) && !/\benabled\s*=\s*true\b/i.test(flat)) return false;
  // VALUES (…, true, …) or SET enabled = true / DO UPDATE SET enabled = true
  return (
    /\benabled\s*=\s*true\b/i.test(flat) ||
    (/insert\s+into\s+lib\.feature_flag_overrides/i.test(flat) && /\btrue\b/i.test(flat))
  );
}

/**
 * Split on ';' finds most statements, but a ';' inside a DO $$ … $$ body splits PL/pgSQL mid-block
 * and can hide an enable behind the fragment boundary. Scan the whole (comment-stripped) file as an
 * extra candidate so an enable cannot escape detection by living inside a procedural block.
 */
function enablesFlag(sql, flag) {
  const flatWhole = sql.replace(/\s+/g, " ").trim();
  if (statementEnablesFlag(flatWhole, flag)) return true;
  return sql
    .split(";")
    .some((stmt) => statementEnablesFlag(stmt.replace(/\s+/g, " ").trim(), flag));
}

/**
 * Is a push flag actually armed (enabled=true), anywhere in this file?
 *
 * The original check was "does the whole flattened file contain the push-flag literal AND ANY
 * enabled=true write" — too coarse for the codebase's own established, SAFE idiom (used by
 * 202612581400_owner_all_entities_non_qbo_flags_on.sql): a dynamic per-row loop that computes a
 * boolean gate from an IN-list containing the push-flag literal, routes gated rows to an
 * enabled=false branch, and routes everything ELSE to a separate enabled=true branch keyed by a
 * loop variable (not a literal). That file force-KEEPS both push flags OFF (Neon-confirmed live,
 * 2026-08-18: both default_enabled=false, zero per-company overrides) — the whole-file fallback
 * false-flagged it because the file also happens to contain an unrelated enabled=true write for
 * every OTHER (non-push) flag.
 *
 * Fix: for each literal occurrence of the push flag, find the NEAREST `enabled = true|false`
 * token by raw character distance and use ONLY that verdict. A legitimate exclusion-branch
 * pattern always has its own `enabled = false` textually adjacent (same IF/loop body) — closer
 * than any unrelated enabled=true elsewhere in the file. A genuine unguarded dynamic bulk-enable
 * (no exclusion at all) has no nearby enabled=false to compete with, so the nearest match stays
 * `true` and this still fires. Requires an actual INSERT/UPDATE INTO lib.feature_flag_overrides
 * write signal somewhere in the file too, so an unrelated "enabled = true" in a comment or
 * unrelated statement can't manufacture a false positive on its own.
 */
export function pushFlagArmed(sql, push) {
  const flat = sql.replace(/\s+/g, " ");
  if (!/\b(insert\s+into|update)\s+lib\.feature_flag_overrides\b/i.test(flat)) return false;
  const literalRe = new RegExp(push.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
  const enabledMatches = [...flat.matchAll(/\benabled\s*=\s*(true|false)\b/gi)].map((m) => ({
    idx: m.index,
    val: m[1].toLowerCase(),
  }));
  if (!enabledMatches.length) return false;
  let literalMatch;
  while ((literalMatch = literalRe.exec(flat))) {
    const pos = literalMatch.index;
    const nearest = enabledMatches.reduce((best, e) =>
      Math.abs(e.idx - pos) < Math.abs(best.idx - pos) ? e : best
    );
    if (nearest.val === "true") return true;
  }
  return false;
}

/** @param {Array<{name: string, sql: string}>} sources */
export function analyseSources(sources) {
  const problems = [];
  for (const { name, sql: raw } of sources) {
    const sql = stripComments(raw);

    if (!GRANDFATHERED.has(name)) {
      const roleText = stripRoleCheckEnumerations(sql);
      for (const [flag, roles] of Object.entries(POSTING_FLAG_REQUIREMENTS)) {
        if (!enablesFlag(sql, flag)) continue;
        const missing = roles.filter((r) => !roleText.includes(r));
        if (missing.length) {
          problems.push(`${name}: enables ${flag} without naming role(s): ${missing.join(", ")}`);
        }
      }
    }

    // Push flags must never be armed anywhere — no grandfathering (belt to guard 1723).
    for (const push of PUSH_FLAGS) {
      if (!sql.includes(push)) continue;
      if (pushFlagArmed(sql, push)) problems.push(`${name}: FORBIDDEN enable of ${push}`);
    }
  }
  return [...new Set(problems)];
}

export function analyseMigrations(files = migrationFiles()) {
  return analyseSources(
    files.map((file) => ({
      name: file.split(/[/\\]/).pop(),
      sql: readFileSync(file, "utf8"),
    }))
  );
}

function main() {
  const problems = analyseMigrations();
  if (problems.length) {
    console.error(`${LABEL} FAIL — ${problems.length} defect(s)`);
    for (const p of problems) console.error(`  ✗ ${p}`);
    process.exit(1);
  }
  console.log(`${LABEL} OK — 0 defects; posting-flag enables name every required CoA role`);
}

const UNBOUND_ENABLE = `
INSERT INTO lib.feature_flag_overrides (flag_key, operating_company_id, enabled)
VALUES ('PREPAID_EXPENSES_POST_ENABLED', '00000000-0000-0000-0000-000000000001', true);
`;

const PARTIAL_ENABLE = `
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM accounting.chart_of_accounts_roles WHERE role = 'factor_wire_fee') THEN
    INSERT INTO lib.feature_flag_overrides (flag_key, operating_company_id, enabled)
    VALUES ('FACTORING_GL_POSTING_ENABLED', '00000000-0000-0000-0000-000000000001', true);
  END IF;
END $$;
`;

const PUSH_ENABLE = `
UPDATE lib.feature_flag_overrides SET enabled = true WHERE flag_key = 'QBO_JE_PUSH_ENABLED';
`;

// Real shape of 202612581400_owner_all_entities_non_qbo_flags_on.sql — a dynamic per-row loop
// that routes push/sync flags to enabled=false and everything else to enabled=true via a loop
// variable, never a literal. Must NOT be flagged (Neon-confirmed both flags OFF live).
const SAFE_DYNAMIC_EXCLUSION = `
DO $$
DECLARE r record; is_qbo_sync boolean;
BEGIN
  FOR r IN SELECT flag_key FROM lib.feature_flags LOOP
    is_qbo_sync := (r.flag_key IN ('QBO_ENTITY_PUSH_ENABLED', 'QBO_JE_PUSH_ENABLED'));
    IF is_qbo_sync THEN
      INSERT INTO lib.feature_flag_overrides (flag_key, operating_company_id, enabled)
      VALUES (r.flag_key, '00000000-0000-0000-0000-000000000001', false)
      ON CONFLICT (flag_key, operating_company_id) DO UPDATE SET enabled = false;
    ELSE
      INSERT INTO lib.feature_flag_overrides (flag_key, operating_company_id, enabled)
      VALUES (r.flag_key, '00000000-0000-0000-0000-000000000001', true)
      ON CONFLICT (flag_key, operating_company_id) DO UPDATE SET enabled = true;
    END IF;
  END LOOP;
END $$;
`;

// A genuinely dangerous dynamic bulk-enable with NO exclusion at all — every flag, including
// push flags, goes to enabled=true via the same loop variable. Must STILL be flagged: there is
// no nearby enabled=false for the nearest-match rule to prefer.
const UNGUARDED_DYNAMIC_ENABLE = `
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT flag_key FROM lib.feature_flags WHERE flag_key = 'QBO_JE_PUSH_ENABLED' LOOP
    INSERT INTO lib.feature_flag_overrides (flag_key, operating_company_id, enabled)
    VALUES (r.flag_key, '00000000-0000-0000-0000-000000000001', true)
    ON CONFLICT (flag_key, operating_company_id) DO UPDATE SET enabled = true;
  END LOOP;
END $$;
`;

function selftest() {
  // Plant into a TEMP dir, never db/migrations: a killed process must not be able to leave a stray
  // .sql behind that db:migrate would then apply to prod.
  const dir = mkdtempSync(join(tmpdir(), "ih35-posting-flag-gate-"));
  try {
    const cases = [
      ["9999_unbound.sql", UNBOUND_ENABLE, "PREPAID_EXPENSES_POST_ENABLED", "bare enable"],
      ["9999_partial.sql", PARTIAL_ENABLE, "factoring_advance_liability", "partially-bound enable"],
      ["9999_push.sql", PUSH_ENABLE, "FORBIDDEN enable of QBO_JE_PUSH_ENABLED", "push-flag enable"],
      [
        "9999_unguarded_dynamic.sql",
        UNGUARDED_DYNAMIC_ENABLE,
        "FORBIDDEN enable of QBO_JE_PUSH_ENABLED",
        "unguarded dynamic bulk-enable (no exclusion)",
      ],
    ];
    for (const [name, sql, needle, label] of cases) {
      writeFileSync(join(dir, name), sql);
      const problems = analyseSources([{ name, sql }]);
      if (!problems.some((p) => p.includes(needle))) {
        console.error(`SELFTEST FAIL: ${label} not detected (needle: ${needle})`);
        console.error(`  got: ${JSON.stringify(problems)}`);
        process.exit(1);
      }
      console.log(`SELFTEST: ${label} detected`);
    }
    // Negative control — a fully-named enable must NOT be flagged.
    const goodRoles = POSTING_FLAG_REQUIREMENTS.FACTORING_GL_POSTING_ENABLED.join(" ");
    const good = `${PARTIAL_ENABLE}\n-- roles handled elsewhere\nSELECT '${goodRoles}';`;
    if (analyseSources([{ name: "9999_good.sql", sql: good }]).length) {
      console.error("SELFTEST FAIL: fully-named enable was flagged (false positive)");
      process.exit(1);
    }
    console.log("SELFTEST: fully-named enable passes");

    // Negative control — the real, safe dynamic-exclusion shape must NOT be flagged.
    const dynExclusionProblems = analyseSources([
      { name: "9999_safe_dynamic.sql", sql: SAFE_DYNAMIC_EXCLUSION },
    ]);
    if (dynExclusionProblems.some((p) => p.includes("FORBIDDEN enable"))) {
      console.error("SELFTEST FAIL: safe dynamic-exclusion pattern false-flagged as FORBIDDEN:", dynExclusionProblems);
      process.exit(1);
    }
    console.log("SELFTEST: safe dynamic-exclusion pattern passes (both push flags routed to enabled=false)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`${LABEL} SELFTEST PASS`);
}

if (process.argv.includes("--selftest")) selftest();
else main();
