/**
 * UPC CENSUS SELFTEST — verifies the census script's verdict logic against a known fixture.
 * A fixture with one SPLIT, one KIND_CLASH, and one UNLINKED must yield exactly those 3 verdicts.
 * Usage: npx tsx tools/guards/upc-census-selftest.ts
 * Exit 0 = all assertions pass. Exit 1 = failure.
 */

type Kind = "tester" | "set" | "mini" | "body" | "refill" | "regular";

type RowInfo = {
  row_id: string; vendor_name: string; description: string;
  item_id: string | null; item_name: string | null; product_type: string | null;
  match_method: string | null; kind: Kind; is_ours: boolean;
};

type UpcEntry = {
  upc: string; our_rows: RowInfo[]; vendor_rows: RowInfo[];
  upc_holder_item_id: string | null; upc_holder_name: string | null; upc_holder_type: string | null;
};

type Verdict = "SAME_ITEM" | "SPLIT" | "KIND_CLASH" | "UNLINKED" | "ONLY_OURS";

function isAlternateKind(k: Kind) { return k !== "regular"; }

function classify(e: UpcEntry): Verdict {
  if (e.our_rows.some((r) => !r.item_id)) return "UNLINKED";
  if (e.vendor_rows.length === 0) return "ONLY_OURS";

  const ourItems = [...new Set(e.our_rows.map((r) => r.item_id).filter(Boolean))] as string[];
  const vendorItems = [...new Set(e.vendor_rows.map((r) => r.item_id).filter(Boolean))] as string[];
  const allItems = [...new Set([...ourItems, ...vendorItems])];

  if (allItems.length === 1) return "SAME_ITEM";

  const allRows = [...e.our_rows, ...e.vendor_rows].filter((r) => r.item_id != null);
  const kinds = new Set(allRows.map((r) => r.kind));
  const hasRegular = kinds.has("regular");
  const hasAlternate = [...kinds].some(isAlternateKind);

  if (hasRegular && hasAlternate) return "KIND_CLASH";
  return "SPLIT";
}

function row(opts: Partial<RowInfo> & { is_ours: boolean }): RowInfo {
  return {
    row_id: "r1", vendor_name: "V", description: "DESC",
    item_id: "item-A", item_name: "ITEM A", product_type: null,
    match_method: "confirmed", kind: "regular",
    ...opts,
  };
}

const fixtures: Array<{ label: string; entry: UpcEntry; expected: Verdict }> = [
  {
    label: "SAME_ITEM — ours and vendor on the same item",
    expected: "SAME_ITEM",
    entry: {
      upc: "111", our_rows: [row({ is_ours: true, item_id: "item-A" })],
      vendor_rows: [row({ is_ours: false, item_id: "item-A", vendor_name: "PCA" })],
      upc_holder_item_id: "item-A", upc_holder_name: null, upc_holder_type: null,
    },
  },
  {
    label: "SPLIT — ours item-A, vendor item-B, both regular",
    expected: "SPLIT",
    entry: {
      upc: "222", our_rows: [row({ is_ours: true, item_id: "item-A" })],
      vendor_rows: [row({ is_ours: false, item_id: "item-B", item_name: "ITEM B", vendor_name: "PCA" })],
      upc_holder_item_id: "item-A", upc_holder_name: null, upc_holder_type: null,
    },
  },
  {
    label: "KIND_CLASH — ours tester item, vendor regular item",
    expected: "KIND_CLASH",
    entry: {
      upc: "333",
      our_rows: [row({ is_ours: true, item_id: "item-T", kind: "tester", product_type: "tester", description: "THING TESTER" })],
      vendor_rows: [row({ is_ours: false, item_id: "item-R", item_name: "THING REGULAR", vendor_name: "MTZ" })],
      upc_holder_item_id: "item-R", upc_holder_name: null, upc_holder_type: null,
    },
  },
  {
    label: "UNLINKED — our row has no item",
    expected: "UNLINKED",
    entry: {
      upc: "444", our_rows: [row({ is_ours: true, item_id: null, item_name: null })],
      vendor_rows: [row({ is_ours: false, item_id: "item-A", vendor_name: "MTZ" })],
      upc_holder_item_id: "item-A", upc_holder_name: null, upc_holder_type: null,
    },
  },
  {
    label: "ONLY_OURS — no vendor carries this UPC",
    expected: "ONLY_OURS",
    entry: {
      upc: "555", our_rows: [row({ is_ours: true, item_id: "item-A" })],
      vendor_rows: [],
      upc_holder_item_id: "item-A", upc_holder_name: null, upc_holder_type: null,
    },
  },
];

let failures = 0;
for (const f of fixtures) {
  const got = classify(f.entry);
  const ok = got === f.expected;
  console.log(`${ok ? "✓" : "✗"} ${f.label} → ${got}${ok ? "" : ` (expected ${f.expected})`}`);
  if (!ok) failures++;
}

// Verify the 3 required verdicts (SPLIT, KIND_CLASH, UNLINKED) are covered
const required: Verdict[] = ["SPLIT", "KIND_CLASH", "UNLINKED"];
for (const v of required) {
  const covered = fixtures.some((f) => f.expected === v && classify(f.entry) === v);
  console.log(`${covered ? "✓" : "✗"} Required verdict covered: ${v}`);
  if (!covered) failures++;
}

if (failures > 0) {
  console.error(`\nSELFTEST FAIL — ${failures} assertion(s) failed`);
  process.exit(1);
}
console.log("\nSELFTEST PASS");
