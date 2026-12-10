/**
 * ITEM-ATTR-CONSENSUS SELFTEST
 * Fixture with 1 ITEM_WRONG, 1 LINE_WRONG, 1 SPLIT, 1 ASK → must yield exactly those 4 verdicts.
 * Usage: npx tsx tools/guards/item-attr-consensus-selftest.ts
 * Exit 0 = PASS. Exit 1 = FAIL.
 */

type Conc = "EDP" | "EDT" | "EXTRAIT" | "PARFUM" | "MIST" | "EDC" | null;
type Gender = "M" | "W" | "U" | null;
type Attr = "conc" | "gender" | "size_ml";
type Verdict = "ITEM_WRONG" | "LINE_WRONG" | "SPLIT" | "ASK";

type LineRec = {
  row_id: string; vendor_id: string; description: string;
  size_text: string | null; gender_override: string | null; item_id: string;
  parsed_conc: Conc; parsed_gender: Gender; parsed_size: number | null;
};

type ItemRec = { item_id: string; display_name: string; conc: Conc; gender: Gender; size_ml: number | null };

function normSize(ml: number | null): number | null {
  if (ml == null) return null;
  if (ml >= 95 && ml <= 125) return 100;
  return Math.round(ml);
}

function computeConsensus(item: ItemRec, attr: Attr, allLines: LineRec[]): Verdict {
  const counts = new Map<string, { lines: number; vendors: Set<string> }>();
  for (const r of allLines) {
    let val: string | null = null;
    if (attr === "conc") val = r.parsed_conc;
    else if (attr === "gender") val = r.parsed_gender;
    else { const ns = normSize(r.parsed_size); val = ns != null ? String(ns) : null; }
    if (val == null) continue;
    if (!counts.has(val)) counts.set(val, { lines: 0, vendors: new Set() });
    const e = counts.get(val)!; e.lines++; e.vendors.add(r.vendor_id);
  }

  let itemVal: string | null = null;
  if (attr === "conc") itemVal = item.conc;
  else if (attr === "gender") itemVal = item.gender;
  else { const ns = normSize(item.size_ml); itemVal = ns != null ? String(ns) : null; }

  const sorted = [...counts.entries()].sort((a, b) =>
    b[1].vendors.size !== a[1].vendors.size ? b[1].vendors.size - a[1].vendors.size : b[1].lines - a[1].lines);

  const top = sorted[0];
  const majorityValue = top?.[0] ?? null;
  const majorityLines = top?.[1].lines ?? 0;
  const majorityVendors = top?.[1].vendors.size ?? 0;

  // SPLIT: genuine size difference
  if (attr === "size_ml" && itemVal != null && majorityValue != null && itemVal !== majorityValue) {
    const rawItem = item.size_ml ?? 0;
    const rawMaj = parseFloat(majorityValue);
    if (Math.abs(rawItem - rawMaj) > 30 && majorityLines >= 3 && majorityVendors >= 2) return "SPLIT";
  }

  if (majorityValue == null || majorityLines < 3 || majorityVendors < 2) return "ASK";
  if (itemVal === majorityValue) return "LINE_WRONG";
  return "ITEM_WRONG";
}

function line(item_id: string, vendor_id: string, conc: Conc, gender: Gender, size: number | null): LineRec {
  return {
    row_id: "r", vendor_id, description: "", size_text: null, gender_override: null,
    item_id, parsed_conc: conc, parsed_gender: gender, parsed_size: size,
  };
}

// ── fixtures ─────────────────────────────────────────────────────────────────

const IT1 = "item-1"; // ITEM_WRONG: item says EDT, 4 vendor lines from 2+ vendors say EDP
const IT2 = "item-2"; // LINE_WRONG: item says EDP, majority of lines say EDP — TIO line said EDT
const IT3 = "item-3"; // SPLIT: item is 100ml but 3 vendor lines from 2 vendors say 200ml (diff > 30)
const IT4 = "item-4"; // ASK: only 2 lines, not enough consensus

const fixtures: Array<{ label: string; item: ItemRec; attr: Attr; lines: LineRec[]; expected: Verdict }> = [
  {
    label: "ITEM_WRONG — item says EDT, vendors say EDP (3 lines, 2 vendors)",
    item: { item_id: IT1, display_name: "THING", conc: "EDT", gender: "W", size_ml: 100 },
    attr: "conc",
    lines: [
      line(IT1, "V1", "EDP", "W", 100),
      line(IT1, "V1", "EDP", "W", 100),
      line(IT1, "V2", "EDP", "W", 100),
    ],
    expected: "ITEM_WRONG",
  },
  {
    label: "LINE_WRONG — item says EDP, vendors agree EDP, TIO line is wrong",
    item: { item_id: IT2, display_name: "THING2", conc: "EDP", gender: "M", size_ml: 50 },
    attr: "conc",
    lines: [
      line(IT2, "V1", "EDP", "M", 50),
      line(IT2, "V1", "EDP", "M", 50),
      line(IT2, "V2", "EDP", "M", 50),
      line(IT2, "OUR", "EDT", "M", 50), // our TIO line says EDT
    ],
    expected: "LINE_WRONG",
  },
  {
    label: "SPLIT — item is 100ml, vendors say 200ml (3 lines, 2 vendors, diff > 30)",
    item: { item_id: IT3, display_name: "THING3", conc: "EDP", gender: "W", size_ml: 100 },
    attr: "size_ml",
    lines: [
      line(IT3, "V1", "EDP", "W", 200),
      line(IT3, "V1", "EDP", "W", 200),
      line(IT3, "V2", "EDP", "W", 200),
    ],
    expected: "SPLIT",
  },
  {
    label: "ASK — only 2 lines, not enough to decide",
    item: { item_id: IT4, display_name: "THING4", conc: "EDT", gender: "W", size_ml: 75 },
    attr: "gender",
    lines: [
      line(IT4, "V1", "EDT", "M", 75),
      line(IT4, "V2", "EDT", "M", 75),
    ],
    expected: "ASK",
  },
];

let failures = 0;
for (const f of fixtures) {
  const got = computeConsensus(f.item, f.attr, f.lines);
  const ok = got === f.expected;
  console.log(`${ok ? "✓" : "✗"} ${f.label} → ${got}${ok ? "" : ` (expected ${f.expected})`}`);
  if (!ok) failures++;
}

// Verify all 4 required verdicts are covered
const required: Verdict[] = ["ITEM_WRONG", "LINE_WRONG", "SPLIT", "ASK"];
for (const v of required) {
  const covered = fixtures.some((f) => f.expected === v && computeConsensus(f.item, f.attr, f.lines) === v);
  console.log(`${covered ? "✓" : "✗"} Required verdict covered: ${v}`);
  if (!covered) failures++;
}

if (failures > 0) { console.error(`\nSELFTEST FAIL — ${failures} assertion(s) failed`); process.exit(1); }
console.log("\nSELFTEST PASS");
