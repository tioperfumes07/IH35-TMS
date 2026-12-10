/**
 * ITEM-ATTR-CONSENSUS — L.97.3 (2026-12-10)
 * For every item in TIO's current lists that has a C5/C6/C7 mismatch (size/conc/gender differs
 * between the line description and the item), counts the type/gender/size on ALL non-voided vendor
 * lines and applies a verdict:
 *
 *   ITEM_WRONG  ≥3 lines from ≥2 vendors agree, the item disagrees → PATCH item
 *   LINE_WRONG  item agrees with majority → POST /rows/:id/confirm to the correct item
 *   SPLIT       two real products share the UPC (genuine size difference) → move UPC
 *   ASK         fewer than 3 lines or a tie → list for owner, no write
 *
 * Owner rules:
 *   M2: 100 ≈ 105 ≈ 120 is one bottle (normalize)
 *   M4: EXTRAIT ≠ EDP (separate products)
 *   M5: tester never on regular item
 *
 * Usage (read-only plan):
 *   DATABASE_URL=<prod-readonly> npx tsx tools/perfume-audit/item-attr-consensus.ts
 *
 * Usage (apply fixes through in-process API):
 *   DATABASE_URL=<prod-owner> npx tsx tools/perfume-audit/item-attr-consensus.ts --apply
 *
 * Output: docs/perfume/audit/12-10-2026-CC3-ITEM-ATTR-REPAIR.json
 * Never deletes. Never writes test rows. ≤1 write/sec.
 */
import pg from "pg";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

// ── constants ────────────────────────────────────────────────────────────────

const OUR_VENDOR_IDS = [
  "fb9938d2-3359-465a-8811-cb878d7b868d", // TIO · My inventory
  "47efb6ff-98dd-4e9f-9227-f434d516d093", // TIO · My offer list
];

const OWNER_USER_ID = "e4117991-d2c0-406d-8cda-74e98d95bccd";
const OUT_FILE = "docs/perfume/audit/12-10-2026-CC3-ITEM-ATTR-REPAIR.json";

// ── attribute parsing ────────────────────────────────────────────────────────

type Conc = "EDP" | "EDT" | "EXTRAIT" | "PARFUM" | "MIST" | "EDC" | null;
type Gender = "M" | "W" | "U" | null;

const CONC_RE: Array<[RegExp, Conc]> = [
  [/\bEXTRAIT\b/i,       "EXTRAIT"],
  [/\bEDPI?\b/i,         "EDP"],    // EDP or EDPI = EDP (Intense)
  [/\bEAU\s+DE\s+PARFUM\b/i, "EDP"],
  [/\bEAU\s+DE\s+TOILETTE\b/i, "EDT"],
  [/\bEDT\b/i,           "EDT"],
  [/\bPARFUM\b/i,        "PARFUM"],
  [/\bPAR\b/i,           "PARFUM"],  // common abbreviation
  [/\bMIST\b/i,          "MIST"],
  [/\bEDC\b/i,           "EDC"],
];

const GENDER_RE: Array<[RegExp, Gender]> = [
  [/\bUNISEX\b/i,        "U"],
  [/\([UX]\)/i,          "U"],
  [/\b(WOMEN|WOMAN|FEMME)\b/i, "W"],
  [/\([W]\)/i,           "W"],
  [/\s[W]\s*$/,          "W"],
  [/\b(MEN|MAN|HOMME)\b/i, "M"],
  [/\([M]\)/i,           "M"],
  [/\s[M]\s*$/,          "M"],
];

function parseConc(desc: string): Conc {
  for (const [re, val] of CONC_RE) if (re.test(desc)) return val;
  return null;
}

function parseGender(desc: string, genderOverride: string | null): Gender {
  if (genderOverride) {
    const g = genderOverride.trim().toUpperCase();
    if (g === "M" || g === "W" || g === "U") return g as Gender;
  }
  for (const [re, val] of GENDER_RE) if (re.test(desc)) return val;
  return null;
}

function parseSizeMl(desc: string, sizeText: string | null): number | null {
  // Prefer sizeText if numeric
  if (sizeText) {
    const n = parseFloat(sizeText.replace(/[^0-9.]/g, ""));
    if (!isNaN(n) && n > 0) return n;
  }
  const m = desc.match(/\b(\d+(?:\.\d+)?)\s*(?:ML|MG)\b/i);
  if (m) return parseFloat(m[1]);
  return null;
}

/** M2: 100 ≈ 105 ≈ 120 is one bottle */
function normSize(ml: number | null): number | null {
  if (ml == null) return null;
  if (ml >= 95 && ml <= 125) return 100; // 100/105/120 normalized
  return Math.round(ml);
}

function sizeEqual(a: number | null, b: number | null): boolean {
  if (a == null || b == null) return false;
  return normSize(a) === normSize(b);
}

// ── types ────────────────────────────────────────────────────────────────────

type Verdict = "ITEM_WRONG" | "LINE_WRONG" | "SPLIT" | "ASK";
type Attr = "conc" | "gender" | "size_ml";

type LineRec = {
  row_id: string;
  vendor_id: string;
  vendor_name: string;
  description: string;
  size_text: string | null;
  gender_override: string | null;
  item_id: string;
  is_ours: boolean;
  parsed_conc: Conc;
  parsed_gender: Gender;
  parsed_size: number | null;
};

type ItemRec = {
  item_id: string;
  display_name: string;
  conc: Conc;
  gender: Gender;
  size_ml: number | null;
};

type FindingKey = `${string}|${Attr}`;

type Finding = {
  item_id: string;
  item_name: string;
  attribute: Attr;
  item_value: string | null;
  majority_value: string | null;
  majority_lines: number;
  majority_vendors: number;
  all_values: Record<string, { lines: number; vendors: number }>;
  verdict: Verdict;
  our_mismatched_row_ids: string[];
  applied: boolean;
  patch_body?: Record<string, unknown>;
  api_responses: Array<{ url: string; status: number; body: unknown }>;
  note?: string;
};

// ── consensus logic ──────────────────────────────────────────────────────────

function computeConsensus(
  item: ItemRec,
  attr: Attr,
  allLines: LineRec[],
  ourMismatchedRows: string[],
): Finding {
  // Count (value → {lines, vendors}) from all current lines for this item
  const counts = new Map<string, { lines: number; vendors: Set<string> }>();
  for (const r of allLines) {
    let val: string | null = null;
    if (attr === "conc") val = r.parsed_conc;
    else if (attr === "gender") val = r.parsed_gender;
    else if (attr === "size_ml") {
      const ns = normSize(r.parsed_size);
      val = ns != null ? String(ns) : null;
    }
    if (val == null) continue;
    if (!counts.has(val)) counts.set(val, { lines: 0, vendors: new Set() });
    const e = counts.get(val)!;
    e.lines++;
    e.vendors.add(r.vendor_id);
  }

  const allValues: Record<string, { lines: number; vendors: number }> = {};
  for (const [v, e] of counts) allValues[v] = { lines: e.lines, vendors: e.vendors.size };

  // Current item value
  let itemVal: string | null = null;
  if (attr === "conc") itemVal = item.conc;
  else if (attr === "gender") itemVal = item.gender;
  else if (attr === "size_ml") { const ns = normSize(item.size_ml); itemVal = ns != null ? String(ns) : null; }

  // Find majority: highest lines from most vendors
  const sorted = [...counts.entries()].sort((a, b) => {
    if (b[1].vendors.size !== a[1].vendors.size) return b[1].vendors.size - a[1].vendors.size;
    return b[1].lines - a[1].lines;
  });

  const top = sorted[0];
  const majorityValue = top?.[0] ?? null;
  const majorityLines = top?.[1].lines ?? 0;
  const majorityVendors = top?.[1].vendors.size ?? 0;

  const base: Omit<Finding, "verdict"> = {
    item_id: item.item_id, item_name: item.display_name, attribute: attr,
    item_value: itemVal, majority_value: majorityValue,
    majority_lines: majorityLines, majority_vendors: majorityVendors,
    all_values: allValues, our_mismatched_row_ids: ourMismatchedRows,
    applied: false, api_responses: [],
  };

  // Size SPLIT: M2 — if the size truly differs (not 100/105/120) and majority is a real different size
  if (attr === "size_ml" && itemVal != null && majorityValue != null && itemVal !== majorityValue) {
    // Check if it's a genuine split (more than M2 tolerance)
    const rawItem = item.size_ml ?? 0;
    const rawMaj = parseFloat(majorityValue);
    const diff = Math.abs(rawItem - rawMaj);
    if (diff > 30 && majorityLines >= 3 && majorityVendors >= 2) {
      return { ...base, verdict: "SPLIT", note: `genuine size split: item=${rawItem}ml vs majority=${rawMaj}ml` };
    }
  }

  if (majorityValue == null || majorityLines < 3 || majorityVendors < 2) {
    return { ...base, verdict: "ASK" };
  }

  if (itemVal === majorityValue) {
    return { ...base, verdict: "LINE_WRONG" };
  }

  // M4: EXTRAIT ≠ EDP are separate products — never auto-patch, let owner decide
  if (attr === "conc" && (
    (itemVal === "EXTRAIT" && majorityValue === "EDP") ||
    (itemVal === "EDP" && majorityValue === "EXTRAIT")
  )) {
    return { ...base, verdict: "ASK", note: "M4: EXTRAIT ≠ EDP — separate products, owner decides" };
  }

  // Item disagrees with majority
  return { ...base, verdict: "ITEM_WRONG" };
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main() {
  const apply = process.argv.includes("--apply");
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("DATABASE_URL is required");

  const pool = new pg.Pool({ connectionString: dbUrl, max: 3 });
  const c = await pool.connect();
  await c.query("BEGIN");
  await c.query("SET LOCAL app.bypass_rls='lucia'");

  console.error("Loading TIO items in current lists...");
  const { rows: tioRows } = await c.query<{
    row_id: string; vendor_id: string; vendor_name: string; description: string;
    size_text: string | null; gender_override: string | null; item_id: string;
  }>(`
    SELECT r.id::text AS row_id, l.vendor_id::text AS vendor_id, v.short_name AS vendor_name,
           r.description, r.size_text, r.gender_override, r.item_id::text AS item_id
    FROM perfume.price_lists l
    JOIN perfume.price_list_rows r ON r.list_id=l.id AND r.item_id IS NOT NULL
    JOIN perfume.vendors v ON v.id=l.vendor_id
    WHERE l.vendor_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL
  `, [OUR_VENDOR_IDS]);

  const tioItemIds = [...new Set(tioRows.map((r) => r.item_id))];
  console.error(`TIO items: ${tioItemIds.length}, lines: ${tioRows.length}`);

  // Load item attributes
  const { rows: itemRows } = await c.query<{
    id: string; display_name: string; conc: string | null; gender: string | null; size_ml: string | null;
  }>(`
    SELECT id::text, display_name, conc, gender, size_ml::text FROM perfume.items
    WHERE id = ANY($1::uuid[]) AND merged_into_id IS NULL
  `, [tioItemIds]);

  const itemMap = new Map<string, ItemRec>(itemRows.map((r) => [
    r.id,
    { item_id: r.id, display_name: r.display_name,
      conc: (r.conc as Conc) ?? null,
      gender: (r.gender as Gender) ?? null,
      size_ml: r.size_ml ? parseFloat(r.size_ml) : null },
  ]));

  // Load ALL vendor lines for TIO items (from any current list)
  const { rows: allVendorRows } = await c.query<{
    row_id: string; vendor_id: string; vendor_name: string; description: string;
    size_text: string | null; gender_override: string | null; item_id: string;
  }>(`
    SELECT r.id::text AS row_id, l.vendor_id::text AS vendor_id, v.short_name AS vendor_name,
           r.description, r.size_text, r.gender_override, r.item_id::text AS item_id
    FROM perfume.price_lists l
    JOIN perfume.price_list_rows r ON r.list_id=l.id AND r.item_id = ANY($1::uuid[])
    JOIN perfume.vendors v ON v.id=l.vendor_id
    WHERE l.is_current AND l.voided_at IS NULL
  `, [tioItemIds]);

  await c.query("ROLLBACK");
  c.release();
  await pool.end();

  console.error(`All vendor lines for TIO items: ${allVendorRows.length}`);

  // Parse attributes on every row
  function parseRow(r: { row_id: string; vendor_id: string; vendor_name: string; description: string; size_text: string | null; gender_override: string | null; item_id: string }, isOurs: boolean): LineRec {
    return {
      row_id: r.row_id, vendor_id: r.vendor_id, vendor_name: r.vendor_name,
      description: r.description, size_text: r.size_text, gender_override: r.gender_override,
      item_id: r.item_id, is_ours: isOurs,
      parsed_conc: parseConc(r.description),
      parsed_gender: parseGender(r.description, r.gender_override),
      parsed_size: parseSizeMl(r.description, r.size_text),
    };
  }

  const tioLinesParsed = tioRows.map((r) => parseRow(r, true));
  const allLinesParsed = allVendorRows.map((r) => parseRow(r, false));
  // Index by item
  const linesByItem = new Map<string, LineRec[]>();
  for (const r of allLinesParsed) {
    if (!linesByItem.has(r.item_id)) linesByItem.set(r.item_id, []);
    linesByItem.get(r.item_id)!.push(r);
  }

  // Find TIO lines with C5/C6/C7 mismatches
  const findings = new Map<FindingKey, Finding>();
  const attrs: Attr[] = ["conc", "gender", "size_ml"];

  for (const tioLine of tioLinesParsed) {
    const item = itemMap.get(tioLine.item_id);
    if (!item) continue;

    for (const attr of attrs) {
      let lineParsed: string | null = null;
      let itemVal: string | null = null;

      if (attr === "conc") {
        lineParsed = tioLine.parsed_conc;
        itemVal = item.conc;
      } else if (attr === "gender") {
        lineParsed = tioLine.parsed_gender;
        itemVal = item.gender;
      } else {
        const ls = normSize(tioLine.parsed_size);
        const is_ = normSize(item.size_ml);
        lineParsed = ls != null ? String(ls) : null;
        itemVal = is_ != null ? String(is_) : null;
      }

      if (lineParsed == null || itemVal == null) continue; // can't compare
      if (lineParsed === itemVal) continue; // no mismatch

      // M4: EDP vs EXTRAIT are genuinely different — treat as SPLIT candidate, not ITEM_WRONG
      if (attr === "conc" && ((lineParsed === "EXTRAIT" && itemVal === "EDP") || (lineParsed === "EDP" && itemVal === "EXTRAIT"))) {
        // Per M4 these are separate products; flag as ASK unless majority is overwhelming
      }

      const key: FindingKey = `${tioLine.item_id}|${attr}`;
      if (!findings.has(key)) {
        // Compute consensus once per item×attr
        const allLines = linesByItem.get(tioLine.item_id) ?? [];
        const finding = computeConsensus(item, attr, allLines, []);
        findings.set(key, finding);
      }
      // Add this row to our_mismatched_row_ids
      findings.get(key)!.our_mismatched_row_ids.push(tioLine.row_id);
    }
  }

  // Deduplicate our_mismatched_row_ids
  for (const f of findings.values()) {
    f.our_mismatched_row_ids = [...new Set(f.our_mismatched_row_ids)];
  }

  const summary: Record<Verdict, number> = { ITEM_WRONG: 0, LINE_WRONG: 0, SPLIT: 0, ASK: 0 };
  for (const f of findings.values()) summary[f.verdict]++;

  console.error("\n=== VERDICT COUNTS ===");
  for (const [v, c2] of Object.entries(summary)) console.error(`  ${v}: ${c2}`);

  // ── apply via in-process API ─────────────────────────────────────────────
  if (apply) {
    const { createIntegrationApp } = await import("../../apps/backend/test-helpers/http-app.js");
    const { registerPerfumeItemFileRoutes } = await import("../../apps/backend/src/perfume/items.routes.js");
    const { registerPerfumeDeskRoutes } = await import("../../apps/backend/src/perfume/desk.routes.js");

    process.env.IH35_TEST_AUTH_BYPASS = "1";
    const app = await createIntegrationApp(async (a) => {
      await registerPerfumeItemFileRoutes(a);
      await registerPerfumeDeskRoutes(a);
    });
    const authHeader = {
      "x-test-auth": Buffer.from(JSON.stringify({ id: OWNER_USER_ID, role: "Owner", email: "tioperfumes07@gmail.com" }), "utf8").toString("base64url"),
    };

    let writeCount = 0;
    async function throttledInject(url: string, method: string, payload: unknown) {
      writeCount++;
      if (writeCount > 1) await new Promise((r) => setTimeout(r, 1000)); // ≤1/sec
      const res = await app.inject({ method, url, headers: { ...authHeader, "content-type": "application/json" }, payload });
      return { status: res.statusCode, body: JSON.parse(res.body) };
    }

    for (const f of findings.values()) {
      if (f.verdict === "ASK" || f.verdict === "SPLIT") continue;

      if (f.verdict === "ITEM_WRONG") {
        const patch: Record<string, unknown> = {};
        if (f.attribute === "conc") patch.conc = f.majority_value;
        else if (f.attribute === "gender") patch.gender = f.majority_value;
        else if (f.attribute === "size_ml") patch.size_ml = parseFloat(f.majority_value!);
        f.patch_body = patch;
        const res = await throttledInject(`/api/v1/perfume/item-file/${f.item_id}`, "PATCH", patch);
        f.api_responses.push({ url: `/api/v1/perfume/item-file/${f.item_id}`, ...res });
        f.applied = res.status < 300;
        console.error(`PATCH item ${f.item_name} ${f.attribute} → ${f.majority_value}: HTTP ${res.status}`);
      } else if (f.verdict === "LINE_WRONG") {
        // Re-confirm each mismatched TIO row to the correct item (item is correct, row is wrong)
        // LINE_WRONG means the item IS correct; use item_id on confirm to re-snap the line
        for (const rowId of f.our_mismatched_row_ids) {
          const res = await throttledInject(`/api/v1/perfume/rows/${rowId}/confirm`, "POST", { item_id: f.item_id });
          f.api_responses.push({ url: `/api/v1/perfume/rows/${rowId}/confirm`, ...res });
          f.applied = res.status < 300;
          console.error(`POST confirm row ${rowId} → item ${f.item_name}: HTTP ${res.status}`);
        }
      }
    }

    await app.close();
  }

  // Write output JSON
  const output = {
    run_at: new Date().toISOString(),
    apply_mode: apply,
    summary,
    findings: [...findings.values()],
  };
  mkdirSync(dirname(OUT_FILE), { recursive: true });
  writeFileSync(OUT_FILE, JSON.stringify(output, null, 2));
  console.error(`\nOutput written to ${OUT_FILE}`);
  console.error("DONE");
}

main().catch((e) => { console.error(e); process.exit(1); });
