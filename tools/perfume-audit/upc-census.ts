/**
 * UPC CENSUS — L.91.3 (2026-12-10)
 * Compares every UPC in our lists (TIO · My offer list + TIO · My inventory) against every
 * vendor line that carries the same UPC in a current list.
 *
 * Usage:
 *   DATABASE_URL=<prod-readonly-url> npx tsx tools/perfume-audit/upc-census.ts [out.csv]
 *
 * Output: CSV with one row per UPC (columns below).
 * Verdicts: SAME_ITEM | SPLIT | KIND_CLASH | UNLINKED | ONLY_OURS
 *
 * Re-runnable, read-only. Never writes to the database.
 */
import pg from "pg";
import { createWriteStream, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const OUR_VENDOR_IDS = [
  "fb9938d2-3359-465a-8811-cb878d7b868d", // TIO · My inventory
  "47efb6ff-98dd-4e9f-9227-f434d516d093", // TIO · My offer list
];

const TESTER_RE = /\b(tester|tstr)\b/i;
const SET_RE = /\bset\b/i;
const MINI_RE = /\b(mini|travel|sample)\b/i;
const BODY_RE = /\b(body\s*mist|body\s*spray|body\s*lotion|body\s*wash|shower|deodorant|deo\b)/i;
const REFILL_RE = /\b(refill|recharge)\b/i;

type Kind = "tester" | "set" | "mini" | "body" | "refill" | "regular";

function detectKind(productType: string | null, description: string): Kind {
  const pt = (productType ?? "").toLowerCase();
  if (TESTER_RE.test(pt) || TESTER_RE.test(description)) return "tester";
  if (SET_RE.test(pt) || (SET_RE.test(description) && !TESTER_RE.test(description))) return "set";
  if (MINI_RE.test(pt) || MINI_RE.test(description)) return "mini";
  if (BODY_RE.test(description)) return "body";
  if (REFILL_RE.test(pt) || REFILL_RE.test(description)) return "refill";
  return "regular";
}

function isTesterKind(k: Kind) { return k === "tester"; }
function isAlternateKind(k: Kind) { return k !== "regular"; }

type RowInfo = {
  row_id: string;
  vendor_name: string;
  description: string;
  item_id: string | null;
  item_name: string | null;
  product_type: string | null;
  match_method: string | null;
  kind: Kind;
  is_ours: boolean;
};

type UpcEntry = {
  upc: string;
  our_rows: RowInfo[];
  vendor_rows: RowInfo[];
  upc_holder_item_id: string | null;
  upc_holder_name: string | null;
  upc_holder_type: string | null;
};

type Verdict = "SAME_ITEM" | "SPLIT" | "KIND_CLASH" | "UNLINKED" | "ONLY_OURS";

function classify(e: UpcEntry): { verdict: Verdict; why: string } {
  const ourItems = [...new Set(e.our_rows.map((r) => r.item_id).filter(Boolean))] as string[];
  const vendorItems = [...new Set(e.vendor_rows.map((r) => r.item_id).filter(Boolean))] as string[];

  // UNLINKED: any of our rows has no item
  if (e.our_rows.some((r) => !r.item_id)) {
    return { verdict: "UNLINKED", why: "our line has no item_id" };
  }

  // ONLY_OURS: no vendor has this UPC
  if (e.vendor_rows.length === 0) {
    return { verdict: "ONLY_OURS", why: "no vendor carries this UPC" };
  }

  // Collect all distinct items (ours + vendor)
  const allItems = [...new Set([...ourItems, ...vendorItems])];

  if (allItems.length === 1) {
    return { verdict: "SAME_ITEM", why: "all lines on same item" };
  }

  // Multiple items — check for KIND_CLASH (tester vs regular)
  const allRows = [...e.our_rows, ...e.vendor_rows].filter((r) => r.item_id != null);
  const kinds = new Set(allRows.map((r) => r.kind));
  const hasRegular = kinds.has("regular");
  const hasAlternate = [...kinds].some(isAlternateKind);

  if (hasRegular && hasAlternate) {
    const alternateKinds = [...kinds].filter(isAlternateKind).join("/");
    return {
      verdict: "KIND_CLASH",
      why: `${alternateKinds} vs regular — owner M5: each kind on its own item`,
    };
  }

  // Authority: PCA = MTZ > others > HAZ
  const authorityOrder = ["PCA", "MTZ", "ELEGANCE", "ELEGANCE ARB", "JIZAN", "DARIELLE", "FRAGSENSE", "CLASSIC", "UNITED B2B", "HAZ"];
  const conflictDetails = allRows.map((r) => `${r.vendor_name}→${r.item_name ?? r.item_id}`).join("; ");
  return { verdict: "SPLIT", why: `items differ: ${conflictDetails}` };
}

function csvEscape(s: string | null | undefined): string {
  if (s == null) return "";
  const str = String(s);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

async function main() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("DATABASE_URL is required");

  const outFile = process.argv[2] ?? "docs/perfume/audit/12-10-2026-UPC-OURS-VS-VENDORS.csv";
  mkdirSync(dirname(outFile), { recursive: true });

  const client = new pg.Client({ connectionString: dbUrl });
  await client.connect();

  await client.query("BEGIN");
  await client.query("SET LOCAL app.bypass_rls='lucia'");

  console.error("Querying our rows...");
  const { rows: ourRawRows } = await client.query<{
    upc: string; row_id: string; vendor_name: string; description: string;
    item_id: string | null; item_name: string | null; product_type: string | null;
    match_method: string | null;
  }>(`
    SELECT r.upc, r.id::text AS row_id, v.short_name AS vendor_name,
           r.description, r.item_id::text AS item_id,
           i.display_name AS item_name, i.product_type, r.match_method
    FROM perfume.price_lists l
    JOIN perfume.price_list_rows r ON r.list_id = l.id AND r.upc IS NOT NULL
    JOIN perfume.vendors v ON v.id = l.vendor_id
    LEFT JOIN perfume.items i ON i.id = r.item_id AND i.merged_into_id IS NULL
    WHERE l.vendor_id = ANY($1::uuid[])
      AND l.is_current AND l.voided_at IS NULL
    ORDER BY r.upc, v.short_name
  `, [OUR_VENDOR_IDS]);

  console.error(`Our rows: ${ourRawRows.length}`);

  const ourUpcs = [...new Set(ourRawRows.map((r) => r.upc))];
  console.error(`Distinct UPCs: ${ourUpcs.length}`);

  console.error("Querying vendor rows...");
  const { rows: vendorRawRows } = await client.query<{
    upc: string; row_id: string; vendor_name: string; description: string;
    item_id: string | null; item_name: string | null; product_type: string | null;
    match_method: string | null;
  }>(`
    SELECT r.upc, r.id::text AS row_id, v.short_name AS vendor_name,
           r.description, r.item_id::text AS item_id,
           i.display_name AS item_name, i.product_type, r.match_method
    FROM perfume.price_lists l
    JOIN perfume.price_list_rows r ON r.list_id = l.id AND r.upc IS NOT NULL
    JOIN perfume.vendors v ON v.id = l.vendor_id
    LEFT JOIN perfume.items i ON i.id = r.item_id AND i.merged_into_id IS NULL
    WHERE l.vendor_id <> ALL($1::uuid[])
      AND l.is_current AND l.voided_at IS NULL
      AND r.upc = ANY($2::text[])
    ORDER BY r.upc, v.short_name
  `, [OUR_VENDOR_IDS, ourUpcs]);

  console.error(`Vendor rows: ${vendorRawRows.length}`);

  console.error("Querying UPC holders...");
  const { rows: holderRows } = await client.query<{
    upc: string; item_id: string; item_name: string; product_type: string | null;
  }>(`
    SELECT iu.upc, iu.item_id::text AS item_id, i.display_name AS item_name, i.product_type
    FROM perfume.item_upcs iu
    JOIN perfume.items i ON i.id = iu.item_id AND i.merged_into_id IS NULL
    WHERE iu.upc = ANY($1::text[])
  `, [ourUpcs]);

  await client.query("ROLLBACK");
  await client.end();

  const holderMap = new Map(holderRows.map((r) => [r.upc, r]));

  // Build UpcEntry map
  const upcMap = new Map<string, UpcEntry>();
  for (const upc of ourUpcs) {
    const holder = holderMap.get(upc);
    upcMap.set(upc, {
      upc,
      our_rows: [],
      vendor_rows: [],
      upc_holder_item_id: holder?.item_id ?? null,
      upc_holder_name: holder?.item_name ?? null,
      upc_holder_type: holder?.product_type ?? null,
    });
  }

  for (const r of ourRawRows) {
    const e = upcMap.get(r.upc)!;
    e.our_rows.push({
      row_id: r.row_id, vendor_name: r.vendor_name, description: r.description,
      item_id: r.item_id, item_name: r.item_name, product_type: r.product_type,
      match_method: r.match_method,
      kind: detectKind(r.product_type, r.description),
      is_ours: true,
    });
  }
  for (const r of vendorRawRows) {
    const e = upcMap.get(r.upc)!;
    if (e) {
      e.vendor_rows.push({
        row_id: r.row_id, vendor_name: r.vendor_name, description: r.description,
        item_id: r.item_id, item_name: r.item_name, product_type: r.product_type,
        match_method: r.match_method,
        kind: detectKind(r.product_type, r.description),
        is_ours: false,
      });
    }
  }

  // Classify and write CSV
  const out = createWriteStream(outFile);
  const header = [
    "upc", "verdict", "why", "kind",
    "our_vendors", "our_descriptions", "our_item_ids", "our_item_names",
    "our_match_methods",
    "vendor_vendors", "vendor_descriptions", "vendor_item_ids", "vendor_item_names",
    "upc_holder_item", "upc_holder_name",
  ];
  out.write(header.join(",") + "\n");

  const verdictCounts: Record<string, number> = {};
  const kindVerdictCounts: Record<string, Record<string, number>> = {};

  for (const [upc, e] of upcMap) {
    const { verdict, why } = classify(e);
    verdictCounts[verdict] = (verdictCounts[verdict] ?? 0) + 1;

    // Determine kind (from our rows first, then vendor)
    const allRows = [...e.our_rows, ...e.vendor_rows];
    const primaryKind = allRows[0]?.kind ?? "regular";
    if (!kindVerdictCounts[primaryKind]) kindVerdictCounts[primaryKind] = {};
    kindVerdictCounts[primaryKind][verdict] = (kindVerdictCounts[primaryKind][verdict] ?? 0) + 1;

    const row = [
      upc,
      verdict,
      why,
      primaryKind,
      [...new Set(e.our_rows.map((r) => r.vendor_name))].join("|"),
      [...new Set(e.our_rows.map((r) => r.description))].join("|"),
      [...new Set(e.our_rows.map((r) => r.item_id ?? ""))].join("|"),
      [...new Set(e.our_rows.map((r) => r.item_name ?? ""))].join("|"),
      [...new Set(e.our_rows.map((r) => r.match_method ?? ""))].join("|"),
      [...new Set(e.vendor_rows.map((r) => r.vendor_name))].join("|"),
      [...new Set(e.vendor_rows.map((r) => r.description))].join("|"),
      [...new Set(e.vendor_rows.map((r) => r.item_id ?? ""))].join("|"),
      [...new Set(e.vendor_rows.map((r) => r.item_name ?? ""))].join("|"),
      e.upc_holder_item_id ?? "",
      e.upc_holder_name ?? "",
    ].map(csvEscape);
    out.write(row.join(",") + "\n");
  }

  out.end();

  console.error("\n=== VERDICT COUNTS ===");
  for (const [v, c] of Object.entries(verdictCounts).sort()) {
    console.error(`  ${v}: ${c}`);
  }
  console.error("\n=== BY KIND × VERDICT ===");
  for (const [kind, vc] of Object.entries(kindVerdictCounts).sort()) {
    console.error(`  ${kind}:`);
    for (const [v, c] of Object.entries(vc).sort()) {
      console.error(`    ${v}: ${c}`);
    }
  }
  console.error(`\nCSV written to: ${outFile}`);
  console.error("DONE");
}

main().catch((e) => { console.error(e); process.exit(1); });
