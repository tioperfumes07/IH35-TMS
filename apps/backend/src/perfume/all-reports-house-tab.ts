/**
 * L.160 (owner 2026-12-17 13:44 ET): "in the report by brand … if someone is cheaper than my cost i need that in yellow … my full
 * report in a single excel per tab … all reports must be complete and full … an export for selecting all reports or whichever one
 * i want in different tabs in a single excel."
 *
 * Tab "By house and brand" of the all-reports workbook — the owner's 12-2 design ("PERFUMES 008 LAREDO - REGULAR GOODS AND SETS - BY
 * HOUSE AND BRAND - MY COST vs CHEAPEST"), read live from the app:
 *  - Rows: the HK report in use, warehouse 008, pieces > 0; regular goods, sets and body products (testers, minis and gifts with
 *    purchase are left out as in the design: HK carries them at $0 cost). Grouped House → Brand → Kind, a pieces/value row per house.
 *  - My avg cost: the line's own, else the same HK number's on another warehouse of that report (the all-reports rule).
 *  - The 3 cheapest vendor lists in use (kind buy/both), ranked by price landed in Laredo (EXW: +10% tariff +$1 freight, up to
 *    $0.25 — L.120); per vendor: price, the desk's cushion tier, their selling price (price − cushion), selling − my cost and my
 *    margin at their selling price. A vendor selling below my cost is YELLOW; an EXW vendor's name/price is orange.
 *  - Then Vikram (Esperanza), Broadway, Omni, my list price and my margin at it.
 */
import type ExcelJS from "exceljs";
import type pg from "pg";
import { keepItem, wantTab, type AllReportsOptions } from "./all-reports-conditions.js";
import { getRules, tieredCushionCents, type DeskRules } from "./desk.service.js";
import { exwLabel, landedCents } from "./market-price.js";

/** Owner/licensee per brand — the 12-2 file's tab "Houses and sources" (checked 11-24-2026), plus the brands its Source column names. */
const HOUSES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["PUIG", ["CAROLINA HERRERA", "JEAN PAUL GAULTIER", "NINA RICCI", "PACO RABANNE"]],
  ["COTY", ["BEYONCE", "BURBERRY", "CALVIN KLEIN", "CHLOE", "DAVIDOFF", "GUCCI", "HUGO BOSS", "MARC JACOBS", "JOOP", "KATY PERRY"]],
  ["PROGBRANDS", ["CIELO", "PROGBRANDS"]],
  ["INTERPARFUMS", ["COACH", "DONNA KARAN", "GUESS", "HOLLISTER", "JIMMY CHOO", "KATE SPADE", "LACOSTE", "MONCLER", "MONTBLANC", "NAUTICA", "SALVATORE FERRAGAMO"]],
  ["EUROITALIA", ["MOSCHINO", "VERSACE", "MICHAEL KORS"]],
  ["SHISEIDO", ["ISSEY MIYAKE", "NARCISO RODRIGUEZ", "TORY BURCH"]],
  ["PERFUMES Y DISEÑO (PYD)", ["EL GANSO", "JESUS DEL POZO", "SCALPERS", "TOUS"]],
  ["DOLCE & GABBANA BEAUTY", ["DOLCE & GABBANA"]],
  ["VICTORIA'S SECRET", ["VICTORIA'S SECRET"]],
  ["ARMAF (STERLING PARFUMS)", ["ARMAF", "STERLING"]],
  ["L'ORÉAL LUXE", ["AZZARO", "CACHAREL", "GIORGIO ARMANI", "LANCOME", "MIU MIU", "MUGLER", "PRADA", "RALPH LAUREN", "VALENTINO", "YVES SAINT LAURENT"]],
  ["GIVE BACK BEAUTY", ["MERCEDES BENZ", "TOMMY HILFIGER"]],
  ["VICTORINOX", ["VICTORINOX SWISS ARMY", "VICTORINOX"]],
  ["PARLUX", ["BILLIE EILISH", "PARIS HILTON", "STEVE MADDEN"]],
  ["CLEAN BEAUTY COLLECTIVE", ["CLEAN"]],
  ["REVLON (ELIZABETH ARDEN)", ["ELIZABETH ARDEN", "GIORGIO BEVERLY HILLS", "JUICY COUTURE", "BEVERLY HILLS"]],
  ["MICHAEL MALUL (own house)", ["MICHAEL MALUL"]],
  ["SCENT BEAUTY", ["SABRINA CARPENTER"]],
  ["LVMH", ["BVLGARI"]],
  ["ORIENTICA (own house)", ["ORIENTICA"]],
  ["FLAVIA (own house)", ["FLAVIA"]],
  ["BOND NO.9 (own house)", ["BOND NO.9"]],
  ["LUXE BRANDS", ["ARIANA GRANDE"]],
  ["LATTAFA (own house)", ["LATTAFA"]],
  ["BHARARA (own house)", ["BHARARA"]],
  ["HERMES (own house)", ["HERMES"]],
  ["NOT VERIFIED", ["PEPE JEANS", "VICKY TIEL"]],
];
export const HOUSE_NOT_LISTED = "HOUSE NOT LISTED IN THE 12-2 FILE";
const ALIAS: Record<string, string> = {
  "SWISS ARMY": "VICTORINOX SWISS ARMY", "VICTORIAS SECRET": "VICTORIA'S SECRET", CH: "CAROLINA HERRERA", YSL: "YVES SAINT LAURENT",
  "D&G": "DOLCE & GABBANA", "DOLCE GABBANA": "DOLCE & GABBANA", JPG: "JEAN PAUL GAULTIER", ARMANI: "GIORGIO ARMANI", CK: "CALVIN KLEIN",
  BOSS: "HUGO BOSS", RABANNE: "PACO RABANNE", FERRAGAMO: "SALVATORE FERRAGAMO", "SWISS ARMY VICTORINOX": "VICTORINOX SWISS ARMY",
  MALUL: "MICHAEL MALUL", "BOND NO 9": "BOND NO.9", "MERCEDES-BENZ": "MERCEDES BENZ", DKNY: "DONNA KARAN",
};
const HOUSE_OF = new Map<string, string>(HOUSES.flatMap(([h, bs]) => bs.map((b) => [b, h] as [string, string])));
const HOUSE_ORDER = new Map<string, number>(HOUSES.map(([h], i) => [h, i]));

export const normBrand = (b: string | null | undefined): string => {
  const s = (b ?? "").toUpperCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
  return ALIAS[s] ?? s;
};
export const houseOf = (brand: string | null | undefined): string => HOUSE_OF.get(normBrand(brand)) ?? HOUSE_NOT_LISTED;

export type HouseKind = "Men" | "Women" | "Unisex" | "No gender" | `Set ${"Men" | "Women" | "Unisex" | "No gender"}` | "Body products";
const KIND_ORDER = ["Men", "Women", "Unisex", "No gender", "Set Men", "Set Women", "Set Unisex", "Set No gender", "Body products"];
/** The line's kind from the HK category (TESTERS / MINIS / GIFT WITH PURCHASE → null: not in this report), then the item's gender. */
export function kindOfLine(hkCategory: string | null, gender: string | null, flags: readonly string[] | null, name: string): HouseKind | null {
  const hk = (hkCategory ?? "").toUpperCase().replace(/\(\d+\)/g, "").trim();
  if (/^(TESTER|MINI|GIFT WITH PURCHASE|GWP)/.test(hk)) return null;
  const nm = name.toUpperCase();
  const g = ({ M: "Men", W: "Women", U: "Unisex" } as const)[(gender ?? "").toUpperCase() as "M" | "W" | "U"]
    ?? (/\b(MAN|MEN|HOMME)\b/.test(nm) ? "Men" : /\b(WOMAN|WOMEN|FEMME|LADY)\b/.test(nm) ? "Women" : "No gender");
  if (hk.startsWith("BODY")) return "Body products";
  const fl = new Set((flags ?? []).map((f) => f.toUpperCase()));
  if (hk.startsWith("SET") || fl.has("SET")) return `Set ${g}`;
  if (fl.has("TESTER") || fl.has("MINI")) return null;
  if (hk === "" || ["EDP", "EDT", "PARFUM", "EDC", "COLOGNE", "PERFUME", "EXTRAIT"].includes(hk)) return g;
  return null;
}

export type VendorOffer = { vendor: string; price_cents: number; exw_country: string | null; landed_cents: number; imported?: string | null };
/** The vendor cell: name · EXW country · the date its list in use was last imported (L.166). */
export function vendorCell(v: Pick<VendorOffer, "vendor" | "exw_country" | "imported">): string {
  const base = v.exw_country ? `${v.vendor} · ${exwLabel(v.exw_country)}` : v.vendor;
  return v.imported ? `${base} · imported ${v.imported}` : base;
}
/** The 3 cheapest vendors for an item, landed in Laredo (one row per vendor: its lowest line). */
export function cheapest3(rows: Array<{ vendor: string; price_cents: number; exw_country: string | null; imported?: string | null }>): VendorOffer[] {
  const best = new Map<string, VendorOffer>();
  for (const r of rows) {
    const o = { ...r, landed_cents: landedCents(r.price_cents, r.exw_country) };
    const cur = best.get(r.vendor);
    if (!cur || o.landed_cents < cur.landed_cents) best.set(r.vendor, o);
  }
  return [...best.values()].sort((a, b) => a.landed_cents - b.landed_cents || a.price_cents - b.price_cents || a.vendor.localeCompare(b.vendor)).slice(0, 3);
}
/** Their selling price = landed price − the desk's cushion tier (never below 0). */
export function sellingCents(landed: number, tiers: DeskRules["competitor_cushion_tiers"]): { cushion: number; selling: number } {
  const cushion = Math.min(landed, tieredCushionCents(landed, tiers));
  return { cushion, selling: landed - cushion };
}

const LAREDO = [
  ["La Esperanza Fragrances (Clasica / Versailles - Vikram)", "Vikram (Esperanza)"],
  ["Broadway (wholesale competition)", "Bdwy"],
  ["Omni (wholesale competition)", "Omni"],
] as const;
const MONEY = '"$"#,##0.00;[Red]-"$"#,##0.00;-';
const PCT = '0.0%;[Red]-0.0%;-';
const fill = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });
const F = { head: fill("FF1F3864"), house: fill("FFD9E1F2"), brand: fill("FFF2F2F2"), kind: fill("FFFAFAFA"), total: fill("FFFFF2CC"),
  low: fill("FFE2EFDA"), exw: fill("FFF8CBAD"), below: fill("FFFFFF00") };
export const BELOW_COST_ARGB = "FFFFFF00";

type Line = { item_number: string; item_id: string; product_name: string; qty: number; avg_cents: number | null; last_received: string | null;
  aging_days: number | null; hk_category: string | null; brand: string | null; gender: string | null; flags: string[] | null;
  size_ml: number | null; conc: string | null; display_name: string; upc: string | null };

export async function addHouseTab(wb: ExcelJS.Workbook, c: pg.PoolClient, o: AllReportsOptions): Promise<{ rows: number } | null> {
  if (!wantTab(o, "house")) return null;
  const rules = await getRules(c);
  const snap = (await c.query<{ id: string; label: string | null; as_of: string }>(
    `SELECT id::text, label, as_of::text FROM perfume.inventory_snapshots WHERE is_current AND voided_at IS NULL ORDER BY as_of DESC, imported_at DESC LIMIT 1`)).rows[0];
  const ws = wb.addWorksheet("By house and brand");
  if (!snap) { ws.getCell("A1").value = "No HK on-hand report in use."; return { rows: 0 }; }
  const lines = (await c.query<Line>(
    `SELECT l.item_number, l.item_id::text, l.product_name, l.qty::float8 AS qty,
            COALESCE(NULLIF(l.avg_cost_cents, 0), (SELECT max(x.avg_cost_cents) FROM perfume.inventory_snapshot_lines x
                     WHERE x.snapshot_id = l.snapshot_id AND x.item_number = l.item_number AND x.avg_cost_cents > 0))::int AS avg_cents,
            l.last_received_date::text AS last_received, l.aging_days, l.category AS hk_category,
            i.brand, i.gender, i.flags, i.size_ml::float8 AS size_ml, i.conc, i.display_name,
            (SELECT min(u.upc) FROM perfume.item_upcs u WHERE u.item_id = l.item_id) AS upc
       FROM perfume.inventory_snapshot_lines l JOIN perfume.items i ON i.id = l.item_id
      WHERE l.snapshot_id = $1 AND l.site = '008' AND l.qty > 0`, [snap.id])).rows;
  const kept = lines
    .map((l) => ({ ...l, kind: kindOfLine(l.hk_category, l.gender, l.flags, l.product_name), house: houseOf(l.brand), brandN: normBrand(l.brand) || "BRAND NOT IN NAME" }))
    .filter((l) => l.kind != null && keepItem(o, { brand: l.brand, gender: l.gender, flags: l.flags, size_ml: l.size_ml, display_name: l.display_name,
      item_number: l.item_number, upc: l.upc }));
  const ids = [...new Set(kept.map((l) => l.item_id))];
  // L.166 (owner 2026-12-17 16:06 CT): every vendor shows the date its list in use was last imported — the reports as well.
  const buy = ids.length ? (await c.query<{ item_id: string; vendor: string; price_cents: number; exw_country: string | null; imported: string | null }>(
    `SELECT r.item_id::text, coalesce(v.short_name, v.name) AS vendor, min(r.price_cents)::int AS price_cents, v.exw_country,
            to_char(max(l.imported_at) AT TIME ZONE 'America/Chicago', 'MM/DD/YYYY') AS imported
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL AND v.kind IN ('buy','both') AND v.archived_at IS NULL
        AND r.price_cents >= 100
      GROUP BY r.item_id, v.id, v.short_name, v.name, v.exw_country`, [ids])).rows : [];
  const lar = ids.length ? (await c.query<{ item_id: string; vendor: string; price_cents: number }>(
    `SELECT r.item_id::text, v.name AS vendor, min(r.price_cents)::int AS price_cents
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL AND v.kind = 'sell' AND v.archived_at IS NULL
        AND r.price_cents > 0 AND v.name = ANY($2::text[])
      GROUP BY r.item_id, v.name`, [ids, LAREDO.map(([n]) => n)])).rows : [];
  const offer = ids.length ? (await c.query<{ item_id: string; sku: string | null; price_cents: number }>(
    `SELECT r.item_id::text, NULLIF(btrim(r.sku), '') AS sku, r.price_cents
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) AND l.is_current AND l.voided_at IS NULL AND v.kind = 'offer' AND v.archived_at IS NULL AND r.price_cents > 0`,
    [ids])).rows : [];
  const buyBy = new Map<string, Array<{ vendor: string; price_cents: number; exw_country: string | null; imported: string | null }>>();
  for (const r of buy) { if (!buyBy.has(r.item_id)) buyBy.set(r.item_id, []); buyBy.get(r.item_id)!.push(r); }
  const larBy = new Map<string, number>(lar.map((r) => [`${r.item_id}|${r.vendor}`, r.price_cents]));
  const offerBy = new Map<string, number>(); const offerSku = new Map<string, number>();
  for (const r of offer) {
    offerBy.set(r.item_id, Math.min(r.price_cents, offerBy.get(r.item_id) ?? Infinity));
    if (r.sku) { const k = `${r.item_id}|${r.sku}`; offerSku.set(k, Math.min(r.price_cents, offerSku.get(k) ?? Infinity)); }
  }
  kept.sort((a, b) => (HOUSE_ORDER.get(a.house) ?? 999) - (HOUSE_ORDER.get(b.house) ?? 999) || a.house.localeCompare(b.house)
    || a.brandN.localeCompare(b.brandN) || KIND_ORDER.indexOf(a.kind!) - KIND_ORDER.indexOf(b.kind!) || a.product_name.localeCompare(b.product_name));

  const heads = ["Description", "SKU (HK #)", "UPC", "Size ml", "Type", "Kind", "Qty 008", "My avg cost", "Inventory value", "Last received", "Aging days"];
  for (const n of [1, 2, 3]) heads.push(`#${n} cheapest vendor`, `#${n} price (landed if EXW)`, `#${n} cushion`, `#${n} selling price`, `#${n} selling − my cost`, `#${n} my margin at their selling`);
  heads.push(...LAREDO.map(([, s]) => s), "My list price", "My list − my cost", "Margin % at my list");
  const NC = heads.length;
  const tiersTxt = rules.competitor_cushion_tiers.map((t) => `$${(t.cushion_cents / 100).toFixed(2)}${t.over_cents ? ` over $${(t.over_cents / 100).toFixed(0)}` : ""}`).join(", ");
  ws.getCell("A1").value = `PERFUMES — WAREHOUSE 008 LAREDO — REGULAR GOODS, SETS, BODY — BY HOUSE AND BRAND — MY COST vs THE 3 CHEAPEST VENDORS — ${snap.label ?? snap.as_of}`;
  ws.getCell("A1").font = { bold: true };
  ws.getCell("A2").value = `3 cheapest vendor lists in use, ranked by price landed in Laredo (EXW = +10% tariff +$1 freight, orange). Cushion (app rule): ${tiersTxt}. `
    + "Selling price = price − cushion. My margin at their selling = (their selling − my avg cost) ÷ their selling. YELLOW = that vendor sells below my cost. "
    + "Testers, minis and gifts with purchase are not in this tab (HK carries them at $0 cost).";
  ws.getCell("A2").font = { italic: true }; ws.getCell("A2").alignment = { wrapText: true, vertical: "top" }; ws.mergeCells(2, 1, 2, NC); ws.getRow(2).height = 45;
  const h = ws.getRow(3); h.values = heads; h.font = { bold: true, color: { argb: "FFFFFFFF" } }; h.alignment = { wrapText: true, vertical: "middle" }; h.height = 45;
  h.eachCell((cell) => { cell.fill = F.head; });
  const total = ws.getRow(4); total.getCell(1).value = "ALL HOUSES — pieces / value →"; total.font = { bold: true };
  for (let j = 1; j <= NC; j++) total.getCell(j).fill = F.total;
  let R = 5; let curH: string | null = null; let curB: string | null = null; let curK: string | null = null; let hRow = 0;
  const houseRows: Array<[number, number]> = [];
  const band = (label: string, f: ExcelJS.Fill, italic = false) => {
    const row = ws.getRow(R); row.getCell(1).value = label; row.font = italic ? { italic: true, color: { argb: "FF595959" } } : { bold: true };
    for (let j = 1; j <= NC; j++) row.getCell(j).fill = f; R++;
  };
  let below = 0;
  for (const l of kept) {
    if (l.house !== curH) { if (hRow) houseRows.push([hRow, R - 1]); curH = l.house; curB = curK = null; hRow = R; band(`${curH}   — pieces / value →`, F.house); }
    if (l.brandN !== curB) { curB = l.brandN; curK = null; band(curB, F.brand); }
    if (l.kind !== curK) { curK = l.kind; band(`   ${curK}`, F.kind, true); }
    const row = ws.getRow(R);
    const avg = l.avg_cents && l.avg_cents > 0 ? l.avg_cents : null;
    const flagsTxt = (l.flags ?? []).length ? ` ${(l.flags ?? []).join(" ")}` : "";
    const vals: Array<ExcelJS.CellValue> = [l.product_name, l.item_number, l.upc, l.size_ml, `${l.conc ?? ""}${flagsTxt}`.trim() || null, l.kind, l.qty,
      avg != null ? avg / 100 : null, avg != null ? { formula: `G${R}*H${R}`, result: (l.qty * avg) / 100 } : null, l.last_received, l.aging_days];
    const three = cheapest3(buyBy.get(l.item_id) ?? []);
    for (let n = 0; n < 3; n++) {
      const v = three[n];
      if (!v) { vals.push(null, null, null, null, null, null); continue; }
      const { cushion, selling } = sellingCents(v.landed_cents, rules.competitor_cushion_tiers);
      vals.push(vendorCell(v), v.landed_cents / 100, cushion / 100, selling / 100,
        avg != null ? (selling - avg) / 100 : null, avg != null && selling > 0 ? (selling - avg) / selling : null);
    }
    for (const [name] of LAREDO) { const p = larBy.get(`${l.item_id}|${name}`); vals.push(p != null ? p / 100 : null); }
    const my = offerSku.get(`${l.item_id}|${l.item_number}`) ?? offerBy.get(l.item_id) ?? null;
    vals.push(my != null ? my / 100 : null, my != null && avg != null ? (my - avg) / 100 : null, my != null && avg != null && my > 0 ? (my - avg) / my : null);
    row.values = vals;
    let anyBelow = false;
    for (let n = 0; n < 3; n++) {
      const c0 = 12 + n * 6; const v = three[n]; if (!v) continue;
      const { selling } = sellingCents(v.landed_cents, rules.competitor_cushion_tiers);
      if (avg != null && selling < avg) { for (let k = 0; k < 6; k++) row.getCell(c0 + k).fill = F.below; anyBelow = true; }
      else if (v.exw_country) { row.getCell(c0).fill = F.exw; row.getCell(c0 + 1).fill = F.exw; }
      else if (n === 0) for (let k = 0; k < 6; k++) row.getCell(c0 + k).fill = F.low;
    }
    if (anyBelow) below++;
    for (const j of [8, 9, 13, 14, 15, 16, 19, 20, 21, 22, 25, 26, 27, 28, 30, 31, 32, 33, 34]) row.getCell(j).numFmt = MONEY;
    for (const j of [17, 23, 29, 35]) row.getCell(j).numFmt = PCT;
    row.getCell(7).numFmt = "#,##0";
    R++;
  }
  if (hRow) houseRows.push([hRow, R - 1]);
  for (const [hr, end] of houseRows) {
    const row = ws.getRow(hr);
    row.getCell(7).value = { formula: `SUBTOTAL(9,G${hr + 1}:G${end})` }; row.getCell(9).value = { formula: `SUBTOTAL(9,I${hr + 1}:I${end})` };
    row.getCell(7).numFmt = "#,##0"; row.getCell(9).numFmt = MONEY;
  }
  total.getCell(7).value = { formula: `SUBTOTAL(9,G5:G${R - 1})` }; total.getCell(9).value = { formula: `SUBTOTAL(9,I5:I${R - 1})` };
  total.getCell(7).numFmt = "#,##0"; total.getCell(9).numFmt = MONEY;
  total.getCell(12).value = `${kept.length} lines · ${below} with a vendor below my cost (yellow)`;
  const widths = [52, 10, 15, 7, 12, 13, 8, 10, 12, 11, 7];
  for (let j = 1; j <= NC; j++) ws.getColumn(j).width = widths[j - 1] ?? ((j - 12) % 6 === 0 && j < 30 ? 16 : 10);
  ws.views = [{ state: "frozen", xSplit: 1, ySplit: 3 }];
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: Math.max(3, R - 1), column: NC } };
  return { rows: kept.length };
}
