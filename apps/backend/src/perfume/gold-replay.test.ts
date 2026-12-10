/**
 * GOLD REPLAY (L.78 Gate 1 — 12-09-2026, CC-2 owns).
 * Tests the REAL matcher against 2,717 hand-verified lines (docs/perfume/data/2026-12-10-gold-set-line-to-item.csv).
 * Memory removal: confirmed aliases + UPCs first seen on the gold lists are stripped before matching, so the engine must
 * read the line correctly, not recall a previous hand click.
 * Required: 0 WRONG LINKs. Rate < 90% auto-link flags the review queue — measured, not hidden.
 * Run before every merge that touches matching.ts / normalize.ts / desk.service.ts.
 * First measurement (12-09 prod dump): 90 wrong links (key 63, name 24, loose 3) — pending L.78 R-A/R-B engine fixes.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addItem, emptyIndex, matchLine, textKeyOf, type IndexItem, type MatchIndex } from "./matching.js";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { loadNameBrands } from "./desk.service.js";

// ── CSV parser (same logic as LEAD's CLI tool) ───────────────────────────────

function parseCsv(s: string): Record<string, string>[] {
  const out: string[][] = []; let row: string[] = [], f = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(f); out.push(row); row = []; f = ''; }
    else f += ch;
  }
  if (f || row.length) { row.push(f); out.push(row); }
  const h = out.shift()!; return out.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}

// ── Load gold set ────────────────────────────────────────────────────────────

const GOLD_CSV_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../docs/perfume/data/2026-12-10-gold-set-line-to-item.csv"
);

const goldRows = parseCsv(readFileSync(GOLD_CSV_PATH, "utf8"));
const goldListIds = [...new Set(goldRows.map((r) => r.list_id))];

// ── Integration test (real Postgres, skipIf not in CI) ───────────────────────

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("gold-replay (L.78 Gate 1 — real Postgres, read-only)", () => {
  let db: pg.Client;

  type GoldRow = {
    vendor_id: string;
    list_id: string;
    row_no: number;
    upc: string | null;
    sku: string | null;
    brand: string | null;
    description: string;
    size_text: string | null;
    gender_override: string | null;
  };

  let goldDbRows: Map<string, GoldRow>;
  let ix: MatchIndex;
  let byDisplayName: Map<string, string>;

  beforeAll(async () => {
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    // No BEGIN: this test is read-only.
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");

    // 1. Load brand normalization tables (must run before addItem so brand aliases are populated).
    await loadNameBrands(db as never);

    // 2. Build brand_aliases map.
    const ba = await db.query<{ alias: string; brand: string }>(`SELECT alias, brand FROM perfume.brand_aliases`);
    const brandAliases = Object.fromEntries(ba.rows.map((r) => [r.alias, r.brand]));

    // 3. Load all items into index (not stripped — only aliases and UPCs are stripped below).
    ix = emptyIndex(brandAliases);
    const items = await db.query<IndexItem & { identity_key: string; loose_key: string; display_name: string; size_ml: string | null }>(
      `SELECT id, brand, name, size_ml::text, conc, gender, flags, identity_key, loose_key, display_name
         FROM perfume.items WHERE merged_into_id IS NULL`
    );
    for (const i of items.rows) {
      addItem(ix, {
        id: i.id, brand: i.brand, name: i.name,
        sizeMl: i.size_ml == null ? null : Number(i.size_ml),
        conc: i.conc, gender: i.gender, flags: i.flags,
        identityKey: i.identity_key, looseKey: i.loose_key,
        displayName: i.display_name,
      });
    }

    // 4. Build display_name → item_id map (for expected-item lookup).
    byDisplayName = new Map<string, string>();
    for (const i of items.rows) byDisplayName.set(i.display_name, i.id);

    // 5. Load all UPCs, skipping those first_seen on a gold list (strip memory).
    const upcs = await db.query<{ upc: string; item_id: string; first_seen_list_id: string | null }>(
      `SELECT upc, item_id, first_seen_list_id FROM perfume.item_upcs`
    );
    const goldListSet = new Set(goldListIds);
    for (const u of upcs.rows) {
      if (u.first_seen_list_id && goldListSet.has(u.first_seen_list_id)) continue; // strip gold-list UPCs
      ix.byUpc.set(u.upc, u.item_id);
    }

    // 6. Fetch price_list_rows for all gold list_ids (to get vendor_id + parsed fields).
    const plrResult = await db.query<GoldRow & { row_no: number }>(
      `SELECT r.id, r.list_id, l.vendor_id, r.row_no, r.upc, r.sku, r.brand,
              r.description, r.size_text, r.gender_override
         FROM perfume.price_list_rows r
         JOIN perfume.price_lists l ON l.id = r.list_id
        WHERE r.list_id = ANY($1::uuid[])`,
      [goldListIds]
    );
    goldDbRows = new Map();
    for (const r of plrResult.rows) goldDbRows.set(`${r.list_id}|${r.row_no}`, r);

    // 7. Build set of text_keys to forget (confirmed aliases from gold vendor lines).
    const forgetText = new Set<string>();
    const forgetSku = new Set<string>();
    for (const r of plrResult.rows) {
      forgetText.add(`${r.vendor_id}|${textKeyOf({ brand: r.brand, description: r.description, size_text: r.size_text })}`);
      if (r.sku) forgetSku.add(`${r.vendor_id}|${r.sku}`);
    }

    // 8. Load all aliases, stripping those that came from gold lines.
    const aliases = await db.query<{ vendor_id: string; sku: string | null; text_key: string | null; item_id: string; method: string }>(
      `SELECT vendor_id, sku, text_key, item_id, method FROM perfume.item_aliases`
    );
    for (const a of aliases.rows) {
      if (a.sku) {
        const k = `${a.vendor_id}|${a.sku}`;
        if (!forgetSku.has(k)) ix.vendorSku.set(k, a.item_id);
      }
      if (a.text_key) {
        const k = `${a.vendor_id}|${a.text_key}`;
        if (forgetText.has(k)) continue; // strip gold-line memory
        ix.vendorText.set(k, a.item_id);
        if (a.method !== "confirmed") ix.vendorTextAuto.add(k);
      }
    }
  });

  afterAll(async () => {
    await db?.end().catch(() => {});
  });

  it("produces 0 WRONG LINKS across all 2,717 gold lines (L.78 Gate 1)", () => {
    type Cls = "1 RIGHT" | "2 REVIEW right offered" | "3 REVIEW right NOT offered" | "4 WRONG LINK" | "ROW NOT FOUND";
    type Result = { vendor: string; row: string; desc: string; expected: string; got: string; method: string | null; cls: Cls };

    const results: Result[] = [];

    for (const g of goldRows) {
      const r = goldDbRows.get(`${g.list_id}|${g.row}`);
      if (!r) {
        results.push({ vendor: g.vendor, row: g.row, desc: g.description, expected: g.expected_item, got: "", method: null, cls: "ROW NOT FOUND" });
        continue;
      }

      const m = matchLine(ix, r.vendor_id, {
        upc: r.upc, sku: r.sku, description: r.description,
        brand: r.brand, size_text: r.size_text, gender: r.gender_override,
      }, { allowNewItem: false });

      const expectedId = byDisplayName.get(g.expected_item);
      const gotId = m.itemId;
      const gotName = gotId ? (ix.items.get(gotId)?.displayName ?? gotId) : "";

      let cls: Cls;
      if (m.status === "matched" && gotId && (gotId === expectedId || gotName === g.expected_item)) {
        cls = "1 RIGHT";
      } else if (m.status === "matched") {
        cls = "4 WRONG LINK";
      } else if (m.suggestions.some((s) => s.item_id === expectedId || s.display_name === g.expected_item)) {
        cls = "2 REVIEW right offered";
      } else {
        cls = "3 REVIEW right NOT offered";
      }

      results.push({ vendor: g.vendor, row: g.row, desc: g.description, expected: g.expected_item, got: gotName, method: m.method, cls });
    }

    // Per-vendor table (always printed, regardless of pass/fail).
    const tab = new Map<string, Record<Cls, number>>();
    const CLASSES: Cls[] = ["1 RIGHT", "2 REVIEW right offered", "3 REVIEW right NOT offered", "4 WRONG LINK", "ROW NOT FOUND"];
    for (const x of results) {
      const v = tab.get(x.vendor) ?? Object.fromEntries(CLASSES.map((c) => [c, 0])) as Record<Cls, number>;
      v[x.cls]++;
      tab.set(x.vendor, v);
    }
    console.log("\n=== GOLD REPLAY PER-VENDOR TABLE ===");
    console.log(["vendor".padEnd(50), ...CLASSES.map((c) => c.padEnd(28))].join(" | "));
    for (const [v, m] of tab) {
      console.log([v.slice(0, 50).padEnd(50), ...CLASSES.map((c) => String(m[c]).padEnd(28))].join(" | "));
    }
    const tot = Object.fromEntries(CLASSES.map((c) => [c, results.filter((x) => x.cls === c).length])) as Record<Cls, number>;
    console.log(["TOTAL".padEnd(50), ...CLASSES.map((c) => String(tot[c]).padEnd(28))].join(" | "));

    const autoLinkRate = results.length > 0 ? (tot["1 RIGHT"] / results.length * 100).toFixed(1) : "0.0";
    console.log(`\nauto-link rate: ${autoLinkRate}% (target ≥ 90%)`);
    console.log(`wrong links: ${tot["4 WRONG LINK"]} (required: 0)`);

    // Print wrong link details for diagnosis.
    const wrongLinks = results.filter((x) => x.cls === "4 WRONG LINK");
    if (wrongLinks.length > 0) {
      console.log("\n=== WRONG LINKS (first 20) ===");
      for (const x of wrongLinks.slice(0, 20)) {
        console.log(`  [${x.method}] ${x.vendor.slice(0, 30)} row ${x.row}: "${x.desc}" → expected "${x.expected}" got "${x.got}"`);
      }
    }

    // Gate: 0 wrong links required.
    expect(tot["4 WRONG LINK"], `${tot["4 WRONG LINK"]} wrong links found (expected 0). See table above for details.`).toBe(0);
  });
});
