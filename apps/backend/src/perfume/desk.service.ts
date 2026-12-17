/**
 * PERFUME-DESK service — the only writer of perfume.*. Owner-only (RLS + route guard). Never touches a
 * carrier table and never posts to the GL. Every amount is integer cents.
 */
import type { PoolClient } from "pg";
import ExcelJS from "exceljs";
import { addItem, compactKey, displayNameOf, distinctProductOf, emptyIndex, isProductCode, matchLine, productKind, similarity, suggest, type IndexItem, type LineIn, type MatchIndex } from "./matching.js";
import { productHouseIndex } from "./product-house.js";
import { BUILTIN_BRAND_ALIASES, canonicalBrand, categoryOf, identify, nameBrandIndex, setDeskBrands, setNameBrands, setProductHouses, looseKey, normalizeUpc, upcCheckDigitOk, SQL_UPC_CHECK_OK, SQL_UPC_NOT_REMOVED, vendorLineTail, type Identity } from "./normalize.js";
import { readCodedName } from "./mail/readers.js";
import { auditLink, median, type AuditFlag } from "./match-audit.js";
import { lineGender, offerCandidates, type OfferItem } from "./offer-review.js";
import { likelyLines, type CompetitorLine, type LineCandidate } from "./my-unlinked.js";
import { MIN_COST_CENTS } from "./accounts.service.js";
import { mergeItemInto } from "./items.service.js";
import { closeCents, costFromPrice, marginPct, markupPct, priceFromCost, rankOffers, type RoundDir, type RoundStep } from "./pricing.js";
import { exwTariffCents, landedCents as exwLandedCents, suggestPrice } from "./market-price.js";
import { marketInputs } from "./market-price.loader.js";

/* ---------------- rules ---------------- */

export type DeskRules = {
  round_step: RoundStep;
  round_dir: RoundDir;
  cushion_lo_cents: number;
  cushion_hi_cents: number;
  freight_lo_cents: number;
  freight_hi_cents: number;
  vendor_earn_pct: number;
  store_earn_pct: number;
  wholesale_targets_pct: number[];
  /** Cushion my suppliers give a competitor, by list price: the highest tier whose `over_cents` the price exceeds
   * applies. Owner 2026-11-12: ".25 under 10 dollars, .50 of items over 10 dollars, 1.00 of items over 30 dollars".
   * Used to estimate a competitor's cost, and from it the margin the competitor earns. */
  competitor_cushion_tiers: Array<{ over_cents: number; cushion_cents: number }>;
  /** Owner 2026-11-20 21:47 CT: I match the competitor's price less this much ("the .25 difference"). */
  match_under_cents: number;
  /** Owner 2026-11-27 15:40 CT: "so i can set different percentages for different products, exclusive, new launches, testers, mini,
   *  sets, etc. regular goods". My margin % per group (the desk's target price + the list analysis minimum margin) and the % I
   *  believe a vendor earns per group (Trading's sell-to price). A group with no % uses the tab's own %. */
  group_margins?: Partial<Record<MarginGroup, number | null>>;
  group_earn?: Partial<Record<MarginGroup, number | null>>;
  columns?: Record<string, string[]>;
  /** ROUND 180.3c: our own phones / e-mails / domains — never written onto a counterparty (our-identity.service.ts). */
  our_identity?: { phones?: string[]; emails?: string[]; domains?: string[] };
};
export const MARGIN_GROUPS = ["new_launch", "exclusive", "tester", "set", "mini", "regular"] as const;
export type MarginGroup = (typeof MARGIN_GROUPS)[number];
export const MARGIN_GROUP_LABEL: Record<MarginGroup, string> = { new_launch: "New launch", exclusive: "Exclusive", tester: "Tester", set: "Set", mini: "Mini", regular: "Regular" };
/** The item's margin group, first match wins: the owner's New launch / Exclusive marks, then the TESTER / SET / MINI flags, else Regular. */
export function marginGroupOf(it: { is_new_launch?: boolean | null; is_exclusive?: boolean | null; flags?: readonly string[] | null }): MarginGroup {
  const f = new Set(it.flags ?? []);
  if (it.is_new_launch) return "new_launch";
  if (it.is_exclusive) return "exclusive";
  if (f.has("TESTER")) return "tester";
  if (f.has("SET")) return "set";
  if (f.has("MINI")) return "mini";
  return "regular";
}
/** A group's % when the owner saved one (0–99), else the fallback. */
export function groupPct(map: Partial<Record<MarginGroup, number | null>> | undefined, g: MarginGroup, fallback: number): number {
  const v = map?.[g];
  return v != null && Number.isFinite(v) && v >= 0 && v < 100 ? v : fallback;
}
export const DEFAULT_RULES: DeskRules = {
  // Owner 2026-11-20 21:45 CT: "it rounds up, should not round ever in any money, unless I ask it to" — exact cents.
  round_step: "1", round_dir: "up", cushion_lo_cents: 25, cushion_hi_cents: 50, freight_lo_cents: 35, freight_hi_cents: 45,
  vendor_earn_pct: 16, store_earn_pct: 16, wholesale_targets_pct: [11, 12.5, 15], match_under_cents: 25,
  competitor_cushion_tiers: [{ over_cents: 0, cushion_cents: 25 }, { over_cents: 1000, cushion_cents: 50 }, { over_cents: 3000, cushion_cents: 100 }],
};

/** The cushion a supplier gives on an item at this list price under the tiers (0 when no tier applies). */
export function tieredCushionCents(priceCents: number, tiers: DeskRules["competitor_cushion_tiers"]): number {
  let best: { over_cents: number; cushion_cents: number } | null = null;
  for (const t of tiers ?? []) if (priceCents > t.over_cents && (best == null || t.over_cents > best.over_cents)) best = t;
  return best?.cushion_cents ?? 0;
}

/** L.152 (owner 12-12 14:04 CT "afnan 9am appears twice … nothing should be duplicated … not mislabeled"): the desk's Name carries
 *  the product kind, so a tester / set / mini never reads the same as the bottle when the Kind column is hidden. Measured live 12-12:
 *  Purchase tab search "9 am" → two rows "AFNAN 9 AM 100 EDP" ($16.00 bottle, $11.00 tester T2) with identical Brand/Name/Size/Type. */
export const DESK_NAME_KINDS = ["TESTER", "SET", "MINI", "REFILL", "UNBOXED", "DAMAGED"] as const;
export function deskNameOf(name: string | null | undefined, flags: readonly string[] | null | undefined): string {
  const base = (name ?? "").trim();
  const words = new Set(base.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean));
  const add = DESK_NAME_KINDS.filter((k) => (flags ?? []).includes(k) && !words.has(k));
  return add.length ? `${base} · ${add.join(" ")}` : base;
}

export async function getRules(c: PoolClient): Promise<DeskRules> {
  const r = await c.query<{ rules: Partial<DeskRules> }>(`SELECT rules FROM perfume.settings WHERE id = 1`);
  return { ...DEFAULT_RULES, ...(r.rows[0]?.rules ?? {}) };
}
export async function putRules(c: PoolClient, userId: string, patch: Partial<DeskRules>): Promise<DeskRules> {
  const next = { ...(await getRules(c)), ...patch };
  await c.query(
    `INSERT INTO perfume.settings (id, rules, updated_by, updated_at) VALUES (1, $1::jsonb, $2, now())
     ON CONFLICT (id) DO UPDATE SET rules = EXCLUDED.rules, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [JSON.stringify(next), userId],
  );
  return next;
}

/* ---------------- money parsing ---------------- */

/** "$1,234.5" / 45.5 / "45.50" → 4550 exact (string math, never float × 100). null when not a price. */
export function toCents(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    return toCents(v.toFixed(6));
  }
  const s = String(v).replace(/[$,\s]/g, "").replace(/USD$/i, "");
  const m = s.match(/^(-?)(\d*)(?:\.(\d*))?$/);
  if (!m || (m[2] === "" && (m[3] ?? "") === "")) return null;
  const frac = (m[3] ?? "").padEnd(3, "0");
  let c = Number(m[2] || "0") * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) c += 1;                       // round half up at the third decimal
  return m[1] === "-" ? -c : c;
}

/* ---------------- vendors ---------------- */

export type VendorRow = {
  id: string; name: string; short_name: string | null; kind: "buy" | "sell" | "both" | "offer" | "inventory";
  exw_country: string | null;
  /** L.131: the vendor sends partial daily offers — a new list carries the older lists' items it does not price. */
  keeps_items_until_replaced?: boolean;
  /** Which desk tabs the vendor's list feeds (owner 2026-11-23 12:32 CT): purchase, trading, wholesale. */
  roles: VendorRole[];
  cushion_lo_cents: number | null; cushion_hi_cents: number | null; freight_lo_cents: number | null; freight_hi_cents: number | null;
  earn_pct: string | null; sells_by_box: boolean; contact: string | null; column_mapping: Record<string, unknown>;
};
/** Owner 2026-11-23 12:32 CT: "categorize vendors, for trading and purchases, and wholesale for wholesale and trading,
 *  and have toggle buttons." purchase → Purchase · compare vendors; trading → Trading · sell to my vendors; wholesale →
 *  Wholesale · vs competition, Competition · their margin and List analysis. A vendor can carry several. */
export const VENDOR_ROLES = ["purchase", "trading", "wholesale", "distributor", "customer"] as const;
/** Owner 2026-11-25 23:41 CT: "I'll tag or categorize vendors as vendors only trading distributors and customer as well" —
 *  distributor / customer are the owner's tags only: no desk tab, no import rule reads them (kindOfRoles ignores them). */
export const VENDOR_TAG_ONLY_ROLES = ["distributor", "customer"] as const;
export type VendorRole = (typeof VENDOR_ROLES)[number];
export const hasRole = (v: Pick<VendorRow, "roles">, r: VendorRole): boolean => (v.roles ?? []).includes(r);
/** The roles a vendor saved with only a kind gets (the kind it replaces as the tab switch). */
export function rolesOfKind(kind: VendorRow["kind"]): VendorRole[] {
  if (kind === "buy" || kind === "both") return ["purchase", "trading"];
  if (kind === "sell") return ["wholesale"];
  return [];
}
/** The kind kept in step with the roles (import reads it: a competitor-only list never creates new items). */
export function kindOfRoles(roles: readonly VendorRole[], kind: VendorRow["kind"]): VendorRow["kind"] {
  if (kind === "offer" || kind === "inventory") return kind;
  const w = roles.includes("wholesale"), b = roles.includes("purchase") || roles.includes("trading");
  return w && b ? "both" : w ? "sell" : "buy";
}
/** Owner 2026-11-16 16:31 CT: "the order of vendors is ok in alphabetical order but the first ones should always be, pca, mtz,
 *  elegance, mr distributors, then the rest in alphabetical order." By the vendor's short name (its column header). */
// Owner 2026-11-16 17:41 CT: Elegance's ARABIC list is its own list, kept next to Elegance (as PPW BLK FRI sits by PPW).
export const VENDOR_FIRST = ["PCA", "MTZ", "ELEGANCE", "ELEGANCE ARB", "M&R DIST"];
/** The vendors that get grid / report columns: those with a list in use (L.166b). My own lists (offer / inventory) keep theirs. */
export function vendorsWithLists<V extends { id: string; kind: string }>(vs: readonly V[], withList: ReadonlySet<string>): V[] {
  return vs.filter((v) => v.kind === "offer" || v.kind === "inventory" || withList.has(v.id));
}
/** The vendor column's date line: "List 12/16/2026 · Imported 12/17/2026" (L.166). */
export function listDateLine(listDate: string, importedDate: string | null): string {
  return importedDate ? `List ${listDate} · Imported ${importedDate}` : `List ${listDate}`;
}
export function orderVendors<V extends { name: string; short_name: string | null }>(vs: readonly V[]): V[] {
  // L.165 (owner 2026-12-17 15:31 CT: "for Kanak and those type of vendors … a column per list instead of merging into one"): a
  // vendor's own list column ("PCA NEW ARR", "PCA SETS") sits right after its parent ("PCA"), as ELEGANCE ARB sits by ELEGANCE.
  const rank = (v: V) => {
    const s = (v.short_name ?? "").trim().toUpperCase();
    const i = VENDOR_FIRST.indexOf(s);
    if (i >= 0) return i;
    const parent = VENDOR_FIRST.findIndex((f) => s.startsWith(`${f} `));
    return parent >= 0 ? parent + 0.5 : VENDOR_FIRST.length;
  };
  const label = (v: V) => (v.short_name?.trim() || v.name).toLowerCase();
  // L.165c: a list column is named "<parent name> — <LIST>" (Perfume Source Inc — ARABIC LINES); it takes its parent's place and
  // follows it, whatever its short name (measured 12-17: "PERF USA" sorted between PERF SOURCE and PERFSRC ARAB).
  const parentOf = (v: V) => vs.find((p) => p !== v && v.name.startsWith(`${p.name} — `)) ?? null;
  const key = (v: V): [number, string, number, string] => {
    const p = parentOf(v);
    return p ? [rank(p), label(p), 1, label(v)] : [rank(v), label(v), 0, ""];
  };
  return [...vs].sort((a, b) => {
    const ka = key(a), kb = key(b);
    return ka[0] - kb[0] || ka[1].localeCompare(kb[1]) || ka[2] - kb[2] || ka[3].localeCompare(kb[3]) || a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
}
export async function listVendors(c: PoolClient): Promise<VendorRow[]> {
  return orderVendors((await c.query<VendorRow>(
    `SELECT id, name, short_name, kind, roles, cushion_lo_cents, cushion_hi_cents, freight_lo_cents, freight_hi_cents, earn_pct::text, sells_by_box, contact, column_mapping, exw_country, keeps_items_until_replaced
       FROM perfume.vendors WHERE archived_at IS NULL ORDER BY lower(name)`,
  )).rows);
}
export type VendorInput = Partial<Omit<VendorRow, "id" | "earn_pct">> & { id?: string; name: string; earn_pct?: number | null };
/** The column header for a vendor: the owner's short name (PCA, MTZ, NAND, PPW …), else the full name. */
/** Owner 2026-11-27 15:47 CT: "name of vendor should be complete, b&s, should be b&s fragrances, etc, so we do not confuse with
 *  another" — the vendor's full name everywhere; the short name stays for search and for the vendor order (PCA, MTZ … first). */
export const vendorLabel = (v: Pick<VendorRow, "name" | "short_name" | "exw_country">): string => {
  const base = v.name?.trim() || v.short_name?.trim() || "";
  return v.exw_country ? `${base} · EXW ${v.exw_country.toUpperCase()}` : base;
};
/** A vendor with this name is already on file (perfume.vendors name is unique). */
export class VendorNameTaken extends Error {
  constructor(readonly vendorName: string) { super(`A vendor named "${vendorName}" already exists`); }
}

export async function upsertVendor(c: PoolClient, userId: string, v: VendorInput): Promise<VendorRow> {
  const kind0 = v.kind ?? "buy";
  const own = kind0 === "offer" || kind0 === "inventory";
  const roles: VendorRole[] = own ? [] : [...new Set(v.roles ?? rolesOfKind(kind0))].filter((r): r is VendorRole => (VENDOR_ROLES as readonly string[]).includes(r));
  const vals = [v.name.trim(), kindOfRoles(roles, kind0), v.cushion_lo_cents ?? null, v.cushion_hi_cents ?? null, v.freight_lo_cents ?? null,
    v.freight_hi_cents ?? null, v.earn_pct ?? null, v.sells_by_box ?? false, v.contact ?? null, JSON.stringify(v.column_mapping ?? {}),
    v.short_name?.trim() ? v.short_name.trim().toUpperCase() : null, roles];
  // L.163 (measured 12-17-2026 15:05 CT): a second vendor with a name already on file hit vendors_name_uq and came back as a bare 500.
  // It is the owner's answer to give ("that vendor already exists"), so it is raised as VendorNameTaken and the route answers 409.
  const run = <T>(q: Promise<T>): Promise<T> => q.catch((e: unknown) => {
    const err = e as { code?: string; constraint?: string };
    if (err?.code === "23505" && (!err.constraint || err.constraint === "vendors_name_uq")) throw new VendorNameTaken(v.name.trim());
    throw e;
  });
  const r = v.id
    ? await run(c.query<VendorRow>(
      `UPDATE perfume.vendors SET name=$2, kind=$3, cushion_lo_cents=$4, cushion_hi_cents=$5, freight_lo_cents=$6, freight_hi_cents=$7,
              earn_pct=$8, sells_by_box=$9, contact=$10, column_mapping=$11::jsonb, short_name=$12, roles=$13::text[], updated_at=now()
        WHERE id=$1 RETURNING id, name, short_name, kind, roles, cushion_lo_cents, cushion_hi_cents, freight_lo_cents, freight_hi_cents, earn_pct::text, sells_by_box, contact, column_mapping`,
      [v.id, ...vals]))
    : await run(c.query<VendorRow>(
      `INSERT INTO perfume.vendors (name, kind, cushion_lo_cents, cushion_hi_cents, freight_lo_cents, freight_hi_cents, earn_pct, sells_by_box, contact, column_mapping, short_name, roles, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12::text[],$13)
       RETURNING id, name, short_name, kind, roles, cushion_lo_cents, cushion_hi_cents, freight_lo_cents, freight_hi_cents, earn_pct::text, sells_by_box, contact, column_mapping`,
      [...vals, userId]));
  if (!r.rows[0]) throw new Error("vendor_not_found");
  return r.rows[0];
}

/* ---------------- brand canon ---------------- */

/**
 * Owner 2026-11-12 ("perfumes completely done"): the item master spells some brands two ways (CALVIN / CALVIN KLEIN,
 * NARCISO / NARCISO R / NARCISO RODRIGUEZ, STERLING / STERLING PARFUMS …), so the same bottle can sit twice and a
 * line under one spelling never meets the item under the other. Every live item takes its canonical brand; when
 * an item with that canonical identity already exists, the two are the same bottle and the respelled one is MERGED
 * into it — UPCs, aliases and price-list rows repointed — exactly as an import's heal does. Idempotent.
 */
export async function canonicalizeItemBrands(c: PoolClient): Promise<{ checked: number; renamed: number; merged: number; brands: Record<string, string> }> {
  const aliases = Object.fromEntries((await c.query<{ alias: string; brand: string }>(`SELECT alias, brand FROM perfume.brand_aliases`)).rows.map((r) => [r.alias, r.brand]));
  const items = (await c.query<{ id: string; brand: string; identity_key: string; display_name: string }>(
    `SELECT id, brand, identity_key, display_name FROM perfume.items WHERE merged_into_id IS NULL AND brand <> '' ORDER BY created_at, id`)).rows;
  let renamed = 0, merged = 0;
  const brands: Record<string, string> = {};
  for (const it of items) {
    const canon = canonicalBrand(it.brand, aliases);
    if (!canon || canon === it.brand) continue;
    brands[it.brand] = canon;
    const parts = it.identity_key.split("|");
    if (parts[0] !== it.brand) continue; // a key written under another rule — left to the next import's heal
    parts[0] = canon;
    const key = parts.join("|");
    const display = it.display_name.startsWith(`${it.brand} · `) ? `${canon} · ${it.display_name.slice(it.brand.length + 3)}` : it.display_name;
    const holder = (await c.query<{ id: string }>(
      `SELECT id FROM perfume.items WHERE identity_key = $1 AND merged_into_id IS NULL AND id <> $2 LIMIT 1`, [key, it.id])).rows[0]?.id;
    if (holder) {
      await recordEngineMerge(c, it.id, holder, "brand_cleanup");
      await mergeItemInto(c, it.id, holder);
      merged++;
    } else {
      await c.query(`UPDATE perfume.items SET brand = $2, identity_key = $3, display_name = $4, updated_at = now() WHERE id = $1`, [it.id, canon, key, display]);
      renamed++;
    }
  }
  return { checked: items.length, renamed, merged, brands };
}

/**
 * Re-derive every item's KEY (brand + name part) with the CURRENT reading rules. An item's identity_key is written
 * once, when the item is made; when a rule improves (a trailing house "IDOLE LANCOME", "LOVE&LUCK", HALLOWEEN as the
 * JESUS DEL POZO line — measured live 11-15) the stored key keeps the old reading and the vendor line that now reads
 * right still misses it. Size / type / gender / flags parts are kept exactly as stored. dryRun reports what WOULD
 * change (with samples) and writes nothing; a real run renames, and merges an item into an existing twin whose key it
 * now equals (UPCs, aliases and price lines move to the twin — the same merge canonicalizeItemBrands performs).
 */
export async function rekeyItems(c: PoolClient, opts: { dryRun: boolean }): Promise<{
  checked: number; changed: number; renamed: number; merged: number; dry_run: boolean;
  samples: Array<{ id: string; from: string; to: string; merge_into: string | null }>;
}> {
  await loadNameBrands(c);
  const aliases = Object.fromEntries((await c.query<{ alias: string; brand: string }>(`SELECT alias, brand FROM perfume.brand_aliases`)).rows.map((r) => [r.alias, r.brand]));
  const items = (await c.query<{ id: string; brand: string; name: string; identity_key: string; display_name: string }>(
    `SELECT id, brand, name, identity_key, display_name FROM perfume.items WHERE merged_into_id IS NULL ORDER BY created_at, id`)).rows;
  const byKey = new Map<string, string>();
  for (const it of items) byKey.set(it.identity_key, it.id);
  let changed = 0, renamed = 0, merged = 0;
  const samples: Array<{ id: string; from: string; to: string; merge_into: string | null }> = [];
  for (const it of items) {
    const parts = it.identity_key.split("|");
    if (parts.length < 6 || !it.name) continue;
    // L.96c: the item's type is read with its name, so COLOGNE stays a name word on an EDT ("ALLURE SPORT COLOGNE" EDT ≠ "ALLURE SPORT").
    const id = identify({ brand: it.brand || null, description: parts[3] && parts[3] !== "?" ? `${it.name} ${parts[3]}` : it.name, brandAliases: aliases });
    const brand = id.brand || canonicalBrand(it.brand, aliases) || parts[0]!;
    const name = id.nameWords.join(" ");
    if (!name && parts[1]) continue; // a reading that loses the whole name is never applied
    if (brand === parts[0] && name === parts[1]) continue;
    const next = [brand, name, ...parts.slice(2)].join("|");
    const holder = byKey.get(next);
    const mergeInto = holder && holder !== it.id ? holder : null;
    changed++;
    // L.97b: a dry run lists every change (the owner checks each merge before the real run); the real run keeps 80.
    if (samples.length < (opts.dryRun ? 6000 : 80)) samples.push({ id: it.id, from: it.identity_key, to: next, merge_into: mergeInto });
    if (opts.dryRun) continue;
    if (mergeInto) {
      await recordEngineMerge(c, it.id, mergeInto, "rekey");
      await mergeItemInto(c, it.id, mergeInto);
      merged++;
    } else {
      const lineHouseMoved = brand !== it.brand && id.nameText.startsWith(`${it.brand} `);
      const newName = lineHouseMoved ? id.nameText : it.name;
      const display = it.display_name.startsWith(`${it.brand} · `)
        ? `${brand} · ${lineHouseMoved ? `${newName}${it.display_name.slice(it.brand.length + 3 + it.name.length)}` : it.display_name.slice(it.brand.length + 3)}`
        : it.display_name;
      await c.query(`UPDATE perfume.items SET brand = $2, name = $3, identity_key = $4, display_name = $5, updated_at = now() WHERE id = $1`, [it.id, brand, newName, next, display]);
      byKey.delete(it.identity_key);
      byKey.set(next, it.id);
      renamed++;
    }
  }
  if (!opts.dryRun && (renamed || merged)) invalidateGridCache();
  return { checked: items.length, changed, renamed, merged, dry_run: opts.dryRun, samples };
}

/* ---------------- index ---------------- */

/** Loads the fragrance-name → brand cross-reference from every vendor's items (normalize.nameBrandIndex) so every
 *  reading of a line — import, Review, List analysis — uses it. Re-read on every call: one cheap query. */
/**
 * Speed (owner 2026-11-15 16:44 CT, measured live 22:33Z: every Review reload 5.7 s): the brand index was rebuilt from
 * all 14,414 items on EVERY request. It is now rebuilt only when perfume.items or perfume.brand_aliases were written —
 * read from Postgres's write counters (one catalog row per table). A write on THIS server also drops the remembered
 * index at once (invalidateGridCache runs after every desk write).
 */
let nameBrandsSig: string | null = null;
export function currentNameBrandsSig(): string | null { return nameBrandsSig; }
export async function loadNameBrands(c: PoolClient): Promise<void> {
  // Fingerprint = Postgres's own write counters for the two tables (inserts / updates / deletes since stats reset).
  // Measured live 23:05Z: hashing every item row under RLS cost 1.1–4.8 s per Review read; these counters cost one
  // catalog row each. Any write to perfume.items or perfume.brand_aliases, from any server, moves them (stats flush
  // within about a second); a stats reset only forces one rebuild.
  const sig = (await c.query<{ s: string }>(
    `SELECT string_agg(relname || ':' || n_tup_ins || ':' || n_tup_upd || ':' || n_tup_del, '|' ORDER BY relname) AS s
       FROM pg_stat_user_tables WHERE schemaname = 'perfume' AND relname IN ('items', 'brand_aliases')`)).rows[0]?.s ?? null;
  // No fingerprint read → never trust a remembered index (rebuild every time).
  if (sig !== null && sig === nameBrandsSig) return;
  const ba = await c.query<{ alias: string; brand: string }>(`SELECT alias, brand FROM perfume.brand_aliases`);
  const it = await c.query<{ brand: string; name: string }>(`SELECT brand, name FROM perfume.items WHERE merged_into_id IS NULL`);
  const al = Object.fromEntries(ba.rows.map((r) => [r.alias, r.brand]));
  setNameBrands(nameBrandIndex(it.rows, al));
  setProductHouses(productHouseIndex(it.rows, (b) => canonicalBrand(b, al)));
  const n = new Map<string, number>();
  for (const r of it.rows) { const b = canonicalBrand(r.brand, al); if (b) n.set(b, (n.get(b) ?? 0) + 1); }
  setDeskBrands([...n].filter(([, c]) => c >= 5).map(([b]) => b));
  nameBrandsSig = sig;
}

export async function loadIndex(c: PoolClient): Promise<MatchIndex> {
  await loadNameBrands(c);
  const ba = await c.query<{ alias: string; brand: string }>(`SELECT alias, brand FROM perfume.brand_aliases`);
  const ix = emptyIndex(Object.fromEntries(ba.rows.map((r) => [r.alias, r.brand])));
  const items = await c.query<{ id: string; brand: string; name: string; size_ml: string | null; conc: string; gender: string; flags: string[]; identity_key: string; loose_key: string; display_name: string }>(
    `SELECT id, brand, name, size_ml::text, conc, gender, flags, identity_key, loose_key, display_name FROM perfume.items WHERE merged_into_id IS NULL`);
  const priceRows = await c.query<{ item_id: string; prices: number[] }>(
    `SELECT r.item_id, array_agg(r.price_cents::int ORDER BY r.price_cents) AS prices
     FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
     WHERE r.item_id IS NOT NULL AND r.price_cents IS NOT NULL AND r.price_cents > 0 AND l.is_current = true
     GROUP BY r.item_id`);
  const pricemap = new Map(priceRows.rows.map((r) => [r.item_id, r.prices]));
  for (const i of items.rows) addItem(ix, { id: i.id, brand: i.brand, name: i.name, sizeMl: i.size_ml == null ? null : Number(i.size_ml), conc: i.conc,
    gender: i.gender, flags: i.flags, identityKey: i.identity_key, looseKey: i.loose_key, displayName: i.display_name, recentPriceCents: pricemap.get(i.id) ?? [] });
  for (const u of (await c.query<{ upc: string; item_id: string }>(`SELECT upc, item_id FROM perfume.item_upcs`)).rows) ix.byUpc.set(u.upc, u.item_id);
  // L.158: barcodes the current HK on-hand report prints on one item only, when that item holds the barcode.
  ix.hkUpcs = new Set((await c.query<{ upc: string }>(
    `SELECT u.upc FROM perfume.inventory_snapshot_lines x
       JOIN perfume.inventory_snapshots s ON s.id = x.snapshot_id AND s.is_current AND s.voided_at IS NULL
       CROSS JOIN LATERAL unnest(x.barcodes) b(code)
       JOIN perfume.item_upcs u ON ltrim(u.upc, '0') = ltrim(b.code, '0') AND u.item_id = x.item_id
      WHERE array_length(x.barcodes, 1) = 1
      GROUP BY u.upc HAVING count(DISTINCT x.item_id) = 1`)).rows.map((r) => r.upc));
  for (const a of (await c.query<{ vendor_id: string; sku: string | null; text_key: string | null; item_id: string; method: string }>(
    `SELECT vendor_id, sku, text_key, item_id, method FROM perfume.item_aliases`)).rows) {
    if (a.sku && isProductCode(a.sku)) ix.vendorSku.set(`${a.vendor_id}|${a.sku}`, a.item_id);
    if (a.text_key) {
      ix.vendorText.set(`${a.vendor_id}|${a.text_key}`, a.item_id);
      if (a.method !== "confirmed") ix.vendorTextAuto.add(`${a.vendor_id}|${a.text_key}`);
    }
  }
  return ix;
}

/* ---------------- import ---------------- */

export type ImportRowIn = LineIn & { sheet?: string | null; row_no: number; raw?: unknown; price: unknown; qty?: unknown; case_pack?: unknown;
  purchase_date?: string | null; qty_purchased?: unknown; qty_sold?: unknown;
  /** My inventory by location (owner 2026-11-20 20:38 CT: "locations … in the app register"): { "008": 12, "011": 5 }. */
  qty_by_location?: Record<string, unknown> | null };
export type ImportIn = {
  vendor_id: string;
  list_date: string;
  label?: string | null;
  file_name: string;
  source_kind: "xlsx" | "xls" | "csv" | "pdf_text" | "image" | "manual";
  /** Data lines the reader saw in the file (header and blank lines excluded). */
  rows_read: number;
  /** Sum of every price the reader read from the file, in cents. Must equal the saved total. */
  file_price_total_cents: number;
  rows: ImportRowIn[];
  /**
   * true (default): this file is the vendor's full list and replaces the vendor's current list(s).
   * false: a supplement (new arrivals, specials) — it is added and the vendor's current list stays current.
   */
  replaces_current?: boolean;
  /** My own lists only (offer / inventory): keep every list I already have, save this one under its own name and put it
   *  in use; the others stay saved and one click switches back (owner 2026-11-19: "add function to save … the current
   *  lists and comparisons, and then … switch between this one and the new testers one … offer 1, 2, 3 … or by date"). */
  save_as_new?: boolean;
};
export type ImportCheck = {
  rows_read: number; rows_saved: number; rows_skipped: number;
  price_total_file_cents: number; price_total_saved_cents: number; totals_match: boolean;
  by_method: Record<string, number>; review: number; unmatched: number; items_created: number; items_renamed: number; items_merged: number; upcs_on_two_products: number;
  /** L.131: lines carried from the vendor's older lists (keeps_items_until_replaced vendors only). */
  rows_carried?: number;
};

/** A purchase date as the owner's file gives it: 2026-11-01, 11/1/26, 11/01/2026 or an Excel day number → YYYY-MM-DD; else null. */
export function dateOrNull(v: unknown): string | null {
  const t = String(v ?? "").trim();
  if (!t) return null;
  let y: number, m: number, d: number;
  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const us = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (iso) { y = +iso[1]; m = +iso[2]; d = +iso[3]; }
  else if (us) { m = +us[1]; d = +us[2]; y = +us[3]; if (y < 100) y += 2000; }
  else if (/^\d{5}(\.\d+)?$/.test(t)) { const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(t)) * 86_400_000); y = dt.getUTCFullYear(); m = dt.getUTCMonth() + 1; d = dt.getUTCDate(); }
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d || y < 2000 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function intOrNull(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(/[,+\s]/g, ""));
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

/** A location code as the owner writes it: "8", "008", "t1" → "008", "T1" (codes are 3-digit store numbers or letters). */
export function locationCode(v: unknown): string {
  const t = String(v ?? "").trim().toUpperCase();
  if (/^\d{1,3}$/.test(t)) return t.padStart(3, "0");
  return /^[A-Z0-9-]{1,10}$/.test(t) ? t : "";
}
/** { "008": "12", "11": 5, "x": "" } → { "008": 12, "011": 5 } — whole pieces only, empty / non-numbers dropped. */
export function qtyByLocation(v: unknown): Record<string, number> | null {
  if (!v || typeof v !== "object") return null;
  const out: Record<string, number> = {};
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    const code = locationCode(k);
    const n = intOrNull(raw);
    if (!code || n == null || n === 0) continue;
    out[code] = (out[code] ?? 0) + n;
  }
  return Object.keys(out).length ? out : null;
}

/** The owner's locations register (owner 2026-11-20 20:38 CT: "008 perfume bodega laredo, 5 hidalgo-mcallen, 11 laredo …"). */
export type PerfumeLocation = { code: string; name: string; sort_order: number; active: boolean; updated_at: string };
export async function listLocations(c: PoolClient): Promise<PerfumeLocation[]> {
  return (await c.query<PerfumeLocation>(
    `SELECT code, name, sort_order, active, updated_at::text FROM perfume.locations ORDER BY sort_order, code`)).rows;
}
export class LocationError extends Error {}
export async function saveLocation(c: PoolClient, uid: string, b: { code: string; name: string; sort_order?: number | null; active?: boolean | null }): Promise<PerfumeLocation> {
  const code = locationCode(b.code);
  const name = String(b.name ?? "").trim();
  if (!code) throw new LocationError("location_code_invalid");
  if (!name) throw new LocationError("location_name_required");
  return (await c.query<PerfumeLocation>(
    `INSERT INTO perfume.locations AS t (code, name, sort_order, active, updated_by, updated_at)
     VALUES ($1, $2, COALESCE($3, (SELECT COALESCE(max(sort_order), 0) + 10 FROM perfume.locations)), COALESCE($4, true), $5::uuid, now())
     ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, sort_order = COALESCE($3, t.sort_order), active = COALESCE($4, t.active),
       updated_by = EXCLUDED.updated_by, updated_at = now()
     RETURNING code, name, sort_order, active, updated_at::text`,
    [code, name, b.sort_order ?? null, b.active ?? null, uid])).rows[0];
}

/** ownList: the owner's own offer / inventory list — a line that names an item but has no price is kept with an empty
 *  price (owner 2026-11-14: 2 of his 582 lines had none). Supplier and competitor lists still need a price. */
export function prepare(body: ImportIn, ownList = false) {
  const saved = [] as Array<ImportRowIn & { price_cents: number | null }>;
  for (const r of body.rows) {
    const cents0 = toCents(r.price);
    const hasItem = Boolean(String(r.description ?? "").trim() || normalizeUpc(r.upc) || String(r.sku ?? "").trim());
    if (!hasItem) continue;
    if ((cents0 == null || cents0 <= 0) && !ownList) continue;
    // Owner 2026-11-20 20:46 CT: "all those with 0 cost are either testers or blotters" — on my own list a cost the
    // file PRINTS as 0 is kept as $0 (free testers / blotters); an empty cell stays empty (never a made-up 0).
    const cents = cents0 != null && cents0 > 0 ? cents0 : ownList && cents0 === 0 ? 0 : null;
    const description = String(r.description ?? "").trim() || String(r.sku ?? r.upc ?? "");
    // The vendor's own item code, when the list has no SKU column but prints it in the line: MTZ writes
    // "JO MALONE ENGLISH PEAR & FREESIA 1.0 EDC L UNBOXED  (137792) - France". Without it a no-barcode
    // tester/unboxed line can never become an item, and the same line next week can never re-link by SKU.
    const tail = vendorLineTail(description);
    const sku = String(r.sku ?? "").trim() || (tail.code ?? "");
    const casePack = r.case_pack == null || String(r.case_pack).trim() === "" ? tail.casePack : r.case_pack;
    saved.push({ ...r, sku: sku || null, case_pack: casePack, description, price_cents: cents });
  }
  const total = saved.reduce((t, r) => t + (r.price_cents ?? 0), 0);
  return { saved, total };
}

/** Dry run: what an import WOULD do. Writes nothing. */
export async function previewImport(c: PoolClient, body: ImportIn): Promise<ImportCheck> {
  const vendor = await vendorById(c, body.vendor_id);
  const ix = await loadIndex(c);
  const { saved, total } = prepare(body, vendor.kind === "offer" || vendor.kind === "inventory");
  const check = baseCheck(body, saved.length, total);
  let created = 0;
  const sharedUpcs = ambiguousUpcs(saved, ix.brandAliases);
  check.upcs_on_two_products = sharedUpcs.size;
  for (const r0 of saved) {
    const r = sharedUpcs.has(normalizeUpc(r0.upc)) ? { ...r0, upc: null } : r0;
    const m = matchLine(ix, vendor.id, r, { allowNewItem: vendor.kind !== "sell", ownList: vendor.kind === "offer" || vendor.kind === "inventory" });
    tally(check, m.method, m.status);
    if (m.method === "new_item") {
      created++;
      addItem(ix, { id: `preview-${created}`, brand: m.identity.brand, name: m.identity.nameText, sizeMl: m.identity.sizeMl, conc: m.identity.conc,
        gender: m.identity.gender, flags: m.identity.flags, identityKey: m.identity.key, looseKey: looseKey(m.identity), displayName: displayNameOf(m.identity) });
      if (m.upc) ix.byUpc.set(m.upc, `preview-${created}`);
    }
  }
  check.items_created = created;
  return check;
}

function baseCheck(body: ImportIn, savedCount: number, savedTotal: number): ImportCheck {
  return {
    rows_read: body.rows_read, rows_saved: savedCount, rows_skipped: body.rows_read - savedCount,
    price_total_file_cents: body.file_price_total_cents, price_total_saved_cents: savedTotal,
    totals_match: body.file_price_total_cents === savedTotal && body.rows_read >= savedCount,
    by_method: {}, review: 0, unmatched: 0, items_created: 0, items_renamed: 0, items_merged: 0, upcs_on_two_products: 0,
  };
}
function tally(check: ImportCheck, method: string | null, status: string) {
  if (method) check.by_method[method] = (check.by_method[method] ?? 0) + 1;
  else if (status === "review") check.review++;
  else check.unmatched++;
}

async function vendorById(c: PoolClient, id: string): Promise<VendorRow> {
  const v = (await c.query<VendorRow>(`SELECT id, name, short_name, kind, roles, cushion_lo_cents, cushion_hi_cents, freight_lo_cents, freight_hi_cents, earn_pct::text, sells_by_box, contact, column_mapping, exw_country, keeps_items_until_replaced FROM perfume.vendors WHERE id = $1 AND archived_at IS NULL`, [id])).rows[0];
  if (!v) throw new Error("vendor_not_found");
  return v;
}

export class ImportCheckFailed extends Error {
  constructor(public check: ImportCheck) { super("import_check_failed"); }
}

/** Saves a list. Refuses (writes nothing) when the file total and the saved total differ by even one cent. */
/** Items whose earliest priced line came from ANOTHER vendor (that vendor created them), excluding the list being saved.
 *  An item no line has priced yet belongs to no vendor and is not in this set. */
export async function itemsCreatedByOtherVendors(c: PoolClient, vendorId: string, excludeListId: string | null): Promise<Set<string>> {
  const r = await c.query<{ item_id: string }>(
    `SELECT item_id FROM (
       SELECT DISTINCT ON (r.item_id) r.item_id, l.vendor_id
         FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
        WHERE r.item_id IS NOT NULL AND ($2::uuid IS NULL OR l.id <> $2::uuid)
        ORDER BY r.item_id, l.imported_at, r.created_at) first
      WHERE vendor_id <> $1`, [vendorId, excludeListId]);
  return new Set(r.rows.map((x) => x.item_id));
}

/** UPCs that one file prints on two products with different identities (different name, size, type …). */
export function ambiguousUpcs(rows: Array<{ upc?: unknown; description: string; brand?: string | null; size_text?: string | null; gender?: string | null; type?: string | null; section?: string | null }>, aliases: Record<string, string>): Set<string> {
  const keys = new Map<string, Set<string>>();
  for (const r of rows) {
    const u = normalizeUpc(r.upc);
    if (!u) continue;
    const id = identify({ description: r.description, brand: r.brand, size: r.size_text, gender: r.gender, type: r.type, section: r.section, brandAliases: aliases });
    (keys.get(u) ?? keys.set(u, new Set()).get(u)!).add(id.key);
  }
  return new Set([...keys].filter(([, k]) => k.size > 1).map(([u]) => u));
}

/** HK item number → the live item the current HK on-hand report links it to (numbers that reach one item only). */
export async function currentHkItems(c: PoolClient): Promise<Map<string, string>> {
  const r = await c.query<{ n: string; id: string }>(
    `WITH RECURSIVE ch(id, live, d) AS (SELECT id, id, 0 FROM perfume.items WHERE merged_into_id IS NULL
       UNION ALL SELECT i.id, ch.live, ch.d + 1 FROM perfume.items i JOIN ch ON i.merged_into_id = ch.id WHERE ch.d < 20)
     SELECT x.item_number AS n, min(ch.live::text) AS id
       FROM perfume.inventory_snapshot_lines x
       JOIN perfume.inventory_snapshots s ON s.id = x.snapshot_id AND s.is_current AND s.voided_at IS NULL
       JOIN ch ON ch.id = x.item_id
      GROUP BY 1 HAVING count(DISTINCT ch.live) = 1`);
  return new Map(r.rows.map((x) => [x.n, x.id]));
}
export async function importList(c: PoolClient, userId: string, body: ImportIn): Promise<{ list_id: string; check: ImportCheck }> {
  const vendor = await vendorById(c, body.vendor_id);
  const { saved, total } = prepare(body, vendor.kind === "offer" || vendor.kind === "inventory");
  const check = baseCheck(body, saved.length, total);
  if (!check.totals_match) throw new ImportCheckFailed(check);

  const list = await c.query<{ id: string }>(
    `INSERT INTO perfume.price_lists (vendor_id, list_date, label, file_name, source_kind, rows_read, rows_saved, rows_skipped,
       price_total_file_cents, price_total_saved_cents, imported_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [vendor.id, body.list_date, body.label ?? null, body.file_name, body.source_kind, check.rows_read, check.rows_saved, check.rows_skipped,
      check.price_total_file_cents, check.price_total_saved_cents, userId]);
  const listId = list.rows[0].id;
  const own = vendor.kind === "offer" || vendor.kind === "inventory";
  // L.131 (owner 12-12-2026 09:57 CT, WCDI): a vendor that sends partial offers keeps each item's price until it sends a newer
  // one. Its new list always replaces (one list in use), and the lines of its older lists that the new list does not price
  // are carried into it below — read from these lists after they are voided (voiding keeps every row).
  // L.131c: the price that wins is the one on the NEWEST-DATED offer, not the last one imported — an older offer that arrives
  // late only adds the items no newer offer prices. So a keeps vendor's list never voids on import; consolidateVendorLists runs
  // after the rows are stored and keeps the newest-dated list in use, carrying every other list's items it does not price.
  const keeps = !own && vendor.keeps_items_until_replaced === true;
  if (keeps) body = { ...body, replaces_current: false };
  if (own && body.save_as_new) {
    // Saved list: every other list of mine is KEPT (never voided) and only taken out of use; this one is in use.
    await c.query(`UPDATE perfume.price_lists SET is_current = false WHERE vendor_id = $1 AND id <> $2 AND voided_at IS NULL`, [vendor.id, listId]);
  } else if (own && body.replaces_current === false) {
    // Added to the list in use: it joins that saved list (same name), so switching moves them together.
    const cur = (await c.query<{ id: string; label: string | null; file_name: string; list_date: string }>(
      `SELECT id, label, file_name, list_date::text FROM perfume.price_lists WHERE vendor_id = $1 AND id <> $2 AND voided_at IS NULL AND is_current
        ORDER BY imported_at LIMIT 1`, [vendor.id, listId])).rows[0];
    if (cur) {
      const name = cur.label ?? `${cur.file_name} · ${cur.list_date}`;
      await c.query(`UPDATE perfume.price_lists SET label = $3 WHERE vendor_id = $1 AND voided_at IS NULL AND is_current AND (id = $2 OR label IS NULL)`, [vendor.id, listId, name]);
    }
  }
  if (body.replaces_current !== false && !(own && body.save_as_new)) {
    // A full list REPLACES the vendor's older lists (owner 2026-11-12: "we cannot have old lists we replace with the new
    // ones"): they are voided — gone from the Lists tab, the grid and review — and kept only as the audit record.
    const why = `Replaced by ${body.file_name} (${body.list_date})`;
    // L.159 (lead 12-16-2026, measured): a supplier's special list (labelled — new arrivals, specials) of the SAME day or newer is
    // kept next to the full list; only older specials go with the old full list. PCA mails NEW-ARRIVALS + PRICE-LIST together
    // every day; the price list voided that day's new arrivals each day (12-14, 12-15, 12-16) — 9 of 24 lines on 12-16 are
    // priced only there. My own lists keep their saved-list rule above.
    const gone = await c.query<{ id: string }>(
      `UPDATE perfume.price_lists SET is_current = false, voided_at = now(), void_reason = $3
        WHERE vendor_id = $1 AND id <> $2 AND voided_at IS NULL
          AND NOT ($4::boolean AND label IS NOT NULL AND list_date >= $5::date) RETURNING id`,
      [vendor.id, listId, why, !own, body.list_date]);
    // Each list a new one replaced is in the void history, so the Lists tab can show it and bring it back.
    for (const g of gone.rows) await listEvent(c, g.id, "voided", why, userId, { replaced_by_list_id: listId });
  }

  // Pass 1 — match every line in memory. New items get a temporary id so later lines of the same file
  // link to them; nothing is written per line (one round-trip per 500 rows, not per row).
  const ix = await loadIndex(c);
  type Out = { sheet: string | null; row_no: number; raw: unknown; upc: string | null; sku: string | null; brand: string | null; description: string;
    size_text: string | null; price_cents: number | null; qty: number | null; case_pack: number | null; identity_key: string; loose_key: string;
    purchase_date: string | null; qty_purchased: number | null; qty_sold: number | null; qty_by_location: Record<string, number> | null;
    item_id: string | null; match_method: string | null; match_status: string; suggestions: unknown };
  const out: Out[] = [];
  const newItems: Array<{ tmp: string; brand: string; name: string; size_ml: number | null; conc: string; gender: string; flags: string[]; identity_key: string; loose_key: string; display_name: string }> = [];
  const newUpcs = new Map<string, string>();              // upc → item (tmp or real)
  const newSkus = new Map<string, string>();              // sku → item (tmp or real)
  const lineIds: Array<{ itemId: string | null; method: string | null; identity: Identity }> = [];
  // A UPC this file prints on two DIFFERENT products (PCA 11/10/2026: one UPC on "AL HARAMAIN AMBER" and "BAHR") is a
  // vendor error: for those lines the UPC is not trusted — each line matches by its own name (audit 2026-11-12).
  const sharedUpcs = ambiguousUpcs(saved, ix.brandAliases);
  check.upcs_on_two_products = sharedUpcs.size;
  // Items ANOTHER vendor's lines created (their earliest priced line): this vendor's list never re-reads (heals) them —
  // a list with no gender/type column (Lux America) must not strip what MTZ read (audit 2026-11-12: 124 items
  // degraded by the Lux import). The UPC still links the bottle whatever each vendor calls it (owner 2026-11-12:
  // "a upc might have confusing descriptions depending on the vendor").
  const foreignItems = await itemsCreatedByOtherVendors(c, vendor.id, listId);
  // L.158 (measured 12-14-2026: my list import made 45 new items and left 98 lines off their HK item): on my own lists the
  // HK item number is the item the current HK on-hand report links it to. It decides every line the barcode does not.
  const hkItem = own ? await currentHkItems(c) : new Map<string, string>();
  for (const r0 of saved) {
    const shared = sharedUpcs.has(normalizeUpc(r0.upc));
    const r = shared ? { ...r0, upc: null } : r0;
    let m = matchLine(ix, vendor.id, r, { allowNewItem: vendor.kind !== "sell", ownList: own });
    const hk = own && m.method !== "upc" ? hkItem.get(String(r.sku ?? "").trim()) : undefined;
    if (hk && ix.items.has(hk)) m = { ...m, itemId: hk, method: "sku", status: "matched" };
    let itemId = m.itemId;
    if (m.method === "new_item") {
      const id = m.identity;
      itemId = `tmp:${newItems.length}`;
      newItems.push({ tmp: itemId, brand: id.brand, name: id.nameText, size_ml: id.sizeMl, conc: id.conc, gender: id.gender, flags: id.flags,
        identity_key: id.key, loose_key: looseKey(id), display_name: displayNameOf(id) });
      addItem(ix, { id: itemId, brand: id.brand, name: id.nameText, sizeMl: id.sizeMl, conc: id.conc, gender: id.gender, flags: id.flags,
        identityKey: id.key, looseKey: looseKey(id), displayName: displayNameOf(id) });
    }
    tally(check, m.method, m.status);
    lineIds.push({ itemId, method: m.method, identity: m.identity });
    const strong = itemId && m.method && m.method !== "loose_key";
    if (strong && m.upc && !ix.byUpc.has(m.upc)) { ix.byUpc.set(m.upc, itemId!); newUpcs.set(m.upc, itemId!); }
    const sku = String(r.sku ?? "").trim();
    // A SKU re-linked to another item (a kind clash corrected it) moves its import alias too; a confirmed one never moves.
    if (strong && sku && isProductCode(sku) && ix.vendorSku.get(`${vendor.id}|${sku}`) !== itemId) { ix.vendorSku.set(`${vendor.id}|${sku}`, itemId!); newSkus.set(sku, itemId!); }
    out.push({
      sheet: r.sheet ?? null, row_no: r.row_no, raw: r.raw ?? {}, upc: normalizeUpc(r0.upc) || null, sku: sku || null, brand: r.brand ?? null,
      description: r.description, size_text: r.size_text ?? null, price_cents: r.price_cents, qty: intOrNull(r.qty), case_pack: intOrNull(r.case_pack),
      purchase_date: dateOrNull(r.purchase_date), qty_purchased: intOrNull(r.qty_purchased), qty_sold: intOrNull(r.qty_sold),
      qty_by_location: own ? qtyByLocation(r.qty_by_location) : null,
      identity_key: m.identity.key, loose_key: looseKey(m.identity), item_id: itemId, match_method: m.method,
      match_status: itemId ? "matched" : m.status, suggestions: m.suggestions,
    });
  }
  // Pass 1b — HEAL. An item this list reaches by UPC or vendor SKU, that nobody confirmed by hand and that has no
  // internal code, takes the identity this (newer) list reads for it: identity rules improve, and the item must
  // not keep a name an older rule gave it ("4711 · U"). If another live item already holds that identity, the
  // two are the same bottle and the stale one is MERGED into it (merged_into_id; UPCs, aliases, rows repointed).
  const real = new Map<string, string>();
  const protectedIds = new Set((await c.query<{ id: string }>(
    `SELECT item_id AS id FROM perfume.item_aliases WHERE method = 'confirmed'
     UNION SELECT id FROM perfume.items WHERE internal_code IS NOT NULL AND merged_into_id IS NULL`)).rows.map((r) => r.id));
  const heals = new Map<string, Identity>();
  // L.158: my own lists (offer / inventory) LINK to items by HK number and barcode; they never rename the item master —
  // HK's report names are abbreviations ("GIFT TR BB WIN SS11 A40"), not identities.
  // L.158b (measured 12-16 10:51 UTC): this pass handed every differing reading straight to healItems, skipping planHeal's
  // rules (L.87) — a Lux America / Perfumora import renamed LATTAFA → LATTAFA PRIDE, ASDAAF → LATTAFA, "POLO BLUE TRAVEL 0 34"
  // → "POLO BLUE 0 33", dropped YARA CANDY's Women + OIL. A vendor line now heals an item only through planHeal: it fills
  // what the item lacks, never changes its house, gender, type, size or kind, and never adds or drops a fragrance word.
  const seen = new Map<string, { ids: Identity[]; desc: string[] }>();
  lineIds.forEach((l, k) => {
    if (own || !l.itemId || l.itemId.startsWith("tmp:") || (l.method !== "upc" && l.method !== "sku")) return;
    if (protectedIds.has(l.itemId) || foreignItems.has(l.itemId)) return;
    const e = seen.get(l.itemId) ?? { ids: [], desc: [] };
    e.ids.push(l.identity); e.desc.push(out[k]?.description ?? "");
    seen.set(l.itemId, e);
  });
  for (const [itemId, e] of seen) {
    const cur = ix.items.get(itemId);
    if (!cur || e.ids.every((x) => x.key === cur.identityKey)) continue;
    const filled = planHeal(ix, cur, e.ids, e.desc);
    if (filled && filled.key !== cur.identityKey) heals.set(itemId, filled);
  }
  const healed = await healItems(c, heals);
  const mergedTo = healed.mergedTo;
  check.items_merged += healed.merged;
  check.items_renamed += healed.renamed;
  for (const [itemId, id] of heals) {
    // A line of this same file that would have created that identity as a NEW item is the healed item instead.
    const dup = newItems.findIndex((n) => n.identity_key === id.key);
    if (dup >= 0) { real.set(newItems[dup].tmp, mergedTo.get(itemId) ?? itemId); newItems.splice(dup, 1); }
  }
  check.items_created = newItems.length;

  // Pass 2 — write in batches. Temporary ids become real ids.
  for (let i = 0; i < newItems.length; i += 500) {
    const batch = newItems.slice(i, i + 500);
    const ins = await c.query<{ id: string; identity_key: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, flags, identity_key, loose_key, display_name, created_by)
       SELECT x.brand, x.name, x.size_ml, x.conc, x.gender, x.flags, x.identity_key, x.loose_key, x.display_name, $2
         FROM jsonb_to_recordset($1::jsonb) AS x(brand text, name text, size_ml numeric, conc text, gender text, flags text[], identity_key text, loose_key text, display_name text)
       RETURNING id, identity_key`,
      [JSON.stringify(batch), userId]);
    const byKey = new Map(ins.rows.map((r) => [r.identity_key, r.id]));
    for (const it of batch) {
      const id = byKey.get(it.identity_key);
      if (!id) throw new Error(`item_insert_lost: ${it.identity_key}`);
      real.set(it.tmp, id);
    }
  }
  const resolve = (v: string | null) => {
    const r = v && v.startsWith("tmp:") ? real.get(v) ?? null : v;
    return r && mergedTo.has(r) ? mergedTo.get(r)! : r;
  };
  for (const o of out) o.item_id = resolve(o.item_id);
  const upcRows = [...newUpcs].map(([upc, item]) => ({ upc, item_id: resolve(item) })).filter((x) => upcCheckDigitOk(x.upc));
  for (let i = 0; i < upcRows.length; i += 1000) {
    await c.query(
      `INSERT INTO perfume.item_upcs (upc, item_id, first_seen_list_id)
       SELECT x.upc, x.item_id, $2 FROM jsonb_to_recordset($1::jsonb) AS x(upc text, item_id uuid) WHERE ${SQL_UPC_NOT_REMOVED("x.upc")}
       ON CONFLICT (upc) DO NOTHING`,
      [JSON.stringify(upcRows.slice(i, i + 1000)), listId]);
  }
  const skuRows = [...newSkus].map(([sku, item]) => ({ sku, item_id: resolve(item) }));
  for (let i = 0; i < skuRows.length; i += 1000) {
    await c.query(
      `INSERT INTO perfume.item_aliases (item_id, vendor_id, sku, method)
       SELECT x.item_id, $2, x.sku, 'import' FROM jsonb_to_recordset($1::jsonb) AS x(sku text, item_id uuid)
       ON CONFLICT (vendor_id, sku) WHERE sku IS NOT NULL DO UPDATE SET item_id = EXCLUDED.item_id WHERE perfume.item_aliases.method = 'import'`,
      [JSON.stringify(skuRows.slice(i, i + 1000)), vendor.id]);
  }
  // One constant for the step and the slice (2026-11-30 12:30 CT: #30323 stepped 2000 but sliced 500 → rows 501–2000 of every
  // 2,000 were never inserted; HAZ list 878 rows stored 500 and the store check refused the import).
  const ROW_BATCH = 2000;
  for (let i = 0; i < out.length; i += ROW_BATCH) {
    await c.query(
      `INSERT INTO perfume.price_list_rows (list_id, sheet, row_no, raw, upc, sku, brand, description, size_text, price_cents, qty, case_pack,
         purchase_date, qty_purchased, qty_sold, qty_by_location, identity_key, loose_key, item_id, match_method, match_status, suggestions)
       SELECT $1, x.sheet, x.row_no, coalesce(x.raw, '{}'::jsonb), x.upc, x.sku, x.brand, x.description, x.size_text, x.price_cents, x.qty, x.case_pack,
              x.purchase_date, x.qty_purchased, x.qty_sold, x.qty_by_location, x.identity_key, x.loose_key, x.item_id, x.match_method, x.match_status, coalesce(x.suggestions, '[]'::jsonb)
         FROM jsonb_to_recordset($2::jsonb) AS x(sheet text, row_no int, raw jsonb, upc text, sku text, brand text, description text, size_text text,
              price_cents int, qty int, case_pack int, purchase_date date, qty_purchased int, qty_sold int, qty_by_location jsonb, identity_key text, loose_key text, item_id uuid, match_method text, match_status text, suggestions jsonb)`,
      [listId, JSON.stringify(out.slice(i, i + ROW_BATCH))]);
  }
  // Re-read what was stored: the check is proven against the table, not against memory.
  const stored = await c.query<{ n: number; total: string }>(`SELECT count(*)::int AS n, coalesce(sum(price_cents),0)::text AS total FROM perfume.price_list_rows WHERE list_id = $1`, [listId]);
  if (stored.rows[0].n !== check.rows_saved || Number(stored.rows[0].total) !== check.price_total_saved_cents) {
    throw new Error(`import_store_mismatch: stored ${stored.rows[0].n} rows / ${stored.rows[0].total}¢, expected ${check.rows_saved} / ${check.price_total_saved_cents}¢`);
  }
  if (keeps) check.rows_carried = (await consolidateVendorLists(c, userId, vendor.id)).carried;
  await rememberVendorLinks(c, listId);
  return { list_id: listId, check };
}

/** L.131 — the keys a price line is known by: its item, its barcode, its vendor code. Two lines of one vendor that share any
 *  key are the same product, so the newer line's price replaces the older one. A line with none of them is known by its
 *  identity key. Pure; exported for the test. */
export function lineKeys(r: { item_id: string | null; upc: string | null; sku: string | null; identity_key: string | null }): string[] {
  const k: string[] = [];
  if (r.item_id) k.push(`i:${r.item_id}`);
  if (r.upc) k.push(`u:${r.upc}`);
  if (r.sku) k.push(`s:${r.sku.trim().toUpperCase()}`);
  if (!k.length && r.identity_key) k.push(`k:${r.identity_key}`);
  return k;
}

type CarryRow = { id: string; list_id: string; item_id: string | null; upc: string | null; sku: string | null; identity_key: string | null };
/** L.131 — which older lines to carry: older lists come newest first; a line is carried when none of its keys is priced by the
 *  new list or by a newer line already carried (so each product keeps exactly one price: its newest). Pure; exported for the test. */
export function carryPlan(newLines: CarryRow[], olderNewestFirst: CarryRow[]): string[] {
  const seen = new Set<string>();
  for (const r of newLines) for (const k of lineKeys(r)) seen.add(k);
  const carry: string[] = [];
  for (const r of olderNewestFirst) {
    const ks = lineKeys(r);
    if (!ks.length || ks.some((k) => seen.has(k))) continue;
    for (const k of ks) seen.add(k);
    carry.push(r.id);
  }
  return carry;
}

/** L.131 — makes a keeps-items vendor's lists in use ONE list now (when the flag is turned on over lists already side by side):
 *  the newest list in use stays, carries every older list's items it does not price (newest price per item), and the older
 *  lists are voided with that reason (kept as the audit record, can be brought back from the Lists tab). */
export async function consolidateVendorLists(c: PoolClient, userId: string, vendorId: string): Promise<{ list_id: string | null; carried: number; voided: number }> {
  const v = await vendorById(c, vendorId);
  if (!v.keeps_items_until_replaced) throw new Error("vendor_does_not_keep_items");
  const cur = (await c.query<{ id: string; file_name: string; list_date: string }>(
    `SELECT id, file_name, list_date::text FROM perfume.price_lists WHERE vendor_id = $1 AND voided_at IS NULL AND is_current
      ORDER BY list_date DESC, imported_at DESC`, [vendorId])).rows;
  if (cur.length < 2) return { list_id: cur[0]?.id ?? null, carried: 0, voided: 0 };
  const keep = cur[0], older = cur.slice(1).map((r) => r.id);
  const carried = await carryForwardLines(c, keep.id, older);
  await c.query(`UPDATE perfume.price_lists SET label = NULL WHERE id = $1`, [keep.id]);
  const why = `Items carried into ${keep.file_name} (${keep.list_date.slice(0, 10)}); the lines it priced were replaced`;
  const gone = await c.query<{ id: string }>(
    `UPDATE perfume.price_lists SET is_current = false, voided_at = now(), void_reason = $2 WHERE id = ANY($1::uuid[]) RETURNING id`, [older, why]);
  for (const g of gone.rows) await listEvent(c, g.id, "voided", why, userId, { replaced_by_list_id: keep.id });
  await rememberVendorLinks(c, keep.id);
  return { list_id: keep.id, carried, voided: gone.rowCount ?? 0 };
}

/** L.131 — copies into `listId` every line of the `prior` lists whose product `listId` does not price (newest older line wins).
 *  Items merged since are followed to the item that stayed. Each carried line records where it came from in raw. */
async function carryForwardLines(c: PoolClient, listId: string, prior: string[]): Promise<number> {
  const cols = `r.id::text, r.list_id::text, coalesce(i.merged_into_id, r.item_id)::text AS item_id, r.upc, r.sku, r.identity_key`;
  const fresh = (await c.query<CarryRow>(
    `SELECT ${cols} FROM perfume.price_list_rows r LEFT JOIN perfume.items i ON i.id = r.item_id WHERE r.list_id = $1`, [listId])).rows;
  const older = (await c.query<CarryRow>(
    `SELECT ${cols} FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id LEFT JOIN perfume.items i ON i.id = r.item_id
      WHERE r.list_id = ANY($1::uuid[]) AND r.price_cents IS NOT NULL
      ORDER BY l.list_date DESC, l.imported_at DESC, r.row_no`, [prior])).rows;
  const ids = carryPlan(fresh, older);
  if (!ids.length) return 0;
  const n = (await c.query(
    `INSERT INTO perfume.price_list_rows (list_id, sheet, row_no, raw, upc, sku, brand, description, size_text, price_cents, qty, case_pack,
       purchase_date, qty_purchased, qty_sold, qty_by_location, identity_key, loose_key, item_id, match_method, match_status, suggestions)
     SELECT $1, r.sheet, base.mx + row_number() OVER (ORDER BY ord.o)::int,
            coalesce(r.raw, '{}'::jsonb) || jsonb_build_object('carried_from_list_id', l.id::text, 'carried_from_file', l.file_name,
              'carried_from_date', l.list_date::text, 'carried_from_row_no', r.row_no),
            r.upc, r.sku, r.brand, r.description, r.size_text, r.price_cents, r.qty, r.case_pack,
            r.purchase_date, r.qty_purchased, r.qty_sold, r.qty_by_location, r.identity_key, r.loose_key,
            coalesce(i.merged_into_id, r.item_id), r.match_method, r.match_status, r.suggestions
       FROM unnest($2::uuid[]) WITH ORDINALITY AS ord(id, o)
       JOIN perfume.price_list_rows r ON r.id = ord.id
       JOIN perfume.price_lists l ON l.id = r.list_id
       LEFT JOIN perfume.items i ON i.id = r.item_id
       CROSS JOIN (SELECT coalesce(max(row_no), 0) AS mx FROM perfume.price_list_rows WHERE list_id = $1) base`,
    [listId, ids])).rowCount ?? 0;
  if (n !== ids.length) throw new Error(`carry_forward_mismatch: planned ${ids.length}, stored ${n}`);
  await c.query(`UPDATE perfume.price_lists SET rows_carried = rows_carried + $2 WHERE id = $1`, [listId, n]);
  return n;
}

/**
 * Owner 2026-11-26 19:12 CT: "save all the descriptipons dfrom different cendors linked to ours and the upc etc so any will
 * maztch automatically". Every line the engine or the owner linked teaches the item three things, so the next list from any
 * vendor links by itself: its barcode (a new one only — a barcode never moves here; the owner's confirmation moves it),
 * the vendor's own code, and the vendor's own words (textKeyOf: brand + description + size, upper, one space).
 * Only when every linked line agrees on one item; a barcode two products share in one list is never learned (the import's
 * shared-UPC rule). A "loose" link teaches nothing. Codes and words the owner confirmed are never changed; the engine's
 * own follow the latest link. Set-based: one statement each, for one list (import) or every live list (Rematch).
 */
export async function rememberVendorLinks(c: PoolClient, listId: string | null = null): Promise<{ upcs: number; codes: number; words: number }> {
  const scope = listId ? "AND l.id = $1" : "";
  const args = listId ? [listId] : [];
  // RC1/RC2: only authoritative methods teach UPCs and aliases; HAZ is excluded (unreliable barcodes).
  const linked = `perfume.price_list_rows r
    JOIN perfume.price_lists l ON l.id = r.list_id
    JOIN perfume.vendors v ON v.id = l.vendor_id AND COALESCE(v.short_name, '') <> 'HAZ'
    JOIN perfume.items i ON i.id = r.item_id AND i.merged_into_id IS NULL
    WHERE r.match_status = 'matched' AND r.match_method IN ('upc', 'confirmed', 'key') AND l.voided_at IS NULL ${scope}`;
  // The vendor's own CODE and WORDS are also remembered for a line whose item the engine CREATED from that very line
  // (match_method 'new_item' — the item's identity is the line's, exact by construction). Measured 12-10 13:20 UTC: 115
  // current lines linked by new_item carried a vendor code that was never remembered, and the reader has changed since
  // (UNBOX, (S/R), CLINI…) — every re-import of those lists would have created the item AGAIN (a twin per line).
  // Barcodes stay M7: only upc / confirmed / key teach a UPC.
  const linkedAlias = linked.replace("IN ('upc', 'confirmed', 'key')", "IN ('upc', 'confirmed', 'key', 'new_item')");
  // A barcode two different products carry inside ONE list (the import's shared-UPC rule) is never learned.
  const upcs = await c.query(
    `WITH shared AS (SELECT r2.list_id, r2.upc FROM perfume.price_list_rows r2 JOIN perfume.price_lists l2 ON l2.id = r2.list_id
                      WHERE r2.upc IS NOT NULL AND l2.voided_at IS NULL ${listId ? "AND l2.id = $1" : ""}
                      GROUP BY r2.list_id, r2.upc HAVING count(DISTINCT r2.identity_key) > 1)
     INSERT INTO perfume.item_upcs (upc, item_id, first_seen_list_id)
     SELECT r.upc, min(r.item_id::text)::uuid, min(r.list_id::text)::uuid FROM ${linked}
        AND r.upc ~ '^[1-9][0-9]{7,13}$' AND ${SQL_UPC_CHECK_OK("r.upc")} AND ${SQL_UPC_NOT_REMOVED("r.upc")}
        AND NOT EXISTS (SELECT 1 FROM shared s WHERE s.list_id = r.list_id AND s.upc = r.upc)
      GROUP BY r.upc HAVING count(DISTINCT r.item_id) = 1
     ON CONFLICT (upc) DO NOTHING`, args);
  const codes = await c.query(
    `INSERT INTO perfume.item_aliases (item_id, vendor_id, sku, method)
     SELECT min(r.item_id::text)::uuid, l.vendor_id, btrim(r.sku), 'import' FROM ${linkedAlias} AND btrim(coalesce(r.sku, '')) <> ''
      GROUP BY l.vendor_id, btrim(r.sku) HAVING count(DISTINCT r.item_id) = 1
     ON CONFLICT (vendor_id, sku) WHERE sku IS NOT NULL DO UPDATE SET item_id = EXCLUDED.item_id
      WHERE perfume.item_aliases.method = 'import' AND perfume.item_aliases.item_id <> EXCLUDED.item_id`, args);
  const words = await c.query(
    `INSERT INTO perfume.item_aliases (item_id, vendor_id, text_key, method)
     SELECT min(t.item_id::text)::uuid, t.vendor_id, t.text_key, 'import'
       FROM (SELECT r.item_id, l.vendor_id,
                    btrim(regexp_replace(upper(coalesce(r.brand, '') || ' ' || r.description || ' ' || coalesce(r.size_text, '')), '[[:space:]]+', ' ', 'g')) AS text_key
               FROM ${linkedAlias}) t
      WHERE t.text_key <> ''
      GROUP BY t.vendor_id, t.text_key HAVING count(DISTINCT t.item_id) = 1
     ON CONFLICT (vendor_id, text_key) WHERE text_key IS NOT NULL DO UPDATE SET item_id = EXCLUDED.item_id
      WHERE perfume.item_aliases.method = 'import' AND perfume.item_aliases.item_id <> EXCLUDED.item_id`, args);
  return { upcs: upcs.rowCount ?? 0, codes: codes.rowCount ?? 0, words: words.rowCount ?? 0 };
}

export async function listLists(c: PoolClient) {
  return (await c.query(
    `SELECT l.id, l.vendor_id, v.name AS vendor_name, v.kind, l.list_date::text, l.label, l.file_name, l.source_kind, l.rows_read, l.rows_saved, l.rows_skipped,
            l.price_total_file_cents::text, l.price_total_saved_cents::text, l.is_current, l.imported_at,
            (SELECT count(*)::int FROM perfume.price_list_rows r WHERE r.list_id = l.id AND r.match_status = 'matched') AS matched,
            (SELECT count(*)::int FROM perfume.price_list_rows r WHERE r.list_id = l.id AND r.match_status = 'review') AS review,
            (SELECT count(*)::int FROM perfume.price_list_rows r WHERE r.list_id = l.id AND r.match_status = 'unmatched') AS unmatched
       FROM perfume.price_lists l JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE l.voided_at IS NULL ORDER BY l.imported_at DESC`)).rows;
}

/** One void or restore, written once (perfume.price_list_events): price_lists keeps only the latest state. */
async function listEvent(c: PoolClient, listId: string, kind: "voided" | "restored", reason: string, uid: string | null, detail: Record<string, unknown> = {}) {
  await c.query(`INSERT INTO perfume.price_list_events (list_id, kind, reason, detail, created_by) VALUES ($1, $2, $3, $4::jsonb, $5)`,
    [listId, kind, reason, JSON.stringify(detail), uid]);
}

export class ListRestoreError extends Error {}

/** Voided lists, newest void first (owner 2026-11-27 08:51 CT: "restore buttons"): what was voided, when, why, and its lines. */
export type VoidedList = { id: string; vendor_id: string; vendor_name: string; list_date: string; label: string | null; file_name: string;
  rows_saved: number; voided_at: string; void_reason: string; linked: number; vendor_has_current: boolean };
export async function listVoidedLists(c: PoolClient, limit = 200): Promise<VoidedList[]> {
  // One indexed count per list (idx_price_list_rows_list_item, index-only): prod 106 ms for 200 lists. The CTE that replaced it
  // (#30404) hashed every price_list_rows row (529,445 → 350k kept) — 324 ms in the database, 767–878 ms live; restored 2026-12-01.
  return (await c.query<VoidedList>(
    `SELECT l.id, l.vendor_id, v.name AS vendor_name, l.list_date::text, l.label, l.file_name,
            l.rows_saved, l.voided_at, l.void_reason,
            (SELECT count(*)::int FROM perfume.price_list_rows r WHERE r.list_id = l.id AND r.item_id IS NOT NULL) AS linked,
            EXISTS (SELECT 1 FROM perfume.price_lists o WHERE o.vendor_id = l.vendor_id AND o.voided_at IS NULL AND o.is_current) AS vendor_has_current
       FROM perfume.price_lists l JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE l.voided_at IS NOT NULL AND v.archived_at IS NULL ORDER BY l.voided_at DESC LIMIT $1`, [limit])).rows;
}

export async function voidList(c: PoolClient, listId: string, reason: string, uid: string | null = null) {
  const r = await c.query(`UPDATE perfume.price_lists SET voided_at = now(), void_reason = $2, is_current = false WHERE id = $1 AND voided_at IS NULL RETURNING vendor_id`, [listId, reason]);
  if (!r.rowCount) throw new Error("list_not_found");
  await listEvent(c, listId, "voided", reason, uid);
  // If that left the vendor with no current list, its newest remaining list becomes current again.
  await c.query(
    `UPDATE perfume.price_lists SET is_current = true WHERE id = (
       SELECT id FROM perfume.price_lists WHERE vendor_id = $1 AND voided_at IS NULL ORDER BY list_date DESC, imported_at DESC LIMIT 1)
       AND NOT EXISTS (SELECT 1 FROM perfume.price_lists WHERE vendor_id = $1 AND voided_at IS NULL AND is_current)`,
    [r.rows[0].vendor_id]);
}

/**
 * Bring a voided list back (owner 2026-11-27 08:51 CT). With `replace` the vendor's other full lists in use are voided in the
 * same transaction (each one written to the history, reason "Replaced by restoring …"), and the restored list is the one in
 * use — the same rule as importing a full list. Without it the list comes back next to the lists in use, counted in the grid
 * only if the vendor had none. Labelled lists (specials, my saved lists) are never voided by a restore.
 */
export async function restoreList(c: PoolClient, listId: string, reason: string, uid: string, replace: boolean): Promise<{ voided_now: string[]; is_current: boolean }> {
  const l = (await c.query<{ vendor_id: string; file_name: string; list_date: string; label: string | null }>(
    `UPDATE perfume.price_lists SET voided_at = NULL, void_reason = NULL, is_current = false WHERE id = $1 AND voided_at IS NOT NULL
      RETURNING vendor_id, file_name, list_date::text, label`, [listId])).rows[0];
  if (!l) throw new ListRestoreError("list_not_voided");
  const voidedNow: string[] = [];
  if (replace) {
    const why = `Replaced by restoring ${l.file_name} (${l.list_date.slice(0, 10)})`;
    const gone = await c.query<{ id: string }>(
      `UPDATE perfume.price_lists SET is_current = false, voided_at = now(), void_reason = $3
        WHERE vendor_id = $1 AND id <> $2 AND voided_at IS NULL AND label IS NULL RETURNING id`, [l.vendor_id, listId, why]);
    for (const g of gone.rows) { voidedNow.push(g.id); await listEvent(c, g.id, "voided", why, uid, { replaced_by_list_id: listId }); }
  }
  const cur = await c.query(
    `UPDATE perfume.price_lists SET is_current = true WHERE id = $1
       AND ($2 OR NOT EXISTS (SELECT 1 FROM perfume.price_lists WHERE vendor_id = $3 AND id <> $1 AND voided_at IS NULL AND is_current))`,
    [listId, replace, l.vendor_id]);
  await listEvent(c, listId, "restored", reason, uid, { replace, voided_now: voidedNow });
  return { voided_now: voidedNow, is_current: (cur.rowCount ?? 0) > 0 };
}

/** My saved lists (offer / inventory). A saved list is every live list of that vendor sharing one name (label); a list
 *  with no name is its own saved list. Numbered per kind in the order imported (Offer 1, Offer 2 …). */
export type SavedListLine = { id: string; vendor_id: string; vendor_name: string; kind: "offer" | "inventory"; label: string | null; file_name: string;
  list_date: string; rows_saved: number; is_current: boolean; imported_at: string };
export type SavedList = { key: string; vendor_id: string; vendor_name: string; kind: "offer" | "inventory"; number: number; name: string;
  list_ids: string[]; files: string[]; first_date: string; last_date: string; lines: number; in_use: boolean; imported_at: string };
export function groupSavedLists(lines: SavedListLine[]): SavedList[] {
  const by = new Map<string, SavedList>();
  const sorted = [...lines].sort((a, b) => a.imported_at.localeCompare(b.imported_at) || a.list_date.localeCompare(b.list_date) || a.id.localeCompare(b.id));
  for (const l of sorted) {
    const key = l.label ?? l.id;
    const k = `${l.vendor_id}|${key}`;
    const g = by.get(k);
    if (!g) {
      by.set(k, { key, vendor_id: l.vendor_id, vendor_name: l.vendor_name, kind: l.kind, number: 0, name: l.label ?? `${l.file_name} · ${l.list_date}`,
        list_ids: [l.id], files: [l.file_name], first_date: l.list_date, last_date: l.list_date, lines: l.rows_saved, in_use: l.is_current, imported_at: l.imported_at });
    } else {
      g.list_ids.push(l.id); g.files.push(l.file_name); g.lines += l.rows_saved; g.in_use = g.in_use && l.is_current;
      if (l.list_date < g.first_date) g.first_date = l.list_date;
      if (l.list_date > g.last_date) g.last_date = l.list_date;
    }
  }
  const out = [...by.values()];
  const n: Record<string, number> = {};
  for (const g of out) g.number = n[g.kind] = (n[g.kind] ?? 0) + 1;
  return out;
}
export async function mySavedLists(c: PoolClient): Promise<SavedList[]> {
  const r = await c.query<SavedListLine>(
    `SELECT l.id, l.vendor_id, v.name AS vendor_name, v.kind, l.label, l.file_name, l.list_date::text,
            l.rows_saved, l.is_current, l.imported_at::text
       FROM perfume.price_lists l JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE l.voided_at IS NULL AND v.kind IN ('offer', 'inventory') AND v.archived_at IS NULL`);
  return groupSavedLists(r.rows);
}
export class SavedListError extends Error {}
/** Puts one saved list in use for that vendor (every other saved list of it is kept, out of use). key null = none in use. */
export async function useSavedList(c: PoolClient, vendorId: string, key: string | null): Promise<{ in_use: number }> {
  const v = await vendorById(c, vendorId);
  if (v.kind !== "offer" && v.kind !== "inventory") throw new SavedListError("only my offer list and my inventory have saved lists");
  if (key != null) {
    const hit = await c.query(`SELECT 1 FROM perfume.price_lists WHERE vendor_id = $1 AND voided_at IS NULL AND COALESCE(label, id::text) = $2 LIMIT 1`, [vendorId, key]);
    if (!hit.rowCount) throw new SavedListError("saved list not found");
  }
  const r = await c.query(
    `UPDATE perfume.price_lists SET is_current = ($2::text IS NOT NULL AND COALESCE(label, id::text) = $2::text) WHERE vendor_id = $1 AND voided_at IS NULL RETURNING is_current`,
    [vendorId, key]);
  return { in_use: r.rows.filter((x: { is_current: boolean }) => x.is_current).length };
}

/** L.158 — ONE list of mine (owner 2026-12-14 16:18 CT: "all lists should be merged into jsut one … i need updated
 *  inventory quantities. costs etc, if costs change then we need to adjust margins"). One file, one name: every line
 *  carries its cost AND my selling price. The cost side is stored on my inventory vendor (avg cost, qty, stock by
 *  location) and the price side on my offer vendor (cash price, credit kept in the line), both under the SAME name, so
 *  every engine keeps reading cost and price where it reads them today, margins follow the new cost, and the picker
 *  shows ONE list. Lines without my price are on the cost side only (they still show stock and cost). */
export type MyListRowIn = { row_no: number; raw?: unknown; upc?: string | null; sku?: string | null; brand?: string | null; description: string;
  size_text?: string | null; gender?: string | null; type?: string | null; section?: string | null;
  cost: number | string | null; cash: number | string | null; qty?: number | string | null; qty_by_location?: Record<string, unknown> | null };
export type MyListIn = { list_date: string; label: string; file_name: string; rows: MyListRowIn[] };
export async function ownListVendors(c: PoolClient): Promise<{ offer: string; inventory: string }> {
  const r = (await c.query<{ id: string; kind: string }>(
    `SELECT id::text, kind FROM perfume.vendors WHERE kind IN ('offer', 'inventory') AND archived_at IS NULL`)).rows;
  const offer = r.filter((v) => v.kind === "offer"), inventory = r.filter((v) => v.kind === "inventory");
  if (offer.length !== 1 || inventory.length !== 1)
    throw new SavedListError(`my list needs one offer and one inventory vendor (found ${offer.length} offer, ${inventory.length} inventory)`);
  return { offer: offer[0]!.id, inventory: inventory[0]!.id };
}
export async function importMyList(c: PoolClient, userId: string, b: MyListIn): Promise<{ label: string; cost: { list_id: string; check: ImportCheck }; price: { list_id: string; check: ImportCheck } | null }> {
  const v = await ownListVendors(c);
  const line = (r: MyListRowIn) => ({ sheet: b.label, row_no: r.row_no, raw: r.raw ?? { ...r }, upc: r.upc ?? null, sku: r.sku ?? null, brand: r.brand ?? null,
    description: r.description, size_text: r.size_text ?? null, gender: r.gender ?? null, type: r.type ?? null, section: r.section ?? null,
    qty: r.qty ?? null, qty_by_location: r.qty_by_location ?? null });
  const body = (vendor_id: string, rows: ImportIn["rows"]): ImportIn => {
    const draft: ImportIn = { vendor_id, list_date: b.list_date, label: b.label, file_name: b.file_name, source_kind: "xlsx", rows_read: rows.length,
      file_price_total_cents: 0, rows, save_as_new: true };
    return { ...draft, file_price_total_cents: prepare(draft, true).total };
  };
  const costRows = b.rows.map((r) => ({ ...line(r), price: r.cost }));
  const priceRows = b.rows.filter((r) => (toCents(r.cash) ?? 0) > 0).map((r) => ({ ...line(r), price: r.cash }));
  const cost = await importList(c, userId, body(v.inventory, costRows));
  const price = priceRows.length ? await importList(c, userId, body(v.offer, priceRows)) : null;
  return { label: b.label, cost, price };
}
/** Puts the list of that name in use on BOTH sides (prices and costs). A side that has no list of that name keeps its
 *  list in use; key null = none in use on either side. Nothing is deleted. */
export async function useMyList(c: PoolClient, key: string | null): Promise<{ price_in_use: number; cost_in_use: number }> {
  const v = await ownListVendors(c);
  const one = async (vendorId: string) => {
    if (key != null) {
      const has = await c.query(`SELECT 1 FROM perfume.price_lists WHERE vendor_id = $1 AND voided_at IS NULL AND COALESCE(label, id::text) = $2 LIMIT 1`, [vendorId, key]);
      if (!has.rowCount) return (await c.query(`SELECT 1 FROM perfume.price_lists WHERE vendor_id = $1 AND voided_at IS NULL AND is_current`, [vendorId])).rowCount ?? 0;
    }
    return (await useSavedList(c, vendorId, key)).in_use;
  };
  const known = await c.query(`SELECT 1 FROM perfume.price_lists WHERE vendor_id = ANY($1::uuid[]) AND voided_at IS NULL AND COALESCE(label, id::text) = $2 LIMIT 1`,
    [[v.offer, v.inventory], key ?? ""]);
  if (key != null && !known.rowCount) throw new SavedListError("saved list not found");
  return { price_in_use: await one(v.offer), cost_in_use: await one(v.inventory) };
}

/** Owner switch: count this list in the grid (current) or not. Voided lists cannot be switched. */
export async function setListCurrent(c: PoolClient, listId: string, current: boolean) {
  const r = await c.query(`UPDATE perfume.price_lists SET is_current = $2 WHERE id = $1 AND voided_at IS NULL`, [listId, current]);
  if (!r.rowCount) throw new Error("list_not_found");
}

/* ---------------- review & confirm ---------------- */

/** The engine's reading of a Review line, remembered per exact input and per brand fingerprint (same input, same
 * brand index → same reading). Dropped whole when the fingerprint changes. */
const identityCache = new Map<string, Identity>();
let identityCacheSig: string | null = null;
function cachedIdentity(line: { description: string; brand: string | null; size: string | null; gender: string | null }, aliases: Record<string, string>): Identity {
  const sig = currentNameBrandsSig();
  if (sig === null) return identify({ ...line, brandAliases: aliases });
  if (sig !== identityCacheSig || identityCache.size > 250_000) { identityCache.clear(); identityCacheSig = sig; }
  const key = JSON.stringify([line.description, line.brand, line.size, line.gender]);
  let id = identityCache.get(key);
  if (!id) { id = identify({ ...line, brandAliases: aliases }); identityCache.set(key, id); }
  return id;
}

/** Review filters read from the line itself (owner 2026-11-15: "filter by men or women, or by gender or by type, or set
 * or tester or those with suggestions"). Values are the engine's own reading of the vendor line: gender M / W / U / none,
 * type (EDT, EDP, PARFUM …), kind (SET, TESTER, MINI, REFILL … or NONE for a regular bottle), category, brand. */
/** Owner 2026-11-15 19:24 CT: "the selector or filter for only those that have suggestions … 70 and up". `suggest` reads the
 *  line's OWN suggestions (the best one's % alike): "any" = has a suggestion, "95"/"90"/"80"/"70" = best is at least that
 *  % alike, "none" = no suggestion. */
export const REVIEW_SUGGEST_BUCKETS = ["any", "95", "90", "80", "70", "none"] as const;
export type ReviewSuggestBucket = (typeof REVIEW_SUGGEST_BUCKETS)[number];
export type ReviewLineFilters = { gender?: string[]; conc?: string[]; kind?: string[]; category?: string[]; brand?: string[]; suggest?: ReviewSuggestBucket };
export type ReviewFacet = { value: string; count: number };

export async function reviewQueue(c: PoolClient, opts: { list_id?: string; list_ids?: string[]; q?: string; status?: "review" | "unmatched"; mine?: "offer"; limit: number; offset: number } & ReviewLineFilters) {
  // Filters (owner 2026-11-12: "1788 items, lets have the filters"): one vendor list, words in the vendor's line,
  // and "has a suggestion" (review) vs "nothing close" (unmatched).
  const cond: string[] = [];
  const fp: unknown[] = [];
  const lists = [...(opts.list_ids ?? []), ...(opts.list_id ? [opts.list_id] : [])];
  if (lists.length) { fp.push(lists); cond.push(`r.list_id = ANY($${fp.length}::uuid[])`); }
  if (opts.status) { fp.push(opts.status); cond.push(`r.match_status = $${fp.length}`); }
  for (const w of (opts.q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 6)) {
    fp.push(w); cond.push(`(r.description ILIKE '%' || $${fp.length} || '%' OR coalesce(r.brand,'') ILIKE '%' || $${fp.length} || '%' OR coalesce(r.upc,'') = $${fp.length} OR coalesce(r.sku,'') = $${fp.length})`);
  }
  const where = cond.length ? `AND ${cond.join(" AND ")}` : "";
  const tStart = Date.now();
  await loadNameBrands(c);
  const tBrands = Date.now();
  const base = `FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.match_status <> 'matched' AND l.is_current AND l.voided_at IS NULL ${where}`;
  // Narrowed to my offer list: every waiting line is read (a few thousand at most) and kept only when it can be one
  // of my offer items; paging happens after that filter.
  const mine = opts.mine === "offer";
  // Every waiting line is read (measured 2026-11-15: 1,496 on current lists) so the line filters — which come from the
  // engine's reading of the text, not from a column — and their counts are exact; paging happens after the filters.
  const rows = await c.query(
    `SELECT r.id, r.list_id, l.vendor_id, v.name AS vendor_name, r.row_no, r.upc, r.sku, r.brand, r.description, r.size_text, r.case_pack, r.price_cents, r.match_status, r.suggestions, r.gender_override
       ${base} ORDER BY v.name, r.row_no`, fp);
  const tRows = Date.now();
  const offerItems: OfferItem[] = mine ? (await c.query<OfferItem>(
    // my_desc: my own offer-list wording for the item (owner 2026-11-14: "showing my description name and la
    // esperanza description name … so i can verify they are matched correctly").
    `SELECT i.id, i.brand, i.name, i.size_ml::float8 AS size_ml, NULLIF(i.conc, '') AS conc, NULLIF(i.gender, '') AS gender, i.flags, i.display_name,
            string_agg(DISTINCT r.description, ' | ') AS my_desc
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
       JOIN perfume.items i ON i.id = r.item_id
      WHERE v.kind = 'offer' AND l.is_current AND l.voided_at IS NULL AND i.merged_into_id IS NULL
      GROUP BY i.id`)).rows : [];
  const myDesc = new Map(offerItems.map((o) => [o.id, (o as OfferItem & { my_desc?: string | null }).my_desc ?? null]));
  // The vendor's line split into the owner's columns: brand (canonical — CK → CALVIN KLEIN), model, size, type,
  // gender, tester/set, country, pieces per box, the vendor's code — the same reading the import engine used.
  const ba = await c.query<{ alias: string; brand: string }>(`SELECT alias, brand FROM perfume.brand_aliases`);
  const aliases = { ...BUILTIN_BRAND_ALIASES, ...Object.fromEntries(ba.rows.map((a) => [a.alias, a.brand])) };
  // Owner 2026-11-15 20:10 CT ("if they have the upc in common"): a waiting line whose barcode is already on an item gets
  // that item as its FIRST suggestion, read now (no rematch needed). % alike stays the words' own similarity.
  const lineUpcs = [...new Set(rows.rows.map((r: Record<string, unknown>) => String(r.upc ?? "").trim()).filter(Boolean))];
  const upcItems = new Map<string, { id: string; display_name: string; brand: string; name: string }>();
  if (lineUpcs.length) {
    for (const u of (await c.query<{ upc: string; id: string; display_name: string; brand: string; name: string }>(
      `SELECT u.upc, i.id, i.display_name, i.brand, i.name FROM perfume.item_upcs u JOIN perfume.items i ON i.id = u.item_id
        WHERE u.upc = ANY($1::text[]) AND i.merged_into_id IS NULL`, [lineUpcs])).rows) upcItems.set(u.upc, u);
  }
  const withUpcSuggestion = (r: Record<string, unknown>): Record<string, unknown> => {
    const hit = upcItems.get(String(r.upc ?? "").trim());
    if (!hit) return r;
    const list = (r.suggestions as Array<{ item_id: string }> | null) ?? [];
    if (list[0]?.item_id === hit.id) return r;
    const words = Math.round(Math.max(similarity(String(r.description ?? ""), hit.name), similarity(String(r.description ?? ""), `${hit.brand} ${hit.name}`)) * 100) / 100;
    return { ...r, suggestions: [{ item_id: hit.id, display_name: hit.display_name, score: words, why: `same UPC ${String(r.upc)} — check the words` }, ...list.filter((x) => x.item_id !== hit.id)].slice(0, 5) };
  };
  rows.rows = rows.rows.map(withUpcSuggestion);
  const out = rows.rows.map((r: Record<string, unknown>) => {
    const id = cachedIdentity({ description: String(r.description ?? ""), brand: (r.brand as string | null) ?? null, size: (r.size_text as string | null) ?? null, gender: (r.gender_override as string | null) ?? null }, aliases);
    const tail = vendorLineTail(String(r.description ?? ""));
    const base = { ...r, brand_name: id.brand || null, model: id.nameText || null, size_ml: id.sizeMl, conc: id.conc || null, gender: id.gender || null,
      flags: id.flags.join(" "), category: categoryOf(id.gender, id.flags), country: tail.country, case_pack: (r.case_pack as number | null) ?? tail.casePack, sku: (r.sku as string | null) ?? tail.code };
    if (!mine) return base;
    // My offer items first among the suggestions; the engine's own suggestions stay below them.
    const offer = offerCandidates({ description: String(r.description ?? ""), brand: (r.brand as string | null) ?? null }, id, offerItems);
    const engine = ((r.suggestions as Array<{ item_id: string }> | null) ?? []);
    // Only the strict offer candidates count as "my item" — the engine's old suggestions never do.
    const forMine = [...offer];
    return { ...base, suggestions: [...forMine, ...engine.filter((s) => !forMine.some((o) => o.item_id === s.item_id))], for_my_item: forMine[0] ? (forMine[0] as { display_name?: string }).display_name ?? null : null, for_my_desc: forMine[0] ? myDesc.get(forMine[0].item_id) ?? null : null, _mine: forMine.length > 0 };
  });
  const tRead = Date.now();
  type LineRow = Record<string, unknown> & { _mine?: boolean; for_my_item?: string | null; vendor_name?: unknown; gender?: string | null; conc?: string | null; flags?: string; category?: string; brand_name?: string | null };
  // Grouped by my item, then vendor, so the owner confirms item by item.
  const scoped: LineRow[] = !mine ? (out as LineRow[]) : (out as LineRow[]).filter((r) => r._mine)
    .sort((a, b) => String(a.for_my_item).localeCompare(String(b.for_my_item)) || String(a.vendor_name).localeCompare(String(b.vendor_name)))
    .map(({ _mine: _drop, ...rest }) => rest);
  const genderOf = (r: LineRow) => (r.gender ? String(r.gender) : "none");
  const concOf = (r: LineRow) => (r.conc ? String(r.conc) : "none");
  const kindsOf = (r: LineRow) => { const f = String(r.flags ?? "").split(/\s+/).filter(Boolean); return f.length ? f : ["NONE"]; };
  const catOf = (r: LineRow) => String(r.category ?? "Unknown");
  const brandOf = (r: LineRow) => (r.brand_name ? String(r.brand_name) : "none");
  const bestPct = (r: LineRow) => {
    const s = (r.suggestions as Array<{ score?: number }> | null | undefined)?.[0];
    return s && typeof s.score === "number" ? Math.round(s.score * 100) : null;
  };
  const inBucket = (r: LineRow, b: ReviewSuggestBucket) => {
    const pct = bestPct(r);
    if (b === "none") return pct == null;
    if (b === "any") return pct != null;
    return pct != null && pct >= Number(b);
  };
  const want = (vals: string[] | undefined) => (vals?.length ? new Set(vals) : null);
  const wG = want(opts.gender), wC = want(opts.conc), wK = want(opts.kind), wCat = want(opts.category), wB = want(opts.brand);
  const pass = (r: LineRow, skip?: "gender" | "conc" | "kind" | "category" | "brand" | "suggest") =>
    (skip === "gender" || !wG || wG.has(genderOf(r))) && (skip === "conc" || !wC || wC.has(concOf(r))) &&
    (skip === "kind" || !wK || kindsOf(r).some((k) => wK.has(k))) && (skip === "category" || !wCat || wCat.has(catOf(r))) &&
    (skip === "brand" || !wB || wB.has(brandOf(r))) && (skip === "suggest" || !opts.suggest || inBucket(r, opts.suggest));
  // Each filter's counts are measured with every OTHER filter applied, so a count is the number of lines that choice shows.
  const facet = (key: "gender" | "conc" | "kind" | "category" | "brand", read: (r: LineRow) => string[]): ReviewFacet[] => {
    const n = new Map<string, number>();
    for (const r of scoped) if (pass(r, key)) for (const v of read(r)) n.set(v, (n.get(v) ?? 0) + 1);
    return [...n].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
  };
  const kept = scoped.filter((r) => pass(r));
  // Measured per request (owner 2026-11-15: "make it faster"): where a Review read spends its time.
  console.info(JSON.stringify({ perfume_review_ms: { brands: tBrands - tStart, rows: tRows - tBrands, read: tRead - tRows, total: Date.now() - tStart, lines: rows.rows.length, cached: identityCache.size } }));
  return {
    rows: kept.slice(opts.offset, opts.offset + opts.limit),
    total: kept.length,
    facets: {
      gender: facet("gender", (r) => [genderOf(r)]), conc: facet("conc", (r) => [concOf(r)]), kind: facet("kind", kindsOf),
      category: facet("category", (r) => [catOf(r)]), brand: facet("brand", (r) => [brandOf(r)]),
      // Each bucket counted with every other filter applied (the buckets overlap: 95%+ is inside 70%+ and "any").
      suggest: REVIEW_SUGGEST_BUCKETS.map((b) => ({ value: b, count: scoped.filter((r) => pass(r, "suggest") && inBucket(r, b)).length })),
    },
  };
}

/**
 * Owner confirms a line: it IS this item (or a new item). Remembered as this vendor's spelling and SKU, attaches
 * the line's UPC to the item, and applies to every other unconfirmed line of that vendor with the same spelling or SKU.
 */

export type ConfirmResult =
  | { action: "linked"; item_id: string; rows_linked: number; upc_kept_on?: string | null }
  | { action: "twin_candidate"; candidates: Array<{ id: string; display_name: string; brand: string; identity_key: string }> };

export async function confirmRow(c: PoolClient, userId: string, rowId: string, target: { item_id?: string; create_new?: boolean; force_create?: boolean }, index?: MatchIndex): Promise<ConfirmResult> {
  const row = (await c.query<{ id: string; list_id: string; vendor_id: string; upc: string | null; sku: string | null; brand: string | null; description: string; size_text: string | null; identity_key: string; loose_key: string; gender_override: string | null }>(
    `SELECT r.id, r.list_id, l.vendor_id, r.upc, r.sku, r.brand, r.description, r.size_text, r.identity_key, r.loose_key, r.gender_override
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id WHERE r.id = $1`, [rowId])).rows[0];
  if (!row) throw new Error("row_not_found");
  let itemId = target.item_id ?? null;
  if (!itemId && target.create_new) {
    // Only the line's own reading is needed here; a bulk "create new" passes the index it loaded once (measured 11-16:
    // reloading ~20,000 items for every line made 3,000 lines take hours).
    const ix = index ?? await loadIndex(c);
    const m = matchLine(ix, row.vendor_id, { description: row.description, brand: row.brand, size_text: row.size_text, gender: row.gender_override }, { allowNewItem: false });
    let id = m.identity;
    // L.109 (12-10, measured: 8 current HK lines — "KATE SPADE EDP 100ML (WT)", "PUMA EDT 50ML (MT)", "TOMMY EDC 100ML (MT)" —
    // could never be filed: their only words are the house, so the reading had no name and "create" failed with a 500).
    // A line that names only the house is the house's own fragrance; the desk already files those as "KATE SPADE · KATE SPADE".
    if (!id.nameWords.length && id.brand) {
      const nameWords = id.brand.split(/\s+/).filter(Boolean);
      const key0 = [id.brand, nameWords.join(" "), id.sizeMl ?? "?", id.conc || "?", id.gender || "?", [...id.flags].sort().join("+")].join("|");
      id = { ...id, nameWords, nameText: id.brand, key: id.contents ? `${key0}|${id.contents}` : key0 };
    }
    if (!id.nameWords.length) throw new Error("item_needs_a_name");
    // The same reading IS the same product: when a live item already holds this identity (another vendor's line, or an
    // earlier line of the same bulk), the line links to it. Inserting again broke items_identity_key_uq and rolled back
    // the whole bulk (measured 11-16, 100 lines per batch).
    const same = (await c.query<{ id: string }>(`SELECT id FROM perfume.items WHERE identity_key = $1 AND merged_into_id IS NULL LIMIT 1`, [id.key])).rows[0];
    if (same) itemId = same.id;
    else {
      // RC11: brand-less lines only — check for loose-key twins (same name+size+flags, different brand spelling).
      // For branded items identity_key already disambiguates; loose_key twins are only relevant for brand-less readings
      // (matching engine also uses loose_key only for brand-less lines). Owner decision only — never auto-merge (M10).
      if (!id.brand && !target.force_create) {
        const twins = await c.query<{ id: string; display_name: string; brand: string; identity_key: string }>(
          `SELECT id, display_name, brand, identity_key FROM perfume.items WHERE loose_key = $1 AND merged_into_id IS NULL LIMIT 10`,
          [looseKey(id)]);
        if (twins.rows.length > 0) return { action: "twin_candidate", candidates: twins.rows };
      }
      const ins = await c.query<{ id: string }>(
        `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, flags, identity_key, loose_key, display_name, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [id.brand, id.nameText, id.sizeMl, id.conc, id.gender, id.flags, id.key, looseKey(id), displayNameOf(id), userId]);
      itemId = ins.rows[0].id;
    }
  }
  if (!itemId) throw new Error("item_required");
  const textKey = [row.brand ?? "", row.description, row.size_text ?? ""].join(" ").toUpperCase().replace(/\s+/g, " ").trim();
  await c.query(
    `INSERT INTO perfume.item_aliases (item_id, vendor_id, text_key, method, confirmed_by, confirmed_at) VALUES ($1,$2,$3,'confirmed',$4,now())
     ON CONFLICT (vendor_id, text_key) WHERE text_key IS NOT NULL DO UPDATE SET item_id = EXCLUDED.item_id, method = 'confirmed', confirmed_by = EXCLUDED.confirmed_by, confirmed_at = now()`,
    [itemId, row.vendor_id, textKey, userId]);
  if (row.sku && isProductCode(row.sku)) {
    await c.query(
      `INSERT INTO perfume.item_aliases (item_id, vendor_id, sku, method, confirmed_by, confirmed_at) VALUES ($1,$2,$3,'confirmed',$4,now())
       ON CONFLICT (vendor_id, sku) WHERE sku IS NOT NULL DO UPDATE SET item_id = EXCLUDED.item_id, method = 'confirmed', confirmed_by = EXCLUDED.confirmed_by, confirmed_at = now()`,
      [itemId, row.vendor_id, row.sku, userId]);
  }
  // The owner's confirmation is the authority on what a barcode is (owner 2026-11-14: "AZZ WTD … REFILL … it is not the
  // same item at all"): the barcode moves to the item he chose, so the next import links it there too.
  // Except a NEW item made from the line ("create new"): the barcode already on another item stays there. A line that
  // is a different KIND of product than the item carrying its barcode (TESTER / SET / MINI of the plain bottle, measured
  // 11-16: 694 waiting lines) becomes its own item, and the plain bottle must keep linking every vendor's plain line.
  // Only a real barcode is filed: lines stored before normalizeUpc checked its length after the zero strip (PCA "9188307",
  // 11-16) would break item_upcs_upc_check and roll back a whole bulk.
  const upc = normalizeUpc(row.upc);
  let upcKeptOn: string | null = null;
  if (upc) {
    // F21 (confirm-keeps-regular-upc-on-tester-relink): when linking a tester/set/mini/refill item, the
    // regular item's barcode must stay on the regular item. Only the row gets relinked; the UPC does not move.
    if (!target.create_new) {
      const targetPt = (await c.query<{ product_type: string | null }>(
        `SELECT product_type FROM perfume.items WHERE id = $1`, [itemId])).rows[0]?.product_type ?? null;
      if (targetPt && /tester|set|mini|refill/i.test(targetPt)) {
        const holder = (await c.query<{ item_id: string }>(
          `SELECT item_id::text FROM perfume.item_upcs WHERE upc = $1 AND item_id <> $2::uuid LIMIT 1`, [upc, itemId])).rows[0];
        if (holder) upcKeptOn = holder.item_id;
      }
      // L.117 (owner 12-10 14:47 CT "folow pca it is most important"): relinking one line never takes a barcode
      // away from an item that other lines (any vendor) still carry under it — a mistyped barcode on one list
      // (HK "BELLA VITA MIST 250ML" carrying the EDP barcode) must not steal it from the PCA/MTZ-backed product.
      // Moving a barcode on purpose is POST /item-file/:id/upcs.
      if (!upcKeptOn) {
        const backed = (await c.query<{ item_id: string }>(
          `SELECT u.item_id::text FROM perfume.item_upcs u
            WHERE u.upc = $1 AND u.item_id <> $2::uuid
              AND EXISTS (SELECT 1 FROM perfume.price_list_rows r
                           WHERE r.item_id = u.item_id AND r.id <> $3::uuid
                             AND ltrim(r.upc, '0') = ltrim($1, '0'))
            LIMIT 1`, [upc, itemId, rowId])).rows[0];
        if (backed) upcKeptOn = backed.item_id;
      }
    }
    if (!upcKeptOn) {
      await c.query(
        target.create_new
          ? `INSERT INTO perfume.item_upcs (upc, item_id, first_seen_list_id) VALUES ($1,$2,$3) ON CONFLICT (upc) DO NOTHING`
          : `INSERT INTO perfume.item_upcs (upc, item_id, first_seen_list_id) VALUES ($1,$2,$3) ON CONFLICT (upc) DO UPDATE SET item_id = EXCLUDED.item_id`,
        [upc, itemId, row.list_id]);

    }
  }
  // This line is relinked even when it was matched (a wrong match is corrected here); other lines with the same
  // text / SKU follow only when they are not matched yet. Only a real product code pulls other lines: HAZ files the
  // gender ("M" / "W") in its SKU column, and confirming one HAZ line on 12-14 pulled 3 unrelated HAZ "M" lines
  // (Althair, Curve Sport, Curve Wave) onto Clinique Happy. isProductCode needs a digit, as the alias insert above.
  const followSku = row.sku && isProductCode(row.sku) ? String(row.sku) : null;
  const applied = await c.query(
    `UPDATE perfume.price_list_rows r SET item_id = $1, match_method = 'confirmed', match_status = 'matched', suggestions = '[]'::jsonb
       FROM perfume.price_lists l
      WHERE l.id = r.list_id AND l.vendor_id = $2
        AND (r.id = $3 OR r.match_status <> 'matched') AND (r.id = $3 OR (upper(regexp_replace(concat_ws(' ', coalesce(r.brand,''), r.description, coalesce(r.size_text,'')), '\\s+', ' ', 'g')) = $4)
             OR ($5::text IS NOT NULL AND r.sku = $5))`,
    [itemId, row.vendor_id, rowId, textKey, followSku]);
  return { action: "linked", item_id: itemId, rows_linked: applied.rowCount ?? 0, ...(upcKeptOn ? { upc_kept_on: upcKeptOn } : {}) };
}

/** The barcode's item offered to a line of ANOTHER kind (matchLine upcKindClash): decided one line at a time, never in bulk. */
export const isKindClashSuggestion = (why: string | null | undefined): boolean => /^same UPC .* line is .*, item is .*; check$/.test(why ?? "");

export type BulkAction =
  | { action: "confirm_best"; row_ids: string[] }
  | { action: "link_item"; row_ids: string[]; item_id: string }
  | { action: "create_new"; row_ids: string[] }
  | { action: "set_gender"; row_ids: string[]; gender: "M" | "W" | "U" }
  // L.107.1 — unlink: set match_status=review, item_id=null, recompute suggestions; keep history rows.
  | { action: "unlink"; row_ids: string[] };

/**
 * Owner 2026-11-12: "we need to have multiple selector to change gender or assign …". One action over many review
 * lines, all-or-nothing in one transaction (the route's). confirm_best / link_item / create_new reuse confirmRow, so a
 * bulk confirmation is exactly N single confirmations. set_gender stores the owner's gender on the line (the vendor's
 * text is never edited) and re-runs the engine on it: a line the engine can now identify links by itself.
 */
export async function bulkReview(c: PoolClient, userId: string, b: BulkAction) {
  const out = { rows: b.row_ids.length, linked: 0, items_created: 0, now_matched: 0, skipped: [] as Array<{ row_id: string; reason: string }> };
  if (b.action === "set_gender") {
    await c.query(`UPDATE perfume.price_list_rows SET gender_override = $2 WHERE id = ANY($1::uuid[]) AND match_status <> 'matched'`, [b.row_ids, b.gender]);
    const ix = await loadIndex(c);
    const rows = await c.query<{ id: string; vendor_id: string; upc: string | null; sku: string | null; brand: string | null; description: string; size_text: string | null }>(
      `SELECT r.id, l.vendor_id, r.upc, r.sku, r.brand, r.description, r.size_text FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
        WHERE r.id = ANY($1::uuid[]) AND r.match_status <> 'matched'`, [b.row_ids]);
    for (const r of rows.rows) {
      const m = matchLine(ix, r.vendor_id, { upc: r.upc, sku: r.sku, description: r.description, brand: r.brand, size_text: r.size_text, gender: b.gender }, { allowNewItem: false });
      if (m.itemId) {
        await c.query(`UPDATE perfume.price_list_rows SET item_id = $2, match_method = $3, match_status = 'matched', suggestions = '[]'::jsonb, identity_key = $4, loose_key = $5 WHERE id = $1`,
          [r.id, m.itemId, m.method, m.identity.key, looseKey(m.identity)]);
        out.now_matched++;
      } else {
        await c.query(`UPDATE perfume.price_list_rows SET match_status = $2, suggestions = $3::jsonb, identity_key = $4, loose_key = $5 WHERE id = $1`,
          [r.id, m.status, JSON.stringify(m.suggestions), m.identity.key, looseKey(m.identity)]);
      }
    }
    return out;
  }
  // L.107.1 — unlink: move matched rows back to review, recompute suggestions, move UPCs off refused lines.
  if (b.action === "unlink") {
    const ix = await loadIndex(c);
    const rows = await c.query<{ id: string; vendor_id: string; upc: string | null; sku: string | null; brand: string | null; description: string; size_text: string | null; gender_override: string | null; match_method: string | null; item_id: string | null }>(
      `SELECT r.id, l.vendor_id, r.upc, r.sku, r.brand, r.description, r.size_text, r.gender_override, r.match_method, r.item_id
         FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
        WHERE r.id = ANY($1::uuid[])`, [b.row_ids]);
    for (const r of rows.rows) {
      // If the row was linked by UPC, record a upc_moved_out event so the barcode is no longer trusted.
      if (r.match_method === "upc" && r.upc && r.item_id) {
        await c.query(
          `INSERT INTO perfume.item_events (item_id, kind, detail, created_by) VALUES ($1, 'upc_moved_out', $2::jsonb, NULL)`,
          [r.item_id, JSON.stringify({ upc: r.upc, row_id: r.id, reason: "unlink_contradiction" })]);
      }
      // Recompute suggestions then move to review.
      const m = matchLine(ix, r.vendor_id, { upc: r.upc, sku: r.sku, description: r.description, brand: r.brand, size_text: r.size_text, gender: r.gender_override ?? null }, { allowNewItem: false });
      await c.query(
        `UPDATE perfume.price_list_rows SET item_id = NULL, match_method = NULL, match_status = 'review', suggestions = $2::jsonb, identity_key = $3, loose_key = $4 WHERE id = $1`,
        [r.id, JSON.stringify(m.suggestions), m.identity.key, looseKey(m.identity)]);
      out.linked++;
    }
    return out;
  }
  const bulkIx = b.action === "create_new" ? await loadIndex(c) : undefined;
  for (const id of b.row_ids) {
    let target: { item_id?: string; create_new?: boolean };
    if (b.action === "link_item") target = { item_id: b.item_id };
    else if (b.action === "create_new") target = { create_new: true };
    else {
      const r = (await c.query<{ match_status: string; suggestions: Array<{ item_id: string; why?: string }> }>(`SELECT match_status, suggestions FROM perfume.price_list_rows WHERE id = $1`, [id])).rows[0];
      if (!r) { out.skipped.push({ row_id: id, reason: "row_not_found" }); continue; }
      if (r.match_status === "matched") continue; // already linked by an earlier row's spelling
      if (!r.suggestions?.[0]?.item_id) { out.skipped.push({ row_id: id, reason: "no_suggestion" }); continue; }
      // Owner M5: a tester / refill is never linked to the regular bottle (or the reverse) by a bulk click. A best
      // suggestion that is the barcode's item of ANOTHER kind ("same UPC … line is TESTER, item is plain bottle") is
      // decided one line at a time — stored suggestions made before 12-10 carry it at up to 100 %.
      if (isKindClashSuggestion(r.suggestions[0].why)) { out.skipped.push({ row_id: id, reason: "kind_clash_decide_alone" }); continue; }
      target = { item_id: r.suggestions[0].item_id };
    }
    const already = (await c.query<{ match_status: string }>(`SELECT match_status FROM perfume.price_list_rows WHERE id = $1`, [id])).rows[0];
    if (!already) { out.skipped.push({ row_id: id, reason: "row_not_found" }); continue; }
    if (already.match_status === "matched") continue;
    try {
      const r = await confirmRow(c, userId, id, target, bulkIx);
      if (r.action === "twin_candidate") { out.skipped.push({ row_id: id, reason: "twin_candidate" }); continue; }
      out.linked += r.rows_linked;
      if (target.create_new) out.items_created++;
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      if (reason === "item_needs_a_name") { out.skipped.push({ row_id: id, reason }); continue; }
      throw e;
    }
  }
  return out;
}

/**
 * Re-runs the engine on every line still waiting in Review (current lists): a line the engine can now identify
 * links by itself, and every other line gets fresh suggestions under today's rules. Run after the engine
 * improves or new lists bring new items. The vendor's text and the owner's gender corrections are kept.
 */
/**
 * HEAL (import pass 1b, and Rematch since owner 2026-11-26 18:03 CT "CONTINUE"): an engine-made item takes the identity its
 * lines read today; if another live item already holds that identity, the stale one is MERGED into it (merged_into_id;
 * UPCs, aliases and rows repointed). Measured 00:05Z: P&C items created before the Euro "TT" tester rule (#29857) still
 * read "TT ATKINSONS AMBER EMPIRE" with no TESTER flag, so P&C's own tester lines sat in Review against them.
 */
/**
 * L.89 (owner 12-10 06:55 CT: "Yes unmerge button"): every merge the engine makes is written to both items' history, with
 * the exact lines and barcodes it moved — so Items › Merge history lists it and Unmerge gives back exactly those. Before
 * L.89 the Rematch merges left no history row (measured: 0 item_events for the 26 merges of 12-10 12:30 UTC).
 */
export async function recordEngineMerge(c: PoolClient, fromId: string, toId: string, source: "rematch_heal" | "rematch_split" | "brand_cleanup" | "rekey", movedRowIds: string[] = []) {
  const rowIds = movedRowIds.length ? movedRowIds
    : (await c.query<{ id: string }>(`SELECT id::text FROM perfume.price_list_rows WHERE item_id = $1`, [fromId])).rows.map((r) => r.id);
  const upcs = (await c.query<{ upc: string }>(
    `SELECT upc FROM perfume.item_upcs u WHERE item_id = $1 AND NOT EXISTS (SELECT 1 FROM perfume.item_upcs x WHERE x.item_id = $2 AND x.upc = u.upc)`, [fromId, toId])).rows.map((r) => r.upc);
  const names = new Map((await c.query<{ id: string; display_name: string; internal_code: string | null }>(
    `SELECT id::text, display_name, internal_code FROM perfume.items WHERE id = ANY($1::uuid[])`, [[fromId, toId]])).rows.map((r) => [r.id, r]));
  const detail = { source, lines: rowIds.length, row_ids: rowIds, upcs };
  await c.query(`INSERT INTO perfume.item_events (item_id, kind, detail, created_by) VALUES ($1, 'line_linked', $2::jsonb, NULL)`,
    [fromId, JSON.stringify({ merged_into_item_id: toId, into: names.get(toId)?.display_name ?? null, ...detail })]);
  await c.query(`INSERT INTO perfume.item_events (item_id, kind, detail, created_by) VALUES ($1, 'line_linked', $2::jsonb, NULL)`,
    [toId, JSON.stringify({ merged_from_item_id: fromId, from: names.get(fromId)?.display_name ?? null, tio_code: names.get(fromId)?.internal_code ?? null, ...detail })]);
}

/** Items whose identity a person set by hand: an edit in the item file (brand, name, size, type, gender, flags), a split,
 *  or a TIO internal code. A list's heal never renames or merges them (L.158, measured 12-14-2026: importing my list
 *  renamed 398 items and merged 10 — 336 of them hand-corrected on 12-13 — to HK's abbreviated report names). */
export async function handSetItems(c: PoolClient, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  return new Set((await c.query<{ id: string }>(
    `SELECT DISTINCT item_id::text AS id FROM perfume.item_events WHERE item_id = ANY($1::uuid[]) AND kind IN ('edited', 'split')
     UNION SELECT id::text FROM perfume.items WHERE id = ANY($1::uuid[]) AND internal_code IS NOT NULL`, [ids])).rows.map((r) => r.id));
}

export async function healItems(c: PoolClient, heals0: Map<string, Identity>): Promise<{ renamed: number; merged: number; mergedTo: Map<string, string> }> {
  const mergedTo = new Map<string, string>();
  let renamed = 0, merged = 0;
  const hand = await handSetItems(c, [...heals0.keys()]);
  const heals = new Map([...heals0].filter(([itemId]) => !hand.has(itemId)));
  for (const [itemId, id] of heals) {
    const holder = (await c.query<{ id: string }>(
      `SELECT id FROM perfume.items WHERE identity_key = $1 AND merged_into_id IS NULL AND id <> $2 LIMIT 1`, [id.key, itemId])).rows[0]?.id;
    if (holder) {
      await recordEngineMerge(c, itemId, holder, "rematch_heal");
      await mergeItemInto(c, itemId, holder);
      mergedTo.set(itemId, holder);
      merged += 1;
    } else {
      await c.query(
        `UPDATE perfume.items SET brand = $2, name = $3, size_ml = $4, conc = $5, gender = $6, flags = $7, identity_key = $8,
                loose_key = $9, display_name = $10, updated_at = now() WHERE id = $1`,
        [itemId, id.brand, id.nameText, id.sizeMl, id.conc, id.gender, id.flags, id.key, looseKey(id), displayNameOf(id)]);
      renamed += 1;
    }
  }
  return { renamed, merged, mergedTo };
}

/**
 * L.87 (Lead 12-10): what a heal may change. Measured 12-10 13:40 UTC on the live item file: the old heal would have
 * renamed 1,564 items and merged 350 — dropping a gender / type / size the line does not print (TOM FORD SOLEIL BLANC
 * lost "Unisex", HERMES L'OMBRE lost "EDP") and merging testers into regular bottles when a line's tester mark came from
 * the list's section header (BURBERRY SPORT 2 ml MINI TESTER → regular mini; owner M5). A heal now:
 *  - keeps every field the line does not print (gender, type, size) — it only ever adds what the line reads;
 *  - never adds or removes TESTER / REFILL (a different product, M5), never changes the kind (set / mini / body),
 *    and merges only into an item of the same kind;
 *  - does nothing when the filled reading is the item's own identity.
 */
const HEAL_BOTTLES = [[100, 105, 106, 110, 118, 120], [80, 85], [236, 240], [125, 130], [200, 207]];
function healSameBottle(a: number, b: number): boolean { return a === b || HEAL_BOTTLES.some((g) => g.includes(a) && g.includes(b)); }
const HEAL_NOT_A_HOUSE = new Set(["BODY", "MIST", "SPRAY", "SET", "TESTER", "MINI", "GIFT", "LOTION", "FRESH", "SIGNATURE", "UNASSIGNED", "VARIOUS"]);
/** L.158c: single letters the old reader kept as an item's name — the gender mark (M / W / U / L / F), never a fragrance word. */
const HEAL_NOISE_LETTERS = new Set(["M", "W", "U", "L", "F"]);

export function planHeal(ix: MatchIndex, cur: IndexItem, ids: Identity[], descriptions: string[] = []): Identity | null {
  const first = ids[0];
  if (!first || !ids.every((x) => x.key === first.key) || !first.brand) return null;
  // L.158c: a house-only bottle ("4711 3.4 EDC U") reads no name words. It heals only an item whose name is nothing but
  // noise — a gender letter the old reader kept as the name ("4711 · U", "JOCKEY · L") or the house's own words.
  const curNameW = (cur.identityKey.split("|")[1] ?? "").split(" ").filter(Boolean);
  const houseW = new Set(first.brand.split(/\s+/));
  const brandOnly = !first.nameWords.length && curNameW.length > 0 && curNameW.every((w) => HEAL_NOISE_LETTERS.has(w) || houseW.has(w));
  if (!first.nameWords.length && !brandOnly) return null;
  // The house must be one the line PRINTS (or its alias) — never one read from the product's name (L.83 hint only:
  // PARIS ROYALE "BLACK PETALS BLACK OPIUM" is a dupe house, not YSL), never a packaging word, never "UNASSIGNED".
  if (ids.some((x) => x.brandFrom === "product") || HEAL_NOT_A_HOUSE.has(first.brand)) return null;
  if (cur.brand && first.brand !== cur.brand) return null;
  // A house nobody else on the desk carries is a vendor code (OLDHA, PERFU, BEYON), not a house — and a house given to a
  // brandless item must be PRINTED on its line (its words or one of its aliases): "HEAVEN SCENT … EGYPTIAN MUSK" prints no
  // FREDERIC MALLE; "BOND 9 CHELSEA NIGHT" prints BOND.
  if (!cur.brand) {
    if (![...ix.items.values()].some((i) => i.id !== cur.id && i.brand === first.brand)) return null;
    const printed = ` ${(descriptions[0] ?? "").toUpperCase().replace(/[^A-Z0-9&]+/g, " ")} `;
    const names = [first.brand, ...Object.entries(ix.brandAliases).filter(([, b]) => b === first.brand).map(([a]) => a)];
    if (!names.some((n) => n.length >= 2 && printed.includes(` ${n.toUpperCase().replace(/[^A-Z0-9&]+/g, " ").trim()} `))) return null;
  }
  // A heal FILLS what the item lacks; it never overwrites a gender, type or size the item already has (M4: EXTRAIT ≠ PARFUM,
  // PARFUM ≠ EDP; ERAGON 1.5 ml ≠ 1 ml). A line that disagrees with its item stays for the owner, untouched.
  if (cur.gender && first.gender && cur.gender !== first.gender) return null;
  if (cur.conc && first.conc && cur.conc !== first.conc) return null;
  if (cur.sizeMl != null && first.sizeMl != null && !healSameBottle(cur.sizeMl, first.sizeMl)) return null;
  const distinct = (f: readonly string[]) => distinctProductOf(f);
  if (distinct(first.flags) !== distinct(cur.flags)) return null;
  const sizeMl = first.sizeMl ?? cur.sizeMl;
  const conc = first.conc || cur.conc || "";
  const gender = first.gender || cur.gender || "";
  const filled = (sizeMl === first.sizeMl && conc === first.conc && gender === first.gender) ? first : identify({
    description: [first.nameText, sizeMl != null ? `${sizeMl}ML` : "", conc, first.flags.join(" "), first.contents ? `+${first.contents}` : ""].filter(Boolean).join(" "),
    brand: first.brand, gender: gender === "M" ? "Men" : gender === "W" ? "Women" : gender === "U" ? "Unisex" : null, brandAliases: ix.brandAliases,
  });
  if (!filled.brand || (!filled.nameWords.length && !brandOnly) || filled.key === cur.identityKey) return null;
  const holderId = ix.byKey.get(filled.key);
  if (!holderId || holderId === cur.id) {
    // A RENAME (no other item holds the reading) only removes noise from the name — the house's own words once the house
    // is filled, or a printed barcode — and never adds or drops a word that names the fragrance (XERJOFF "1888",
    // YSL "REFILLABLE", "DYLAN BLUE" → "DYLAN BLUE TRAVEL", DSQUARED2 → "2 WOOD"). A changed name is a merge or the owner's.
    const oldW = (cur.identityKey.split("|")[1] ?? "").split(" ").filter(Boolean);
    const newW = (filled.key.split("|")[1] ?? "").split(" ").filter(Boolean);
    const brandW = new Set(filled.brand.split(/\s+/));
    if (newW.some((w) => !oldW.includes(w))) return null;
    if (oldW.some((w) => !newW.includes(w) && !brandW.has(w) && !/^\d{8,}$/.test(w) && !(brandOnly && HEAL_NOISE_LETTERS.has(w)))) return null;
    // L.158e (measured 12-16 French Perfumes import): the same words in another order is not a heal (AFNAN "HIS HIGHNESS X
    // BROWN" → "X HIS HIGHNESS BROWN"), and a heal never repeats a word the name already has ("NAGHAM CONCENTRATED OIL" →
    // "… OIL OIL", KHADLAJ / LATTAFA concentrated oils).
    if (newW.join(" ") !== oldW.join(" ") && newW.length === oldW.length && [...newW].sort().join(" ") === [...oldW].sort().join(" ")) return null;
  }
  {
    const count = (s: string) => { const m = new Map<string, number>(); for (const w of s.toUpperCase().split(/\s+/).filter(Boolean)) m.set(w, (m.get(w) ?? 0) + 1); return m; };
    const before = count(cur.name ?? ""), after = count(filled.nameText ?? "");
    if ([...after].some(([w, n]) => n > 1 && n > (before.get(w) ?? 0))) return null;
  }
  if (distinct(filled.flags) !== distinct(cur.flags)) return null;
  // The KIND of product never changes by a heal either (set / mini / body / various): a line that does not print
  // "SET" does not make a coffret a single bottle (measured: KALOO coffret, CH BAD BOY travel set, UNGARO WILD PETALS mist).
  if (productKind(filled.flags) !== productKind(cur.flags)) return null;
  // Flags are the same once UNBOXED is read as TESTER (L.79.1) — a heal never adds DAMAGED, EDITION or any other mark.
  const normFlags = (f: readonly string[]) => [...new Set(f.map((x) => (x === "UNBOXED" ? "TESTER" : x)))].sort().join("+");
  if (normFlags(filled.flags) !== normFlags(cur.flags)) return null;
  const holder = ix.byKey.get(filled.key);
  if (holder && holder !== cur.id) {
    const h = ix.items.get(holder);
    if (!h || distinct(h.flags) !== distinct(cur.flags) || productKind(h.flags) !== productKind(cur.flags)) return null;
    // Two bottles of different gender / type are two products — a merge never joins them (PRADA INFUSION DE CEDRE (U) ≠ IRIS CEDRE (W)).
    if (cur.gender && h.gender && cur.gender !== h.gender) return null;
    if (cur.conc && h.conc && cur.conc !== h.conc) return null;
  }
  return filled;
}

/** Rematch's heal: an item only one vendor carries, never confirmed, no internal code, whose every linked line of that
 *  vendor (by barcode, code or as its new item) reads one same identity today that differs from the item's. */
async function healStaleItems(c: PoolClient, ix: MatchIndex): Promise<{ renamed: number; merged: number }> {
  const rows = (await c.query<{ item_id: string; vendor_id: string; method: string | null; brand: string | null; description: string; size_text: string | null; gender_override: string | null }>(
    `SELECT r.item_id, l.vendor_id, r.match_method AS method, r.brand, r.description, r.size_text, r.gender_override
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
      WHERE l.is_current AND l.voided_at IS NULL AND r.item_id IS NOT NULL
        AND r.item_id NOT IN (SELECT item_id FROM perfume.item_aliases WHERE method = 'confirmed')
        AND r.item_id NOT IN (SELECT id FROM perfume.items WHERE internal_code IS NOT NULL)`)).rows;
  const by = new Map<string, typeof rows>();
  for (const r of rows) { const a = by.get(r.item_id) ?? []; a.push(r); by.set(r.item_id, a); }
  const heals = new Map<string, Identity>();
  for (const [itemId, lines] of by) {
    if (new Set(lines.map((l) => l.vendor_id)).size !== 1) continue;
    if (!lines.every((l) => l.method === "upc" || l.method === "sku" || l.method === "new_item")) continue;
    const cur = ix.items.get(itemId);
    if (!cur) continue;
    const ids = lines.map((l) => identify({ description: l.description, brand: l.brand, size: l.size_text, gender: l.gender_override, brandAliases: ix.brandAliases }));
    const next = planHeal(ix, cur, ids, lines.map((l) => l.description));
    if (next) heals.set(itemId, next);
  }
  const h = await healItems(c, heals);
  return { renamed: h.renamed, merged: h.merged };
}

export async function rematchReview(c: PoolClient, userId: string | null = null) {
  const healed = await healStaleItems(c, await loadIndex(c));
  const ix = await loadIndex(c);
  const rows = await c.query<{ id: string; vendor_id: string; vendor_kind: VendorRow["kind"]; upc: string | null; sku: string | null; brand: string | null; description: string; size_text: string | null; gender_override: string | null }>(
    `SELECT r.id, l.vendor_id, v.kind AS vendor_kind, r.upc, r.sku, r.brand, r.description, r.size_text, r.gender_override
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.match_status <> 'matched' AND l.is_current AND l.voided_at IS NULL`);
  const out = { lines: rows.rows.length, now_matched: 0, review: 0, unmatched: 0, codes_read: 0, items_created: 0 };
  // New products (matching.ts 6c and the import's own new-item rules): created here exactly as an import creates them.
  const newItems: Array<{ tmp: string; brand: string; name: string; size_ml: number | null; conc: string; gender: string; flags: string[]; identity_key: string; loose_key: string; display_name: string }> = [];
  const newCodes: Array<{ tmp: string; vendor_id: string; sku: string | null; upc: string }> = [];
  const recoded: Array<{ id: string; sku: string; brand: string | null; description: string }> = [];
  // One UPDATE per 500 lines, not one per line (measured live 11-14 01:22Z: 3,000+ single-row updates ran 270 s and the
  // request died with a 502). Same values, same rules.
  const upd: Array<{ id: string; item_id: string | null; method: string | null; status: string; suggestions: unknown; identity_key: string; loose_key: string }> = [];
  let n = 0;
  for (const r of rows.rows) {
    // Let the server answer its health checks while a few thousand lines are read.
    if (++n % 100 === 0) await new Promise((res) => setImmediate(res));
    // A PCA PDF line saved before the coded-name reader (#29847) still carries its code inside the name ("COS Completely
    // Bare US I0087568 COMPLETELY CLEAN …"): read it now, so the line links by PCA's own code like the .xls list did
    // (measured 22:40Z: 3,788 PCA lines waiting, every one with its I-code in the name and no SKU).
    const coded = !r.sku && !r.upc ? readCodedName(r.description) : null;
    if (coded) { r.sku = coded.sku; r.brand = r.brand ?? coded.brand; r.description = coded.description; recoded.push({ id: r.id, sku: coded.sku, brand: r.brand, description: coded.description }); }
    const own = r.vendor_kind === "offer" || r.vendor_kind === "inventory";
    const m = matchLine(ix, r.vendor_id, { upc: r.upc, sku: r.sku, description: r.description, brand: r.brand, size_text: r.size_text, gender: r.gender_override ?? coded?.gender ?? null },
      { allowNewItem: r.vendor_kind !== "sell", ownList: own });
    if (m.method === "new_item") {
      const id = m.identity;
      const tmp = `tmp:${newItems.length}`;
      newItems.push({ tmp, brand: id.brand, name: id.nameText, size_ml: id.sizeMl, conc: id.conc, gender: id.gender, flags: id.flags,
        identity_key: id.key, loose_key: looseKey(id), display_name: displayNameOf(id) });
      addItem(ix, { id: tmp, brand: id.brand, name: id.nameText, sizeMl: id.sizeMl, conc: id.conc, gender: id.gender, flags: id.flags,
        identityKey: id.key, looseKey: looseKey(id), displayName: displayNameOf(id) });
      if (m.upc) ix.byUpc.set(m.upc, tmp);
      const sku = (r.sku ?? "").trim() || null;
      if (sku && isProductCode(sku)) ix.vendorSku.set(`${r.vendor_id}|${sku}`, tmp);
      newCodes.push({ tmp, vendor_id: r.vendor_id, sku, upc: m.upc });
      upd.push({ id: r.id, item_id: tmp, method: "new_item", status: "matched", suggestions: [], identity_key: id.key, loose_key: looseKey(id) });
      out.items_created++;
    } else if (m.itemId) {
      upd.push({ id: r.id, item_id: m.itemId, method: m.method, status: "matched", suggestions: [], identity_key: m.identity.key, loose_key: looseKey(m.identity) });
      out.now_matched++;
    } else {
      upd.push({ id: r.id, item_id: null, method: null, status: m.status, suggestions: m.suggestions, identity_key: m.identity.key, loose_key: looseKey(m.identity) });
      if (m.status === "review") out.review++; else out.unmatched++;
    }
  }
  const real = new Map<string, string>();
  for (let i = 0; i < newItems.length; i += 500) {
    const batch = newItems.slice(i, i + 500);
    const ins = await c.query<{ id: string; identity_key: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, flags, identity_key, loose_key, display_name, created_by)
       SELECT x.brand, x.name, x.size_ml, x.conc, x.gender, x.flags, x.identity_key, x.loose_key, x.display_name, $2
         FROM jsonb_to_recordset($1::jsonb) AS x(brand text, name text, size_ml numeric, conc text, gender text, flags text[], identity_key text, loose_key text, display_name text)
       RETURNING id, identity_key`,
      [JSON.stringify(batch), userId]);
    const byKey = new Map(ins.rows.map((x) => [x.identity_key, x.id]));
    for (const it of batch) {
      const id = byKey.get(it.identity_key);
      if (!id) throw new Error(`item_insert_lost: ${it.identity_key}`);
      real.set(it.tmp, id);
    }
  }
  const resolve = (v: string | null) => (v && v.startsWith("tmp:") ? real.get(v) ?? null : v);
  for (const u of upd) u.item_id = resolve(u.item_id);
  for (const k of newCodes) {
    const item = resolve(k.tmp);
    if (k.upc && upcCheckDigitOk(k.upc)) await c.query(
      `INSERT INTO perfume.item_upcs (upc, item_id) SELECT $1, $2 WHERE ${SQL_UPC_NOT_REMOVED("$1::text")} ON CONFLICT (upc) DO NOTHING`, [k.upc, item]);
    if (k.sku && isProductCode(k.sku)) await c.query(
      `INSERT INTO perfume.item_aliases (item_id, vendor_id, sku, method) VALUES ($1, $2, $3, 'import')
       ON CONFLICT (vendor_id, sku) WHERE sku IS NOT NULL DO UPDATE SET item_id = EXCLUDED.item_id WHERE perfume.item_aliases.method = 'import'`,
      [item, k.vendor_id, k.sku]);
  }
  for (let i = 0; i < upd.length; i += 500) {
    await c.query(
      `UPDATE perfume.price_list_rows r
          SET item_id = CASE WHEN x.status = 'matched' THEN x.item_id ELSE r.item_id END,
              match_method = CASE WHEN x.status = 'matched' THEN x.method ELSE r.match_method END,
              match_status = x.status, suggestions = x.suggestions, identity_key = x.identity_key, loose_key = x.loose_key
         FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, item_id uuid, method text, status text, suggestions jsonb, identity_key text, loose_key text)
        WHERE r.id = x.id`, [JSON.stringify(upd.slice(i, i + 500))]);
  }
  // The code read from the name is saved on the line (the same SKU / brand / name a fresh import now writes).
  for (let i = 0; i < recoded.length; i += 500) {
    await c.query(
      `UPDATE perfume.price_list_rows r SET sku = x.sku, brand = x.brand, description = x.description
         FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, sku text, brand text, description text) WHERE r.id = x.id`,
      [JSON.stringify(recoded.slice(i, i + 500))]);
  }
  out.codes_read = recoded.length;
  // Links made by barcode BEFORE the kind rule (2026-11-14): a line that says REFILL / TESTER / SET / MINI … sitting
  // on an item of another kind goes back to Review for the owner. Owner-confirmed links are never touched.
  const linked = await c.query<{ id: string; brand: string | null; description: string; size_text: string | null; gender_override: string | null; flags: string[] }>(
    `SELECT r.id, r.brand, r.description, r.size_text, r.gender_override, i.flags
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.items i ON i.id = r.item_id
      WHERE r.match_status = 'matched' AND r.match_method = 'upc' AND l.is_current AND l.voided_at IS NULL`);
  let kindClash = 0;
  let k = 0;
  for (const r of linked.rows) {
    if (++k % 200 === 0) await new Promise((res) => setImmediate(res));
    const id = identify({ description: r.description, brand: r.brand, size: r.size_text, gender: r.gender_override, brandAliases: ix.brandAliases });
    // Only a tester or a refill on a bottle's barcode is another product (owner 2026-11-26 15:56 CT: same UPC = same item).
    if (distinctProductOf(id.flags) === distinctProductOf(r.flags)) continue;
    await c.query(`UPDATE perfume.price_list_rows SET item_id = NULL, match_method = NULL, match_status = 'review', suggestions = $2::jsonb WHERE id = $1`,
      [r.id, JSON.stringify(suggest(ix, id))]);
    kindClash++;
  }
  const split = await relinkSplitItems(c, ix);
  // Learn from the final links (after the kind and split passes), so a link those passes undid is never remembered.
  const learned = await rememberVendorLinks(c);
  return { ...out, items_renamed: healed.renamed, items_merged: healed.merged, kind_clash_to_review: kindClash, ...split,
    learned_upcs: learned.upcs, learned_codes: learned.codes, learned_words: learned.words };
}

/**
 * Owner 2026-11-14 18:50 CT: "almost all my items should be linked to items from pca, mtz and those companies as well …
 * keep the mapping engine correct so every time i upload a new list it matches and assigns correctly". Measured 18:52:
 * 163 of the 463 items on his offer list had no supplier line — his list's brand codes (CALVI, NAUTI, LACOS, JEAN …)
 * and brand words left in the name ("CK DEFY", "JPG DIVINE") had made a second item for the same bottle.
 *
 * Every line the engine linked (never one the owner confirmed) whose item no OTHER vendor carries is read again with
 * today's brand rules. When that reading is exactly an item another vendor carries — same identity key: brand, name,
 * size, type, gender, kind — the line moves to it, its barcodes follow, and the emptied item is merged into it.
 */
/**
 * L.88 (Lead 12-10): a split line moves only to the SAME product. Measured on the 12:30 UTC Rematch: this pass merged
 * MICHAEL MALUL GINGER MIST 100 ml TESTER into the regular bottle and VICTORIA'S SECRET COCONUT MILK ROSE BODY LOTION TESTER
 * into the regular lotion, because the line's tester mark came from the list's section header and only the KIND (set / mini
 * / body) was compared. Now the item the line sits on and the target must be the same distinct product (tester / refill,
 * UNBOXED = tester, owner M5) and must not differ in a known type or gender (M4).
 */
export function splitMoveAllowed(cur: IndexItem | undefined, target: IndexItem, line: Identity): boolean {
  if (!cur) return false;
  if (distinctProductOf(cur.flags) !== distinctProductOf(target.flags)) return false;
  if (distinctProductOf(line.flags) !== distinctProductOf(target.flags)) return false;
  if (cur.conc && target.conc && cur.conc !== target.conc) return false;
  if (cur.gender && target.gender && cur.gender !== target.gender) return false;
  return true;
}

export async function relinkSplitItems(c: PoolClient, ix: MatchIndex): Promise<{ split_lines_relinked: number; split_items_merged: number }> {
  const rows = (await c.query<{ id: string; item_id: string; vendor_id: string; brand: string | null; description: string; size_text: string | null; gender_override: string | null }>(
    `WITH cur AS (
       SELECT r.id, r.item_id, l.vendor_id, r.brand, r.description, r.size_text, r.gender_override, r.match_method
         FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
        WHERE l.is_current AND l.voided_at IS NULL AND r.item_id IS NOT NULL AND r.match_status = 'matched')
     SELECT a.id, a.item_id, a.vendor_id, a.brand, a.description, a.size_text, a.gender_override FROM cur a
      WHERE coalesce(a.match_method, '') <> 'confirmed'
        AND NOT EXISTS (SELECT 1 FROM cur b WHERE b.item_id = a.item_id AND b.vendor_id <> a.vendor_id)`)).rows;
  const carriedBy = new Map<string, Set<string>>();
  for (const r of (await c.query<{ item_id: string; vendor_id: string }>(
    `SELECT DISTINCT r.item_id, l.vendor_id FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
      WHERE l.is_current AND l.voided_at IS NULL AND r.item_id IS NOT NULL`)).rows) {
    const s = carriedBy.get(r.item_id) ?? new Set<string>(); s.add(r.vendor_id); carriedBy.set(r.item_id, s);
  }
  let relinked = 0;
  const emptied = new Map<string, string>();
  const moved = new Map<string, string[]>();
  for (const r of rows) {
    const id = identify({ description: r.description, brand: r.brand, size: r.size_text, gender: r.gender_override, brandAliases: ix.brandAliases });
    if (!id.brand || !id.nameWords.length) continue;
    const ck = compactKey(id.key);
    const cc = ck ? ix.byCompact.get(ck) ?? [] : [];
    const target = ix.byKey.get(id.key) ?? (cc.length === 1 ? cc[0] : undefined);
    if (!target || target === r.item_id) continue;
    const others = carriedBy.get(target);
    if (!others || ![...others].some((v) => v !== r.vendor_id)) continue;
    const t = ix.items.get(target);
    if (!t || productKind(t.flags) !== productKind(id.flags)) continue;
    if (!splitMoveAllowed(ix.items.get(r.item_id), t, id)) continue;
    await c.query(`UPDATE perfume.price_list_rows SET item_id = $2, match_method = 'key', identity_key = $3, loose_key = $4 WHERE id = $1`,
      [r.id, target, id.key, looseKey(id)]);
    relinked++;
    emptied.set(r.item_id, target);
    moved.set(r.item_id, [...(moved.get(r.item_id) ?? []), r.id]);
  }
  let merged = 0;
  for (const [from, to] of emptied) {
    const left = (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM perfume.price_list_rows WHERE item_id = $1`, [from])).rows[0]!.n;
    if (left > 0) continue;
    await recordEngineMerge(c, from, to, "rematch_split", moved.get(from) ?? []);
    await mergeItemInto(c, from, to);
    merged++;
  }
  if (relinked) invalidateGridCache();
  return { split_lines_relinked: relinked, split_items_merged: merged };
}

/** gender (M / W): the line being linked is that gender — the other gender's bottles are never offered (owner
 *  2026-11-14 17:22: Light Blue Men linked by accident to Light Blue Women). Unisex / unstated items stay. */
export async function searchItems(c: PoolClient, q: string, limit = 25, gender: "M" | "W" | null = null) {
  const s = q.trim();
  if (!s) return [];
  // Every word must appear somewhere in the item's name, in any order (owner 2026-11-12: "when searching for an
  // item it is not working" — "armani code" did not find "GIORGIO ARMANI · ARMANI CODE · …"). A digits-only
  // word also matches a UPC; the internal code still matches exactly.
  const words = s.toUpperCase().replace(/[^A-Z0-9.&' ]+/g, " ").split(/\s+/).filter(Boolean).slice(0, 8);
  return (await c.query(
    `SELECT i.id, i.display_name, i.internal_code, NULLIF(i.gender, '') AS gender, (SELECT array_agg(u.upc) FROM perfume.item_upcs u WHERE u.item_id = i.id) AS upcs
       FROM perfume.items i
      WHERE i.merged_into_id IS NULL
        AND ($4::text IS NULL OR COALESCE(NULLIF(i.gender, ''), 'U') IN ('U', $4))
        AND (i.internal_code = $1
             OR EXISTS (SELECT 1 FROM perfume.item_upcs u WHERE u.item_id = i.id AND u.upc = ltrim(regexp_replace($1,'\\D','','g'),'0'))
             OR (cardinality($2::text[]) > 0 AND NOT EXISTS (SELECT 1 FROM unnest($2::text[]) w WHERE upper(i.display_name) NOT LIKE '%' || w || '%')))
      ORDER BY similarity(i.display_name, $1) DESC LIMIT $3`, [s, words, limit, gender])).rows;
}

/** Competitor lines (every current competitor list — kind "sell") for the List-analysis match box: every word must be in the line,
 *  in any order; a number also matches its UPC or code. Linked lines are returned too, with what they are linked to,
 *  so a wrong link can be seen and corrected (owner 2026-11-14: "the box to search, suggestions … the correct matching engine"). */
export async function searchCompetitorLines(c: PoolClient, q: string, limit = 25, gender: "M" | "W" | null = null) {
  const s = q.trim();
  if (!s) return [];
  const words = s.toUpperCase().replace(/[^A-Z0-9.&' ]+/g, " ").split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return [];
  const found = (await c.query<{ row_id: string; description: string; vendor: string; price_cents: number | null; linked_to: string | null; brand: string | null; size_text: string | null; gender_override: string | null }>(
    `SELECT r.id AS row_id, r.description, r.brand, r.size_text, r.gender_override, v.name AS vendor, r.price_cents::int AS price_cents, i.display_name AS linked_to
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
       LEFT JOIN perfume.items i ON i.id = r.item_id
      WHERE 'wholesale' = ANY(v.roles) AND l.is_current AND l.voided_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM unnest($1::text[]) w
                         WHERE upper(r.description || ' ' || coalesce(r.upc, '') || ' ' || coalesce(r.sku, '')) NOT LIKE '%' || w || '%')
      ORDER BY similarity(r.description, $2) DESC, r.description LIMIT $3`, [words, s, gender ? limit * 3 : limit])).rows;
  // My item is that gender: a line that says the other gender is never offered; each line carries the gender it says.
  return found.map(({ brand, size_text, gender_override, ...r }) => ({ ...r, gender: lineGender(r.description, identify({ description: r.description, brand, size: size_text, gender: gender_override }).gender) || null }))
    .filter((r) => !gender || !r.gender || r.gender === "U" || r.gender === gender).slice(0, limit);
}

export async function setInternalCode(c: PoolClient, itemId: string, code: string | null) {
  await c.query(`UPDATE perfume.items SET internal_code = NULLIF(btrim($2), ''), updated_at = now() WHERE id = $1`, [itemId, code]);
}

/* ---------------- the grid ---------------- */

export type ColKind = "text" | "money" | "pct" | "int";
export type GridCol = { key: string; label: string; group: string; kind: ColKind;
  /** The date of the vendor's list in use, shown on a line under the vendor's name (owner 2026-11-26 15:38 CT). */
  sub?: string };
export type GridView = "buy" | "trade" | "wholesale" | "comp" | "analysis" | "all";
export type GridRow = Record<string, string | number | null>;

/** The margin the owner types on the grid; when none is typed, the first saved wholesale target. */
export function targetPctOf(rules: DeskRules, typed: number | null | undefined): number {
  const t = typed ?? rules.wholesale_targets_pct[0] ?? 12;
  return Math.min(95, Math.max(0, t));
}

/** The % the owner believes his vendors earn; typed on the Trading tab, else the saved rule. */
export function earnPctOf(rules: DeskRules, typed: number | null | undefined): number {
  const t = typed ?? rules.vendor_earn_pct;
  return Math.min(95, Math.max(0, t));
}

/* ROUND 8.32 — CC-2 11-14: in-process caches; Level-1 per (data version, target, earn); Level-2 per (data version, view, mine, sort, dir). */
type GridPayload = { cols: GridCol[]; rows: GridRow[]; rules: DeskRules; vendors: VendorRow[]; target_pct: number; earn_pct: number; _vk: string;
  /** List analysis' min margin (the My margin % box, 15 when empty) — the competitor picker recomputes with it. */
  minMargin?: number;
  /** List analysis, one row per LINE: my offer list (every line) and the competitors' full lists. */
  myLines?: GridRow[]; theirLines?: GridRow[] };
/** Shared collator — avoids creating a new Intl.Collator on every localeCompare call (O(comparisons) → O(1) construction). */
const _col = new Intl.Collator("en", { numeric: true });
const _gridCache = new Map<string, GridPayload>();
/** Level-2 cache: pre-sorted filtered rows + zero-picks facets, one build per (data, view, mine, sort, dir). */
export type ViewPayload = { sorted: GridRow[]; facets0: Record<string, GridFacet[]> };
const _viewCache = new Map<string, ViewPayload>();
/** In-process version counter. Incremented on every write so cache hits skip the DB entirely.
 * On cold start or after invalidation the cache is empty anyway, so no seq scan is needed. */
let _gridVer = 0;
/** Clears both caches and bumps the version counter — write paths call this, so a warm HIT
 * never needs to query max(updated_at) from DB. */
export function invalidateGridCache(opts: { itemsUnchanged?: boolean } = {}): void {
  _gridCache.clear(); _viewCache.clear(); _gridVer++;
  // The brand index reads only perfume.items and perfume.brand_aliases. A confirm that links a line to an EXISTING item
  // writes neither, so the index stays (measured live 11-16: every Review read after a confirm rebuilt it, 2.2–7.1 s).
  if (!opts.itemsUnchanged) nameBrandsSig = null;
}
/** Lets the server answer other requests (health checks, the owner's other tabs) while a grid builds: measured live
 *  11-16 19:59Z, a 103 s build blocked the process, its health check failed and the instance was restarted (502s). */
const yieldToLoop = () => new Promise<void>((r) => setImmediate(r));

/** The competitor line a row is measured against: its list price, cushion, SALES price (list − cushion), wording. */
export type CompBest = { list: number; cushion: number; real: number; desc: string | null; vendor: string };
type AnalysisIn = {
  upc: string | null; sku: string | null; brand: string | null; name: string | null; size: number | null; type: string | null; gender: string | null;
  purchDate: string | null; qtyPurch: number | null; cost: number | null; sold: number | null; invQty: number | null; offer: number | null;
  /** My average cost (owner 2026-11-20 21:45 CT: "in list analysis in sales I am missing my avg cost"). */
  avgCost?: number | null;
  comp: CompBest | null; lowVendor: string | null; lowPrice: number | null; minMargin: number; myDesc: string | null;
  /** The competitor's price less this = my match price (rule match_under_cents, default $0.25). */
  matchUnder?: number;
  /** The brand the engine read on the competitor's line (owner 17:34: "add a brand column so I can confirm the brands"). */
  cBrand?: string | null;
};
/** LIST ANALYSIS — the owner's own format (11-14-2026 PERFUME_ENGINE_FORMATS.xlsx), his formulas cell for cell:
 *  Margin = (offer − last cost) ÷ offer · Markup = (offer − last cost) ÷ last cost · Esperanza price = their SALES
 *  price (list − cushion) · Lowest sales price = min(offer, Esperanza) · Min purchase price = Esperanza × (1 − min
 *  margin) · Under by = Esperanza − offer when I am under · Under % = under ÷ Esperanza · Can increase % = under ÷ offer ·
 *  New margin = (Esperanza − last cost) ÷ Esperanza · Over by = offer − Esperanza · Lower % = over ÷ offer.
 *  Blank stays blank — never a guessed cost, date or price. Money in cents, percentages in %. */
export function matchFields(offer: number | null, esp: number | null, last: number | null, avg: number | null, under: number): Record<string, number | null> {
  const p1 = (x: number) => Math.round(x * 1000) / 10;
  const match = esp == null ? null : esp - under;
  const marg = (c: number | null) => (match == null || match <= 0 || c == null ? null : p1((match - c) / match));
  return {
    "a:match_price": match,
    "a:match_change": match != null && offer != null ? match - offer : null,
    "a:match_margin": marg(last), "a:match_profit": match != null && last != null ? match - last : null,
    "a:match_margin_avg": marg(avg), "a:match_profit_avg": match != null && avg != null ? match - avg : null,
  };
}

export function analysisFields(a: AnalysisIn): Record<string, string | number | null> {
  const p1 = (x: number) => Math.round(x * 1000) / 10;
  const esp = a.comp?.real ?? null;
  const offer = a.offer;
  const both = offer != null && esp != null;
  const under = both ? (offer! < esp! ? esp! - offer! : 0) : null;
  const over = both ? (offer! > esp! ? offer! - esp! : 0) : null;
  const minBuy = both && esp! < offer! ? Math.round(esp! * (1 - a.minMargin / 100)) : null;
  const money = (c: number) => `$${(c / 100).toFixed(2)}`;
  // The recommendation, from the same numbers (owner 19:03 CT: "check the logic, if i am purchasing cheaper and selling
  // cheaper. then the recommendations"): Esperanza cheaper → lower to their price only if I can buy at or under the
  // min purchase price; I am cheaper → room to raise to their price; a supplier under my last cost → buy there.
  const advice = (() => {
    if (offer == null) return esp == null ? null : "Not on my list";
    if (esp == null) return "Not on the competitor's list";
    const cheaperBuy = a.lowPrice != null && a.cost != null && a.lowPrice < a.cost ? ` · buy from ${a.lowVendor ?? "supplier"} at ${money(a.lowPrice)} (your last cost ${money(a.cost)})` : "";
    if (offer > esp) {
      if (a.lowPrice != null && minBuy != null && a.lowPrice <= minBuy) return `LOWER to ${money(esp)} — buy from ${a.lowVendor ?? "supplier"} at ${money(a.lowPrice)} keeps ${a.minMargin}%+`;
      if (a.cost != null && minBuy != null && a.cost <= minBuy) return `LOWER to ${money(esp)} — your last cost ${money(a.cost)} keeps ${a.minMargin}%+`;
      return `CAN'T MATCH at ${a.minMargin}% — need cost ≤ ${money(minBuy ?? 0)}${a.lowPrice != null ? `, lowest supplier ${money(a.lowPrice)}` : ""}`;
    }
    if (offer < esp) return `RAISE up to ${money(esp)} (+${money(esp - offer)})${cheaperBuy}`;
    return `SAME as ${a.comp?.vendor || "the competitor"}${cheaperBuy}`;
  })();
  return {
    "a:upc": a.upc, "a:sku": a.sku, "a:brand": a.brand, "a:name": a.name, "a:size": a.size, "a:type": a.type,
    "a:kind": ({ M: "Men", W: "Women", U: "Unisex" } as Record<string, string>)[a.gender ?? ""] ?? null,
    "a:purch_date": a.purchDate, "a:qty": a.qtyPurch, "a:last_cost": a.cost, "a:avg_cost": a.avgCost ?? null, "a:sold": a.sold, "a:inv_qty": a.invQty,
    "a:margin_avg": offer != null && offer > 0 ? (a.avgCost != null ? p1((offer - a.avgCost) / offer) : 0) : null,
    "a:markup_avg": offer != null ? (a.avgCost ? p1((offer - a.avgCost) / a.avgCost) : 0) : null,
    // Owner 2026-11-15 13:27 CT: "its ok for it to show 0 since we do not have the last cost, but the engines must be
    // fully built" — Margin / Markup / New Margin read 0 until a LAST COST exists, never blank.
    "a:margin": offer != null && offer > 0 ? (a.cost != null ? p1((offer - a.cost) / offer) : 0) : null,
    "a:markup": offer != null ? (a.cost ? p1((offer - a.cost) / a.cost) : 0) : null,
    "a:offer": offer, "a:esp": esp,
    // Owner 2026-11-20 21:47 CT: "a column next to Esperanza's price … I will need to match those prices, either increase
    // or reduce … based on my current cost what the new margin would be if we match their price — the .25 difference".
    // Match price = competitor price − $0.25 (rule); change = match − my price (+ raise / − lower); margin and profit at
    // the match price on my last cost and on my average cost. Exact cents, never rounded.
    ...matchFields(offer, esp, a.cost, a.avgCost ?? null, a.matchUnder ?? 25),
    "a:low_sales": offer == null && esp == null ? null : Math.min(...[offer, esp].filter((x): x is number => x != null)),
    // Owner 2026-11-14 19:03 CT: "the min purchase price to match esperanza should only have items that esperanza is
    // cheaper". Only where Esperanza sells for less than my offer is there a price to match.
    "a:min_buy": minBuy, "a:min_margin": a.minMargin,
    "a:low_vendor": a.lowVendor, "a:low_price": a.lowPrice,
    // Can I buy it cheap enough to match? The lowest supplier price against the most I can pay.
    "a:buy_check": minBuy == null ? null : a.lowPrice == null ? "No supplier price"
      : a.lowPrice <= minBuy ? `YES — ${a.lowVendor ?? "supplier"} ${money(a.lowPrice)} ≤ ${money(minBuy)}` : `NO — lowest ${money(a.lowPrice)} is ${money(a.lowPrice - minBuy)} over`,
    "a:offer2": offer, "a:esp2": esp,
    "a:under_by": under, "a:under_pct": under != null && esp! > 0 ? p1(under / esp!) : null,
    "a:can_inc": under != null && offer! > 0 ? p1(under / offer!) : null,
    "a:new_margin": esp != null && esp > 0 ? (a.cost != null ? p1((esp - a.cost) / esp) : 0) : null,
    // Over by is NEGATIVE (owner 2026-11-14: "the over by should be negatives so we can really see we are selling more
    // expensive"); the % to lower stays positive — how much to take off my price.
    "a:over_by": over == null ? null : over === 0 ? 0 : -over, "a:lower_pct": over != null && offer! > 0 ? p1(over / offer!) : null,
    "a:advice": advice,
    "a:c_list": a.comp?.list ?? null, "a:c_cushion": a.comp?.cushion ?? null, "a:c_sales": esp,
    "a:my_desc": a.myDesc, "a:c_desc": a.comp?.desc ?? null, "a:c_brand": a.comp ? (a.cBrand ?? null) : null, "a:c_vendor": a.comp?.vendor ?? null,
  };
}
/** A one-click link for a row that is not matched yet: link competitor/my line `row_id` to item `item_id`. */
export type MatchCandidate = { row_id: string; item_id: string; label: string; price_cents: number | null; why: string };

/** Builds in flight, per cache key (owner 2026-11-15 20:15 CT "i need speed"): measured 02:15Z, four requests that
 *  arrived while the grid was cold each built it again in parallel (41 s each). Now they wait on the ONE build. */
const _gridBuilding = new Map<string, Promise<GridPayload>>();

/** ROUND 12 — the write counters of every perfume table. The backend runs 4+ servers, each with its own cache;
 *  _gridVer only moves on the server that took the write, so the others kept serving the grid from before a Review
 *  confirm. One catalog read (milliseconds); any write on any server moves it. */
async function perfumeDataSig(c: PoolClient): Promise<string | null> {
  try {
    return (await c.query<{ s: string }>(
      `SELECT string_agg(relname || ':' || n_tup_ins || ':' || n_tup_upd || ':' || n_tup_del, '|' ORDER BY relname) AS s
         FROM pg_stat_user_tables WHERE schemaname = 'perfume'`)).rows[0]?.s ?? null;
  } catch {
    return null;
  }
}

/** My list price against my costs (owner 2026-11-17 14:04 CT: "all price boxes editable … engine automatically
 *  calculates for that item the margin etc."). One function, used by the grid build; the desk's frontend repeats it
 *  (perfumePriceMath.ts, same fixtures in both tests) so a typed price recomputes the row at once, then the server's
 *  rebuild replaces it. Margin = (price − cost) ÷ price · Markup = (price − cost) ÷ cost. Owner 2026-11-15 13:27 CT:
 *  margin and markup read 0 until a cost exists (never blank) when there is a price; blank with no price. */
export function myPriceMath(offer: number | null, last: number | null, avg: number | null, lowBuy: number | null): Record<string, number | null> {
  const p1 = (x: number) => Math.round(x * 1000) / 10;
  const margin = (cost: number | null) => (offer == null || offer <= 0 ? null : cost == null ? 0 : p1((offer - cost) / offer));
  const markup = (cost: number | null) => (offer == null ? null : cost == null || cost <= 0 ? 0 : p1((offer - cost) / cost));
  return {
    offer_profit: offer != null && last != null ? offer - last : null,
    offer_margin_pct: margin(last), offer_markup_pct: markup(last),
    offer_margin_avg_pct: margin(avg), offer_markup_avg_pct: markup(avg),
    buy_margin_pct: offer != null && offer > 0 && lowBuy != null ? p1((offer - lowBuy) / offer) : null,
    buy_markup_pct: offer != null && lowBuy != null && lowBuy > 0 ? p1((offer - lowBuy) / lowBuy) : null,
  };
}

/** Owner 2026-11-17: type my list price or my cost right on the desk. My list price writes the line(s) of my CURRENT
 *  offer list (one line by line_id, or every line of the item); the old price is kept on the line (raw.price_edits).
 *  My last / avg cost write perfume.item_costs (the old value kept in edits). Nothing outside my own lists is written. */
export async function setMyPrice(c: PoolClient, uid: string, b: { item_id?: string | null; line_id?: string | null; field: "offer" | "last_cost" | "avg_cost"; cents: number | null }):
  Promise<{ updated: number }> {
  if (b.field === "offer") {
    if (b.cents == null) throw new MyPriceError("price_required");
    if (!b.line_id && !b.item_id) throw new MyPriceError("item_or_line_required");
    const r = await c.query(
      `UPDATE perfume.price_list_rows r
          SET price_cents = $3,
              raw = coalesce(r.raw, '{}'::jsonb) || jsonb_build_object('price_edits', coalesce(r.raw->'price_edits', '[]'::jsonb)
                    || jsonb_build_array(jsonb_build_object('from', r.price_cents, 'to', $3::int, 'at', now(), 'by', $4::text)))
         FROM perfume.price_lists l JOIN perfume.vendors v ON v.id = l.vendor_id
        WHERE l.id = r.list_id AND v.kind = 'offer' AND l.is_current AND l.voided_at IS NULL
          AND (($1::uuid IS NOT NULL AND r.id = $1::uuid) OR ($1::uuid IS NULL AND r.item_id = $2::uuid))`,
      [b.line_id ?? null, b.item_id ?? null, b.cents, uid]);
    if (!r.rowCount) throw new MyPriceError("not_on_my_list");
    return { updated: r.rowCount };
  }
  if (!b.item_id) throw new MyPriceError("item_required");
  const col = b.field === "last_cost" ? "last_cost_cents" : "avg_cost_cents";
  const r = await c.query(
    `INSERT INTO perfume.item_costs AS t (item_id, ${col}, edits, updated_by, updated_at)
     VALUES ($1, $2, jsonb_build_array(jsonb_build_object('field', $3::text, 'from', NULL, 'to', $2::int, 'at', now(), 'by', $5::text)), $4::uuid, now())
     ON CONFLICT (item_id) DO UPDATE SET ${col} = $2,
       edits = t.edits || jsonb_build_array(jsonb_build_object('field', $3::text, 'from', t.${col}, 'to', $2::int, 'at', now(), 'by', $5::text)),
       updated_by = $4::uuid, updated_at = now()`,
    [b.item_id, b.cents, b.field, uid, uid]);
  return { updated: r.rowCount ?? 0 };
}
export class MyPriceError extends Error {}

/**
 * L.30 item 11 (owner 2026-11-27 15:42 CT "Later: confirm new prices into lists"): the ticked items' calculated price
 * ("My price @ my margin", already rounded up to the next $0.25) becomes my list price on my current offer list — the
 * same write as typing it in the box (setMyPrice keeps from/to/at/by in price_edits). One transaction: all or nothing.
 * An item not on my list or without a calculated price is reported, never guessed.
 */
export async function confirmPricesIntoList(c: PoolClient, uid: string, b: { item_ids: string[]; target_pct?: number | null; earn_pct?: number | null }):
  Promise<{ updated: number; unchanged: number; not_on_my_list: string[]; no_price: string[]; changes: Array<{ item_id: string; from: number | null; to: number }> }> {
  const g = await buildGrid(c, { targetPct: b.target_pct ?? null, earnPct: b.earn_pct ?? null });
  const byId = new Map(g.rows.map((r) => [String(r.id), r]));
  const out = { updated: 0, unchanged: 0, not_on_my_list: [] as string[], no_price: [] as string[], changes: [] as Array<{ item_id: string; from: number | null; to: number }> };
  for (const id of [...new Set(b.item_ids)]) {
    const row = byId.get(id);
    const to = row?.target_price_margin as number | null | undefined;
    if (to == null) { out.no_price.push(id); continue; }
    const from = (row?.my_offer_price as number | null | undefined) ?? null;
    if (from == null) { out.not_on_my_list.push(id); continue; }
    if (from === to) { out.unchanged++; continue; }
    await setMyPrice(c, uid, { item_id: id, field: "offer", cents: to });
    out.updated++;
    out.changes.push({ item_id: id, from, to });
  }
  return out;
}

export async function buildGrid(c: PoolClient, opts: { targetPct?: number | null; earnPct?: number | null } = {}): Promise<GridPayload> {
  // No fingerprint read → a key no earlier build carries (a remembered grid is never trusted without one).
  const sig = (await perfumeDataSig(c)) ?? "nosig";
  const _cacheKey = `v${_gridVer}|${sig}|${opts.targetPct ?? "null"}|${opts.earnPct ?? "null"}`;
  // A new fingerprint makes every remembered grid and view stale: drop them (bounded memory, never a stale read).
  for (const k of _gridCache.keys()) if (!k.includes(`|${sig}|`)) { _gridCache.clear(); _viewCache.clear(); break; }
  const _cached = _gridCache.get(_cacheKey);
  if (_cached) return _cached;
  const building = _gridBuilding.get(_cacheKey);
  if (building) return building;
  const p = buildGridUncached(c, opts, _cacheKey).finally(() => _gridBuilding.delete(_cacheKey));
  _gridBuilding.set(_cacheKey, p);
  return p;
}

async function buildGridUncached(c: PoolClient, opts: { targetPct?: number | null; earnPct?: number | null }, _cacheKey: string): Promise<GridPayload> {
  await loadNameBrands(c);
  const rules = await getRules(c);
  const target = targetPctOf(rules, opts.targetPct);
  // Typed on the Trading tab: one % for every vendor. Not typed: each vendor's own saved %, else the rule.
  const earnTyped = opts.earnPct == null ? null : earnPctOf(rules, opts.earnPct);
  // L.166b (measured 12-17-2026 16:20 CT): every purchase/trading vendor drew its columns even with no list in use — the 18 suppliers
  // found in the 20-year Hotmail scan and the QFG PACKAGES column would print as empty columns in the grid and every report.
  // A vendor shows columns only while it has a list in use; the vendor itself stays, and its column appears with its first list.
  const withList = new Set((await c.query<{ vendor_id: string }>(
    `SELECT DISTINCT vendor_id::text FROM perfume.price_lists WHERE voided_at IS NULL AND is_current`)).rows.map((r) => r.vendor_id));
  const vendors = vendorsWithLists(await listVendors(c), withList);
  // Owner 2026-11-23 12:32 CT: each tab reads only the vendors switched on for it — suppliers (PCA, MTZ …) for Purchase
  // and Trading, wholesalers (Esperanza, Broadway, Omni) for Wholesale, Competition and List analysis.
  const buyV = vendors.filter((v) => hasRole(v, "purchase"));
  const tradeV = vendors.filter((v) => hasRole(v, "trading"));
  const sellV = vendors.filter((v) => hasRole(v, "wholesale"));
  // List analysis compares my list with the LAREDO competitor's list (owner 2026-11-17 14:04 CT: "analysis, it is supposed
  // to be with la esperanza … verify it is the correct list"). Measured that hour: 27 supplier lists had been saved as
  // "both", so "Esperanza Price" was the cheapest of 28 lists. The analysis reads only competitor lists (kind "sell"),
  // never a supplier's, whatever a supplier is marked.
  const compV = sellV;
  const compIds = new Set(compV.map((v) => v.id));
  // My own lists (owner 2026-11-12): my offer list to clients and my inventory (stock, quantities, last cost).
  // Never a supplier and never a competitor; each new upload replaces the last.
  const offerV = vendors.filter((v) => v.kind === "offer");
  const invV = vendors.filter((v) => v.kind === "inventory");
  const prices = await c.query<{ item_id: string; vendor_id: string; price_cents: number; qty: number | null; case_pack: number | null; sku: string | null; description: string;
    purchase_date: string | null; qty_purchased: number | null; qty_sold: number | null; qty_by_location: Record<string, number> | null }>(
    // A vendor can have several current lists (full list + new arrivals). For each item the vendor's NEWEST
    // current list that carries it sets the price (list date, then import time); within that list, the lowest line.
    `SELECT DISTINCT ON (r.item_id, l.vendor_id) r.item_id, l.vendor_id, r.price_cents::int AS price_cents, r.qty, r.case_pack, r.sku, r.description,
            r.purchase_date::text AS purchase_date, r.qty_purchased, r.qty_sold, r.qty_by_location
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
      WHERE r.item_id IS NOT NULL AND l.is_current AND l.voided_at IS NULL
      ORDER BY r.item_id, l.vendor_id, l.list_date DESC, l.imported_at DESC, r.price_cents ASC`);
  const items = await c.query<{ id: string; internal_code: string | null; brand: string; name: string; size_ml: string | null; conc: string; gender: string; flags: string[]; display_name: string; upcs: string[] | null;
    is_exclusive: boolean; is_new_launch: boolean; is_active: boolean; is_stock_item: boolean }>(
    `SELECT i.id, i.internal_code, i.brand, i.name, i.size_ml::text, i.conc, i.gender, i.flags, i.display_name, i.is_exclusive, i.is_new_launch, i.is_active, i.is_stock_item,
            (SELECT array_agg(u.upc ORDER BY u.created_at) FROM perfume.item_upcs u WHERE u.item_id = i.id) AS upcs
       FROM perfume.items i WHERE i.merged_into_id IS NULL`);
  // Every LINE of my offer list (owner 2026-11-14: "my lists there are 583 rows - 1 header, so 582 items … why does the
  // list in list analysis only have 463"): lines, not items — the same bottle can sit on several lines (stock lots).
  const myLineQ = await c.query<{ id: string; item_id: string | null; description: string; upc: string | null; sku: string | null; brand: string | null; size_text: string | null;
    price_cents: number | null; qty: number | null; match_status: string; suggestions: Array<{ item_id: string; display_name: string; score: number; why?: string }> | null }>(
    `SELECT r.id, r.item_id, r.description, r.upc, r.sku, r.brand, r.size_text, r.price_cents::int AS price_cents, r.qty, r.match_status, r.suggestions
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE v.kind = 'offer' AND l.is_current AND l.voided_at IS NULL ORDER BY l.list_date DESC, r.row_no`);
  // Every LINE of every competitor's current list ("if i select their list then it will be showing all esperanzas or
  // any other competitors full list").
  const theirLineQ = await c.query<{ id: string; vendor_id: string; item_id: string | null; description: string; brand: string | null; size_text: string | null;
    gender_override: string | null; price_cents: number | null; match_status: string }>(
    `SELECT r.id, l.vendor_id, r.item_id, r.description, r.brand, r.size_text, r.gender_override, r.price_cents::int AS price_cents, r.match_status
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE 'wholesale' = ANY(v.roles) AND l.is_current AND l.voided_at IS NULL ORDER BY v.name, r.row_no`);
  // My own costs typed on the desk (owner 2026-11-17: last cost and average cost per item, every tab).
  const myCostQ = await c.query<{ item_id: string; last_cost_cents: number | null; avg_cost_cents: number | null }>(
    `SELECT item_id, last_cost_cents, avg_cost_cents FROM perfume.item_costs`);
  const typedCost = new Map(myCostQ.rows.map((r) => [r.item_id, r]));
  // L.156: a cost of 0 on my inventory list is HK's BLANK cost (the import wrote 0) — shown blank, never $0 with a 100% margin.
  // Measured 12-12: 226–235 Purchase / Trading rows read "My last cost $0" (e.g. Hugo Boss Ma Vie tester 43984: HK avg cost blank,
  // inventory list 0). Owner rule FREE GOODS = HK avg cost exactly 0: those items keep $0.
  const freeGoods = new Set((await c.query<{ item_id: string }>(
    `SELECT DISTINCT l.item_id::text FROM perfume.inventory_snapshot_lines l
       JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id AND s.is_current AND s.voided_at IS NULL
      WHERE l.item_id IS NOT NULL AND l.avg_cost_cents = 0`)).rows.map((r) => r.item_id));
  const realCost = (itemId: string, cents: number | null | undefined) => (cents == null ? null : cents === 0 && !freeGoods.has(itemId) ? null : cents);
  // My stock = EVERY line of the bottle on my inventory list in use, summed (owner 2026-11-20: the HK file carries one
  // bottle under two item numbers; one line per item undercounted it), and the same per location.
  const invLineQ = await c.query<{ item_id: string; qty: number | null; qty_by_location: Record<string, number> | null }>(
    `SELECT r.item_id, r.qty, r.qty_by_location FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
       JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE v.kind = 'inventory' AND l.is_current AND l.voided_at IS NULL AND r.item_id IS NOT NULL`);
  const invStock = new Map<string, { qty: number; byLoc: Record<string, number> }>();
  for (const l of invLineQ.rows) {
    const s0 = invStock.get(l.item_id) ?? { qty: 0, byLoc: {} };
    s0.qty += l.qty ?? 0;
    for (const [k, q] of Object.entries(l.qty_by_location ?? {})) s0.byLoc[k] = (s0.byLoc[k] ?? 0) + Number(q || 0);
    invStock.set(l.item_id, s0);
  }
  // L.73.1 — last received date + aging days per item from the current HK D365 snapshot (site 008 only).
  const snap008Q = await c.query<{ item_number: string; last_received_date: string | null; aging_days: number | null }>(
    `SELECT sl.item_number, sl.last_received_date::text, sl.aging_days
       FROM perfume.inventory_snapshot_lines sl
       JOIN perfume.inventory_snapshots s ON s.id = sl.snapshot_id
      WHERE s.is_current AND s.voided_at IS NULL AND sl.site = '008'
        AND (sl.last_received_date IS NOT NULL OR sl.aging_days IS NOT NULL)`);
  const snap008 = new Map(snap008Q.rows.map((r) => [r.item_number, r]));
  const locSeen = new Set<string>();
  for (const s0 of invStock.values()) for (const k of Object.keys(s0.byLoc)) locSeen.add(k);
  const locations = locSeen.size ? await listLocations(c) : [];
  const locName = new Map(locations.map((l) => [l.code, l.name]));
  const locOrder = new Map(locations.map((l) => [l.code, l.sort_order]));
  const locCodes = [...locSeen].sort((a, b) => (locOrder.get(a) ?? 1e9) - (locOrder.get(b) ?? 1e9) || a.localeCompare(b));
  // My stock with no inventory file = the SUM of every line of that bottle on my list (Blue Cielo sits on 11 lines).
  const offerQtySum = new Map<string, number>();
  for (const l of myLineQ.rows) if (l.item_id && l.qty != null) offerQtySum.set(l.item_id, (offerQtySum.get(l.item_id) ?? 0) + l.qty);
  const anByItem = new Map<string, { cBest: CompBest | null; lowVendor: string | null; lowPrice: number | null }>();
  const byItem = new Map<string, Map<string, { price: number; qty: number | null; case_pack: number | null; sku: string | null; country: string | null; desc: string;
    purchase_date: string | null; qty_purchased: number | null; qty_sold: number | null }>>();
  // Every current line's own text and SKU per item: the search reads them, so "CLUB DE NUIT" (the owner's list)
  // finds the item another vendor named "CDN" first (owner 2026-11-13: compare my Book 7 + Book 8 offer list).
  const lineText = new Map<string, Set<string>>();
  for (const p of prices.rows) {
    const t = lineText.get(p.item_id) ?? new Set<string>();
    t.add(String(p.description ?? "")); if (p.sku) t.add(p.sku);
    lineText.set(p.item_id, t);
    const m = byItem.get(p.item_id) ?? new Map();
    m.set(p.vendor_id, { price: p.price_cents, qty: p.qty, case_pack: p.case_pack, sku: p.sku, country: vendorLineTail(p.description).country, desc: String(p.description ?? ""),
      purchase_date: p.purchase_date, qty_purchased: p.qty_purchased, qty_sold: p.qty_sold });
    byItem.set(p.item_id, m);
  }
  const close = (v: number | null) => (v == null ? null : closeCents(v, rules.round_step, rules.round_dir));

  // Owner 2026-11-12: "my data on the left and their data should be one or two columns … you are adding too much."
  // No quantities, box counts, ranks or per-vendor freight anywhere in the grid.
  const cols: GridCol[] = [
    { key: "brand", label: "Brand", group: "Item", kind: "text" },
    { key: "name", label: "Name", group: "Item", kind: "text" },
    { key: "size_ml", label: "Size ml", group: "Item", kind: "int" },
    { key: "conc", label: "Type", group: "Item", kind: "text" },
    { key: "category", label: "Kind", group: "Item", kind: "text" },
    { key: "upc", label: "UPC", group: "Item", kind: "text" },
    // MINE — left of every vendor column.
    // Owner 2026-11-15 20:43 CT ("yes change"): this is an ESTIMATE from the suppliers' lists (cheapest supplier price −
    // low cushion + high freight), never his cost — named so. His real cost is "My actual cost" (his inventory file).
    { key: "landed_likely", label: "Est. cost (best supplier)", group: "Mine", kind: "money" },
    { key: "best_vendor", label: "Buy from", group: "Mine", kind: "text" },
    // Owner 2026-11-27 15:40 CT: each item's margin group and the % it is priced at (the group's saved %, else the tab's ${target}%).
    { key: "margin_group", label: "Margin group", group: "Mine", kind: "text" },
    { key: "margin_pct", label: "My margin %", group: "Mine", kind: "pct" },
    { key: "target_price_margin", label: "My price @ my margin", group: "Mine", kind: "money" },
    { key: "target_profit", label: "My profit @ my margin", group: "Mine", kind: "money" },
    { key: "trade_beats", label: "My price beats their cost at", group: "Mine", kind: "text" },
    // Owner 2026-11-19 08:44 CT: "i want to see the lowest price for the trade per item … the sell them price so i can
    // compare immediately." The lowest and the highest "sell to them" price across every supplier, and who.
    { key: "trade_low_list", label: "Trade · lowest list price", group: "Mine", kind: "money" },
    { key: "trade_low_cost", label: "Trade · lowest sell-to price", group: "Mine", kind: "money" },
    { key: "trade_low_vendor", label: "Trade · lowest sell-to vendor", group: "Mine", kind: "text" },
    { key: "trade_high_cost", label: "Trade · highest sell-to price", group: "Mine", kind: "money" },
    { key: "trade_high_vendor", label: "Trade · highest sell-to vendor", group: "Mine", kind: "text" },
    { key: "trade_profit_vs_cost", label: "Trade · highest sell-to − my last cost", group: "Mine", kind: "money" },
    { key: "low_sell", label: "Lowest competitor", group: "Mine", kind: "money" },
    { key: "target_action", label: "Raise / lower", group: "Mine", kind: "text" },
  ];
  // My lists' columns appear only once that list is uploaded (no empty columns before the first upload).
  const hasInv = prices.rows.some((p) => invV.some((v) => v.id === p.vendor_id));
  const hasOffer = prices.rows.some((p) => offerV.some((v) => v.id === p.vendor_id));
  const mineCols: GridCol[] = [];
  // Owner 2026-11-14: "in purchase compare vendors i need … my last cost, date, quantity purchased, current inventory,
  // qty sold … the last price i purchased is important because prices change weekly". Stock comes from my inventory
  // file, else the quantities on my offer list ("you uploaded my price list and quantities").
  // Owner 2026-11-27 15:40 CT (Purchase · compare vendors): "i need first my last purchase date, qty, qty sold, and my current
  // inventory. i need my avg cost, last cost" — and 15:42 CT "laredo warehouse stock is 008 warehouse": these lead the Mine group,
  // the Laredo warehouse (008) first among the stock columns, then the total and every other site.
  mineCols.push(
    { key: "my_purchase_date", label: "Last purchase date", group: "Mine", kind: "text" },
    { key: "my_qty_purchased", label: "Qty purchased", group: "Mine", kind: "int" },
    { key: "my_qty_sold", label: "Qty sold", group: "Mine", kind: "int" },
  );
  const LAREDO = "008";
  const locLabel = (code: string) => { const nm = locName.get(code); return `Qty ${code}${nm && nm !== code ? ` · ${nm}` : ""}`; };
  if (locCodes.includes(LAREDO)) mineCols.push({ key: `loc:${LAREDO}`, label: locLabel(LAREDO), group: "Mine", kind: "int" });
  // L.73.1 — always show last received date and aging days from the current D365 snapshot (even when no inv list uploaded)
  mineCols.push(
    { key: "last_received_008", label: "Last received (008)", group: "Mine", kind: "text" },
    { key: "aging_days_008", label: "Aging days (008)", group: "Mine", kind: "int" },
  );
  if (hasInv || hasOffer) mineCols.push({ key: "my_qty", label: hasInv ? "Inv qty (all sites)" : "Inv qty (my list)", group: "Mine", kind: "int" });
  // One stock column per other location of my inventory, "number · name" from the locations register.
  for (const code of locCodes) if (code !== LAREDO) mineCols.push({ key: `loc:${code}`, label: locLabel(code), group: "Mine", kind: "int" });
  mineCols.push(
    { key: "my_avg_cost", label: "My avg cost", group: "Mine", kind: "money" },
    { key: "my_last_cost", label: "My last cost", group: "Mine", kind: "money" },
    { key: "low_buy_price", label: "Lowest supplier price", group: "Mine", kind: "money" },
    { key: "low_buy_vendor", label: "Lowest supplier", group: "Mine", kind: "text" },
  );
  if (hasOffer) mineCols.push(
    { key: "my_offer_desc", label: "My description", group: "Mine", kind: "text" },
    // Owner 2026-11-17 14:04 CT: "i still need to view my list price … my last cost, avg cost … margins, mark up etc.
    // all the same data so i can make the correct decisions and purchases" — on every tab, the same figures.
    { key: "my_offer_price", label: "My list price", group: "Mine", kind: "money" },
    { key: "offer_profit", label: "My profit $ (last cost)", group: "Mine", kind: "money" },
    { key: "offer_margin_pct", label: "My margin % (last cost)", group: "Mine", kind: "pct" },
    { key: "offer_markup_pct", label: "My markup % (last cost)", group: "Mine", kind: "pct" },
    { key: "offer_margin_avg_pct", label: "My margin % (avg cost)", group: "Mine", kind: "pct" },
    { key: "offer_markup_avg_pct", label: "My markup % (avg cost)", group: "Mine", kind: "pct" },
    { key: "buy_margin_pct", label: "Margin % buying at lowest supplier", group: "Mine", kind: "pct" },
    { key: "buy_markup_pct", label: "Markup % buying at lowest supplier", group: "Mine", kind: "pct" },
    { key: "offer_vs_low", label: "Offer vs lowest", group: "Mine", kind: "money" },
    { key: "offer_action", label: "My offer: raise / lower", group: "Mine", kind: "text" },
    { key: "my_need", label: "Need to buy", group: "Mine", kind: "int" },
  );
  cols.splice(cols.findIndex((c) => c.group === "Mine"), 0, ...mineCols);
  // L.106.1 — Suggested (engine): cash, credit, rule, reason from the market-price engine.
  cols.push(
    { key: "sug_cash", label: "Sug cash", group: "Suggested (engine)", kind: "money" },
    { key: "sug_credit", label: "Sug credit", group: "Suggested (engine)", kind: "money" },
    { key: "sug_rule", label: "Rule", group: "Suggested (engine)", kind: "text" },
    { key: "sug_reason", label: "Reason", group: "Suggested (engine)", kind: "text" },
  );
  // PURCHASE — one column per supplier: its price.
  // Owner 2026-11-12: "in purchase … I just need their list price and the price after the cushion."
  for (const v of buyV) {
    cols.push({ key: `v:${v.id}:price`, label: "List price", group: vendorLabel(v), kind: "money" });
    if (v.exw_country) {
      cols.push({ key: `v:${v.id}:tariff`, label: "Tariff 10%", group: vendorLabel(v), kind: "money" });
      cols.push({ key: `v:${v.id}:landed`, label: "Est. landed", group: vendorLabel(v), kind: "money" });
    }
    cols.push({ key: `v:${v.id}:net`, label: "Cushion", group: vendorLabel(v), kind: "money" });
    // Formula input (never on screen by default): the $ cushion, so "Cushion" (list − cushion) is a live Excel formula.
    cols.push({ key: `v:${v.id}:cush`, label: "Cushion $", group: vendorLabel(v), kind: "money" });
  }
  // TRADING — two columns per supplier: their price, and their cost = (their price − cushion) less the % they earn.
  for (const v of tradeV) {
    // Owner 2026-11-12: "the data from each vendor should only really be the price of the vendor's list, the approx
    // profit they earn and the price I approximately need to sell to them."
    cols.push({ key: `t:${v.id}:list`, label: "Their list price", group: `Trade · ${vendorLabel(v)}`, kind: "money" });
    cols.push({ key: `t:${v.id}:earn`, label: "They earn ≈", group: `Trade · ${vendorLabel(v)}`, kind: "money" });
    cols.push({ key: `t:${v.id}:cost`, label: "Sell to them ≈", group: `Trade · ${vendorLabel(v)}`, kind: "money" });
    // Formula inputs (never on screen by default): their cushion and the % I estimate they earn, so "Sell to them ≈"
    // and "They earn ≈" are live Excel formulas — change the % in Excel and their cost follows (owner 2026-11-15).
    cols.push({ key: `t:${v.id}:cushion`, label: "Their cushion", group: `Trade · ${vendorLabel(v)}`, kind: "money" });
    cols.push({ key: `t:${v.id}:pct`, label: "They earn % (my estimate)", group: `Trade · ${vendorLabel(v)}`, kind: "pct" });
  }
  // WHOLESALE — per competitor (owner 2026-11-14): their description (to check the match against mine), their list
  // price, the cushion (tiers: .25 / .50 over $10 / 1.00 over $30), their real price (list − cushion), and my offer
  // price against that real price: over/under $ and %, and the % to reduce (or room to raise) my price.
  for (const v of sellV) {
    const g = `Competitor · ${vendorLabel(v)}`;
    cols.push({ key: `s:${v.id}:desc`, label: "Their description", group: g, kind: "text" });
    cols.push({ key: `s:${v.id}:price`, label: "List price", group: g, kind: "money" });
    cols.push({ key: `s:${v.id}:cushion`, label: "Cushion", group: g, kind: "money" });
    cols.push({ key: `s:${v.id}:real`, label: "Real price", group: g, kind: "money" });
    cols.push({ key: `s:${v.id}:diff`, label: "Their real − me $", group: g, kind: "money" });
    cols.push({ key: `s:${v.id}:diff_pct`, label: "Their real − me %", group: g, kind: "pct" });
    cols.push({ key: `s:${v.id}:action`, label: "Reduce / raise", group: g, kind: "text" });
  }
  // COMPETITION (owner 2026-11-15 13:32 CT): reverse-engineer each competitor's cost from THEIR OWN list — "their list
  // price minus the cushion … I estimate their margin and it should be showing what it should cost them approximately.
  // It is not based on where they are purchasing." Same build as Trading: list → cushion → sales price → × (1 − the
  // margin I estimate) = their cost ≈ → what they earn. The margin is the one typed on the grid (else Rules' store %).
  // (Replaces the 11-12 build that took the cheapest SUPPLIER list instead of the competitor's own price.)
  for (const v of sellV) {
    const g = `Margin · ${vendorLabel(v)}`;
    cols.push({ key: `c:${v.id}:price`, label: "Their list price", group: g, kind: "money" });
    cols.push({ key: `c:${v.id}:cushion`, label: "Cushion", group: g, kind: "money" });
    cols.push({ key: `c:${v.id}:sales`, label: "Their sales price", group: g, kind: "money" });
    cols.push({ key: `c:${v.id}:margin`, label: "Their margin % (my estimate)", group: g, kind: "pct" });
    cols.push({ key: `c:${v.id}:cost`, label: "Their cost ≈", group: g, kind: "money" });
    cols.push({ key: `c:${v.id}:earn`, label: "They earn ≈", group: g, kind: "money" });
  }

  // LIST ANALYSIS columns — the owner's format, his groups and headers in his order.
  const minMargin = opts.targetPct ?? 15;
  const cGroup = `COMPETITOR · ${compV.length === 1 ? vendorLabel(compV[0]) : "lowest sales price"}`;
  const A = (key: string, label: string, group: string, kind: GridCol["kind"]): GridCol => ({ key: `a:${key}`, label, group, kind });
  cols.push(
    // Owner 2026-11-14 17:07 CT: one description per side, no repeats — NAME is MY description (my list's own wording).
    A("upc", "UPC", "ITEM", "text"), A("sku", "SKU", "ITEM", "text"), A("brand", "BRAND", "ITEM", "text"), A("name", "MY DESCRIPTION", "ITEM", "text"),
    A("size", "SIZE", "ITEM", "int"), A("type", "TYPE", "ITEM", "text"), A("kind", "KIND", "ITEM", "text"),
    // Owner 2026-11-14: "after kind, show esperanza description etc so i can match here".
    // Owner 2026-11-14 16:57 CT: "my description from my list and then in 1 row the description from the competition"
    // — just the two descriptions side by side to verify the items are the same, the competitor, the match state
    // and the box to confirm or correct it. Nothing else.
    // The competitor's description IS the match box: it shows the line linked now, or the suggestion, and is searched
    // and confirmed in place (owner 17:07: "shouldn't that be in the same competitor description box so it is not redundant").
    A("c_desc", "COMPETITOR DESCRIPTION", "MATCH", "text"),
    // Owner 2026-11-14 17:34 CT: the competitor's description stays exactly as written; beside it the BRAND the engine
    // read from it, so every brand reading can be checked (blank = the engine could not read one).
    A("c_brand", "COMPETITOR BRAND", "MATCH", "text"), A("c_vendor", "Competitor", "MATCH", "text"), A("match", "Match", "MATCH", "text"),
    A("purch_date", "PURCH DATE", "SALES", "text"), A("qty", "QTY", "SALES", "int"), A("last_cost", "LAST COST", "SALES", "money"),
    A("avg_cost", "AVG COST", "SALES", "money"),
    A("sold", "SOLD", "SALES", "int"), A("inv_qty", "Inv Qty", "SALES", "int"), A("stores", "STORES", "SALES", "int"), A("margin", "Margin", "SALES", "pct"), A("markup", "Markup", "SALES", "pct"),
    A("margin_avg", "Margin (avg cost)", "SALES", "pct"), A("markup_avg", "Markup (avg cost)", "SALES", "pct"),
    A("offer", "OFFER PRICE", "SALES", "money"), A("esp", "Competitor Price", "SALES", "money"),
    A("match_price", `MATCH PRICE (competitor − $${(rules.match_under_cents / 100).toFixed(2)})`, "SALES", "money"),
    A("match_change", "Change to match (+ raise / − lower)", "SALES", "money"),
    A("match_margin", "Margin at match (last cost)", "SALES", "pct"), A("match_profit", "Profit $ at match (last cost)", "SALES", "money"),
    A("match_margin_avg", "Margin at match (avg cost)", "SALES", "pct"), A("match_profit_avg", "Profit $ at match (avg cost)", "SALES", "money"),
    A("low_sales", "Lowest Sales Price", "SALES", "money"),
    A("min_buy", "Min Purchase Price to match the competitor", "Purchases", "money"), A("min_margin", "Min Margin", "Purchases", "pct"),
    A("offer2", "OFFER PRICE", "Analysis", "money"), A("esp2", "Competitor Price", "Analysis", "money"), A("under_by", "Cheaper By", "Analysis", "money"),
    A("under_pct", "Cheaper %", "Analysis", "pct"), A("can_inc", "Can Increase %", "Analysis", "pct"), A("new_margin", "New Margin.", "Analysis", "pct"),
    A("over_by", "More Expensive By", "Analysis", "money"), A("lower_pct", "Lower % to Match", "Analysis", "pct"),
    A("advice", "RECOMMENDATION", "Analysis", "text"),
    A("c_list", "LIST PRICE", cGroup, "money"), A("c_cushion", "CUSHION", cGroup, "money"), A("c_sales", "SALES PRICE", cGroup, "money"),
  );
  const vName = new Map(vendors.map((v) => [v.id, vendorLabel(v)]));
  const rows: GridRow[] = [];
  // Speed (owner 2026-11-16 "i need this to work fast"; measured on the live data: 23,984 items × 60 vendor slots walked
  // 5 times per item on every rebuild): each item walks only the vendors that carry it, in the same vendor order, so
  // every "first lowest", ranking and list reads exactly as before.
  const buyIdx = new Map(buyV.map((v, i) => [v.id, i]));
  const sellIdx = new Map(sellV.map((v, i) => [v.id, i]));
  const tradeIdx = new Map(tradeV.map((v, i) => [v.id, i]));
  const present = (ids: Iterable<string>, idx: Map<string, number>, list: VendorRow[]): VendorRow[] => {
    const at: number[] = [];
    for (const id of ids) { const i = idx.get(id); if (i !== undefined) at.push(i); }
    return at.sort((a, b) => a - b).map((i) => list[i]);
  };
  let _n = 0;
  for (const it of items.rows) {
    if (++_n % 2000 === 0) await yieldToLoop();
    const offersMap = byItem.get(it.id) ?? new Map();
    const presBuy = present(offersMap.keys(), buyIdx, buyV);
    const presSell = present(offersMap.keys(), sellIdx, sellV);
    const presTrade = present(offersMap.keys(), tradeIdx, tradeV);
    const row: GridRow = {
      id: it.id, code: it.internal_code, upc: it.upcs?.[0] ?? null, upc_count: it.upcs?.length ?? 0, brand: it.brand, name: deskNameOf(it.name, it.flags),
      size_ml: it.size_ml == null ? null : Number(it.size_ml), conc: it.conc, gender: it.gender, category: categoryOf(it.gender, it.flags), flags: it.flags.join(" "), display_name: it.display_name,
      upcs: (it.upcs ?? []).join(" "),
      line_text: [...(lineText.get(it.id) ?? [])].join(" | "),
    };
    const mGroup = marginGroupOf(it);
    // Owner 2026-11-27 15:40 CT: the group's own % — typed on the tab wins for every row; else the group's saved %; else the default.
    const rowTarget = opts.targetPct != null ? target : groupPct(rules.group_margins, mGroup, target);
    const rowMin = opts.targetPct != null ? minMargin : groupPct(rules.group_margins, mGroup, minMargin);
    row.margin_group = MARGIN_GROUP_LABEL[mGroup];
    // LEAD ROUND L.22 / owner 2026-11-27 16:10 CT: "Stock item N" (and inactive) = hidden from the desk's lists, still found by
    // search. 1 = shown on the lists, 0 = only when searched (desk.routes filters on it).
    row.listed = it.is_active === false || it.is_stock_item === false ? 0 : 1;
    row.margin_pct = rowTarget;
    const buyVById = new Map(presBuy.map((v) => [v.id, v]));
    // EXW vendors rank by landed cost (offer × 1.10 + $1.00 rounded up to $0.25); others rank by cushion-adjusted cost.
    const offers = presBuy.map((v) => {
      const rawP = offersMap.get(v.id)!.price;
      if (v.exw_country) return { vendorId: v.id, listedCents: exwLandedCents(rawP, v.exw_country), cushionLoCents: 0, cushionHiCents: 0, freightLoCents: 0, freightHiCents: 0 };
      return { vendorId: v.id, listedCents: rawP, cushionLoCents: v.cushion_lo_cents ?? rules.cushion_lo_cents, cushionHiCents: v.cushion_hi_cents ?? rules.cushion_hi_cents, freightLoCents: v.freight_lo_cents ?? rules.freight_lo_cents, freightHiCents: v.freight_hi_cents ?? rules.freight_hi_cents };
    });
    const ranked = rankOffers(offers);
    for (const o of ranked) {
      const v = buyVById.get(o.vendorId)!;
      const rawP = offersMap.get(o.vendorId)!.price;
      row[`v:${o.vendorId}:price`] = rawP;
      row[`v:${o.vendorId}:net`] = Math.max(0, rawP - (v.cushion_lo_cents ?? rules.cushion_lo_cents));
      row[`v:${o.vendorId}:cush`] = v.cushion_lo_cents ?? rules.cushion_lo_cents;
      if (v.exw_country) {
        row[`v:${o.vendorId}:tariff`] = exwTariffCents(rawP);
        row[`v:${o.vendorId}:landed`] = exwLandedCents(rawP, v.exw_country);
      }
    }
    const best = ranked[0];
    if (best) {
      const winners = ranked.filter((o) => o.rank === 1);
      row.best_vendor = winners.map((o) => vName.get(o.vendorId)).join(" | ");
      row.n_vendors = ranked.length;
      row.landed_likely = best.likelyCents;
    } else {
      row.n_vendors = 0;
    }
    // My lists: stock and last cost from my inventory, my offer price (and the qty I offer) from my offer list.
    let myQty: number | null = null, myCost: number | null = null, myOffer: number | null = null, offerQty: number | null = null;
    let myPurch: string | null = null, myQtyPurch: number | null = null, mySold: number | null = null, mySku: string | null = null;
    let myInvDesc: string | null = null;
    for (const v of invV) { const o = offersMap.get(v.id); if (o) { myQty = (myQty ?? 0) + (o.qty ?? 0); myCost = myCost ?? realCost(it.id, o.price); myPurch = myPurch ?? o.purchase_date; myQtyPurch = myQtyPurch ?? o.qty_purchased; mySold = mySold ?? o.qty_sold; mySku = mySku ?? o.sku; myInvDesc = myInvDesc ?? o.desc; } }
    const stock = invStock.get(it.id);
    if (stock) {
      myQty = stock.qty;
      for (const [k, q] of Object.entries(stock.byLoc)) row[`loc:${k}`] = q;
    }
    let myOfferDesc: string | null = null;
    for (const v of offerV) { const o = offersMap.get(v.id); if (o) { myOffer = myOffer ?? o.price; myOfferDesc = myOfferDesc ?? o.desc; offerQty = o.qty ?? offerQty; mySku = mySku ?? o.sku; } }
    // An inventory file exists (any item): then it is the stock — an item not on it has none on hand.
    const invUploaded = hasInv;
    // My inventory file's last cost wins; else the cost I typed on the desk. Average cost: only what I typed.
    const typed = typedCost.get(it.id);
    if (myCost == null && typed?.last_cost_cents != null) myCost = realCost(it.id, typed.last_cost_cents);
    const myAvg = realCost(it.id, typed?.avg_cost_cents ?? null);
    // No inventory file yet: the quantity on my offer list IS my stock (owner 2026-11-14). Never a guessed number.
    if (!invUploaded && offerQtySum.has(it.id)) myQty = offerQtySum.get(it.id)!;
    // Owner 2026-11-28 17:10 CT: "my inventory … many without my description, but you have costs" — an item on my inventory file and
    // not on my offer list showed its cost with a blank description. My description = my offer list's words, else my inventory file's.
    row.my_offer_desc = myOfferDesc ?? myInvDesc;
    row.my_purchase_date = myPurch;
    row.my_qty_purchased = myQtyPurch;
    row.my_qty_sold = mySold;
    row.my_sku = mySku;
    row.my_qty = myQty;
    row.my_last_cost = myCost;
    row.my_avg_cost = myAvg;
    row.my_offer_price = myOffer;
    row.in_offer = myOffer != null ? 1 : 0;
    row.in_inventory = myQty != null ? 1 : 0;
    // L.73.1 — snapshot 008 last received + aging
    const snap8 = it.internal_code ? snap008.get(it.internal_code) : undefined;
    row.last_received_008 = snap8?.last_received_date ?? null;
    row.aging_days_008 = snap8?.aging_days ?? null;
    // Need to buy: on my offer list and short in stock — only when a real inventory file exists (owner 2026-11-14:
    // no purchase quantities are recommended without stock data).
    row.my_need = myOffer != null && invUploaded ? Math.max(0, (offerQty ?? 1) - (myQty ?? 0)) : null;
    let low: number | null = null, lowAt: string | null = null;
    // List analysis · Purchases: the cheapest supplier for the item (Lowest Vendor / Lowest Price) — my buying side.
    let lowList: number | null = null, lowListAt: string | null = null;
    for (const v of presBuy) { const p = offersMap.get(v.id)?.price; if (p != null && (lowList == null || p < lowList)) { lowList = p; lowListAt = vendorLabel(v); } }
    for (const v of presSell) {
      const p = offersMap.get(v.id)?.price;
      if (p == null) continue;
      row[`s:${v.id}:price`] = p;
      row[`s:${v.id}:desc`] = offersMap.get(v.id)?.desc ?? null;
      const cushion = Math.min(p, tieredCushionCents(p, rules.competitor_cushion_tiers));
      const real = p - cushion;
      row[`s:${v.id}:cushion`] = cushion;
      row[`s:${v.id}:real`] = real;
      const cmp = myOffer != null ? offerVsReal(myOffer, real) : null;
      row[`s:${v.id}:diff`] = cmp?.diffCents ?? null;
      row[`s:${v.id}:diff_pct`] = cmp?.diffPct ?? null;
      row[`s:${v.id}:action`] = cmp?.action ?? null;
      // Competition: their list − cushion = their sales price; × (1 − my estimate of their margin) = their cost ≈.
      const compMargin = earnTyped ?? (v.earn_pct == null ? rules.store_earn_pct : Number(v.earn_pct));
      const compCost = Math.round(costFromPrice(real, compMargin, "margin"));
      row[`c:${v.id}:price`] = p;
      row[`c:${v.id}:cushion`] = cushion;
      row[`c:${v.id}:sales`] = real;
      row[`c:${v.id}:margin`] = compMargin;
      row[`c:${v.id}:cost`] = compCost;
      row[`c:${v.id}:earn`] = real - compCost;
      if (low == null || p < low) { low = p; lowAt = vendorLabel(v); }
    }
    row.low_sell = low;
    row.low_sell_vendor = lowAt;
    // LIST ANALYSIS — the owner's own format (11-14-2026 PERFUME_ENGINE_FORMATS.xlsx), his formulas, cell for cell:
    //  Margin = (offer − last cost) ÷ offer · Markup = (offer − last cost) ÷ last cost · Esperanza price = their SALES
    //  price (list − cushion) · Lowest sales price = min(offer, Esperanza) · Min purchase price = Esperanza × (1 − min
    //  margin) · Under by = Esperanza − offer when I am under · Under % = under ÷ Esperanza · Can increase % = under ÷
    //  offer · New margin = (Esperanza − last cost) ÷ Esperanza · Over by = offer − Esperanza · Lower % = over ÷ offer.
    //  The competitor is the one with the lowest SALES price. Blank stays blank — never a guessed cost or date.
    let cBest: CompBest | null = null;
    for (const v of presSell) {
      if (!compIds.has(v.id)) continue;
      const real = row[`s:${v.id}:real`] as number | undefined;
      if (real == null) continue;
      if (!cBest || real < cBest.real) cBest = { list: row[`s:${v.id}:price`] as number, cushion: row[`s:${v.id}:cushion`] as number, real, desc: (row[`s:${v.id}:desc`] as string | null) ?? null, vendor: vendorLabel(v) };
    }
    anByItem.set(it.id, { cBest, lowVendor: lowListAt, lowPrice: lowList });
    Object.assign(row, analysisFields({
      upc: row.upc as string | null, sku: mySku, brand: it.brand, name: it.name, size: row.size_ml as number | null, type: it.conc || null, gender: it.gender,
      purchDate: myPurch, qtyPurch: myQtyPurch, cost: myCost, sold: mySold, invQty: myQty, offer: myOffer, comp: cBest,
      lowVendor: null, lowPrice: null, minMargin: rowMin, myDesc: myOfferDesc,
    }));
    // My offer price against the lowest competitor (owner 2026-11-13: "my wholesale prices … compare in wholesale and
    // with other vendors"). Positive gap = my offer is under the cheapest competitor.
    // The margin my offer price already carries (owner 2026-11-13: "my list already has margin … 6 percent"):
    // (offer − my cost) ÷ offer, my cost = my inventory's last cost, else the cheapest supplier landed cost.
    // Measured, never assumed — no margin is added on top of my offer price anywhere.
    // Owner 2026-11-14: "where are you getting my cost from? i never uploaded my current cost." Only my inventory's
    // last cost counts as my cost — never a supplier price standing in for it.
    Object.assign(row, myPriceMath(myOffer, myCost, myAvg, lowList));
    row.low_buy_price = lowList;
    row.low_buy_vendor = lowListAt;
    if (myOffer != null && low != null) {
      row.offer_vs_low = low - myOffer;
      row.offer_action = wholesaleAction(low - myOffer);
    } else {
      row.offer_vs_low = null;
      row.offer_action = myOffer != null ? "No competitor carries it" : null;
    }
    const cost = (row.landed_likely as number | null) ?? null;
    if (cost != null) {
      row.target_price_margin = close(priceFromCost(cost, rowTarget, "margin"));
      row.target_profit = (row.target_price_margin as number) - cost;
      if (low != null) {
        const gap = low - (row.target_price_margin as number);
        row.target_vs_low = gap;
        row.target_action = wholesaleAction(gap);
      }
    }
    // TRADING: each supplier's cost = (their price − their cushion) less the % they earn. My price beats it when it is
    // at or under their cost (owner 2026-11-12: "their list price, and the cushion and then their margin … compare
    // their cost so I can see if my offer is good enough").
    const beats: string[] = [];
    for (const v of presTrade) {
      const theirs = offersMap.get(v.id)?.price;
      if (theirs == null) continue;
      // Typed on the Trading tab wins; else the item's group % (owner 15:40 CT "the same for trading sell to my vendors"); else the vendor's own; else the rule.
      const earn = earnTyped ?? (rules.group_earn?.[mGroup] != null ? groupPct(rules.group_earn, mGroup, rules.vendor_earn_pct)
        : v.earn_pct == null ? rules.vendor_earn_pct : Number(v.earn_pct));
      const cushion = v.cushion_hi_cents ?? rules.cushion_hi_cents;
      const theirCost = Math.round(costFromPrice(Math.max(0, theirs - cushion), earn, "margin"));
      row[`t:${v.id}:list`] = theirs;
      row[`t:${v.id}:cost`] = theirCost;
      // What they make on it: their list price less the cushion they give, less what they pay (= what I sell at).
      row[`t:${v.id}:earn`] = Math.max(0, theirs - cushion) - theirCost;
      row[`t:${v.id}:cushion`] = cushion;
      row[`t:${v.id}:pct`] = earn;
      const mine = row.target_price_margin as number | undefined;
      if (mine != null && mine <= theirCost) beats.push(vendorLabel(v));
    }
    row.trade_beats = beats.length ? beats.join(", ") : null;
    const sellTo = presTrade.flatMap((v) => (row[`t:${v.id}:cost`] == null ? [] : [{ v: vendorLabel(v), cost: row[`t:${v.id}:cost`] as number, list: row[`t:${v.id}:list`] as number }]));
    if (sellTo.length) {
      const lo = Math.min(...sellTo.map((x) => x.cost)), hi = Math.max(...sellTo.map((x) => x.cost));
      row.trade_low_list = Math.min(...sellTo.map((x) => x.list));
      row.trade_low_cost = lo;
      row.trade_low_vendor = sellTo.filter((x) => x.cost === lo).map((x) => x.v).join(", ");
      row.trade_high_cost = hi;
      row.trade_high_vendor = sellTo.filter((x) => x.cost === hi).map((x) => x.v).join(", ");
      const myCostNow = row.my_last_cost as number | null | undefined;
      row.trade_profit_vs_cost = myCostNow != null ? hi - myCostNow : null;
    }
    if (low != null) row.target_max_cost = costFromPrice(low, rowTarget, "margin");
    // Every vendor (buy or Laredo store) that has a price for this item — the Vendor filter reads it; not a column.
    row.carried_by = [...new Set([...presBuy, ...presTrade, ...presSell])].filter((v) => row[`v:${v.id}:price`] != null || row[`t:${v.id}:list`] != null || row[`s:${v.id}:price`] != null).map((v) => v.name).join("\n");
    rows.push(row);
  }
  const { myLines, theirLines } = await buildAnalysisLines(c, { rows, items: items.rows, myLineQ: myLineQ.rows, theirLineQ: theirLineQ.rows, anByItem, vendors, rules, minMargin });
  // Owner 2026-11-26 15:38 CT: "i want to have the list date on a row on bottom of the vendor name" — every vendor
  // column carries the date of that vendor's list in use (the newest, when a special list sits next to it).
  // L.166 (owner 2026-12-17 16:06 CT: "the app must always show for each vendor the last import date for that list, and the
  // reports as well"): the date the list in use was last imported (Laredo time) rides next to the list's own date. The Excel
  // reports print this same line in their group row (exportWorkbook), so app and reports always agree.
  const listDates = new Map((await c.query<{ vendor_id: string; d: string; imp: string }>(
    `SELECT vendor_id, to_char(max(list_date), 'MM/DD/YYYY') AS d,
            to_char(max(imported_at) AT TIME ZONE 'America/Chicago', 'MM/DD/YYYY') AS imp
       FROM perfume.price_lists WHERE voided_at IS NULL AND is_current GROUP BY vendor_id`)).rows
    .map((r) => [r.vendor_id, listDateLine(r.d, r.imp)]));
  for (const col of cols) {
    const vid = /^[a-z]+:([0-9a-f-]{36}):/.exec(col.key)?.[1];
    const d = vid ? listDates.get(vid) : undefined;
    if (d) col.sub = d;
  }
  // L.106.1 — bulk-attach suggested prices from the engine (same suggestPrice as /pricing/suggested).
  const mktMap = await marketInputs(c, rows.map((r) => String(r.id)));
  for (const row of rows) {
    const inp = mktMap.get(String(row.id));
    if (inp) {
      const s = suggestPrice(inp);
      row.sug_cash = s.cash_cents;
      row.sug_credit = s.credit_cents;
      row.sug_rule = s.rule;
      row.sug_reason = s.reason;
    }
  }
  const _result: GridPayload = { cols, rows, rules, vendors, target_pct: target, earn_pct: earnTyped ?? rules.vendor_earn_pct, _vk: _cacheKey, myLines, theirLines, minMargin };
  // Without a data fingerprint the build is shared by the requests already waiting on it, but never remembered.
  if (!_cacheKey.includes("|nosig|")) _gridCache.set(_cacheKey, _result);
  return _result;
}

/** Level-2 view cache: sorted+filtered rows + zero-picks facets cached per (data version, view, mine, sort, dir).
 *  After a cache hit, per-request work is: searchRows (if q) + filterFacets (if picks) + slice only. */
/** LIST ANALYSIS lines (owner 2026-11-14): "a box to select if i want to view their list or just my list … if i select
 *  mine then i will have all the data from only my list showing and matches to and pricing of their items … if i
 *  select their list then it will be showing all esperanzas or any other competitors full list … a filter so it can
 *  show only those items that are matched … or we have in common". One row per LINE on each side, each carrying its
 *  match state and — when not matched — the one-click candidates to link it right there (the same confirmRow the
 *  Review tab uses; nothing links without the owner's click). */
async function buildAnalysisLines(c: PoolClient, x: {
  rows: GridRow[]; items: Array<{ id: string; brand: string; name: string; size_ml: string | null; conc: string; gender: string; flags: string[]; display_name: string }>;
  myLineQ: Array<{ id: string; item_id: string | null; description: string; upc: string | null; sku: string | null; brand: string | null; size_text: string | null; price_cents: number | null; qty: number | null; match_status: string; suggestions: Array<{ item_id: string; display_name: string; score: number; why?: string }> | null }>;
  theirLineQ: Array<{ id: string; vendor_id: string; item_id: string | null; description: string; brand: string | null; size_text: string | null; gender_override: string | null; price_cents: number | null; match_status: string }>;
  anByItem: Map<string, { cBest: CompBest | null; lowVendor: string | null; lowPrice: number | null }>;
  vendors: VendorRow[]; rules: DeskRules; minMargin: number;
}): Promise<{ myLines: GridRow[]; theirLines: GridRow[] }> {
  const rowById = new Map(x.rows.map((r) => [String(r.id), r]));
  const itemById = new Map(x.items.map((i) => [i.id, i]));
  const vLabel = new Map(x.vendors.map((v) => [v.id, vendorLabel(v)]));
  const ba = await c.query<{ alias: string; brand: string }>(`SELECT alias, brand FROM perfume.brand_aliases`);
  const aliases = { ...BUILTIN_BRAND_ALIASES, ...Object.fromEntries(ba.rows.map((a) => [a.alias, a.brand])) };
  const toOfferItem = (i: { id: string; brand: string; name: string; size_ml: string | null; conc: string; gender: string; flags: string[]; display_name: string }): OfferItem => (
    { id: i.id, brand: i.brand, name: i.name, size_ml: i.size_ml == null ? null : Number(i.size_ml), conc: i.conc || null, gender: i.gender || null, flags: i.flags, display_name: i.display_name });
  const base = (itemId: string | null, fallbackDesc: string, brand: string | null, sizeText: string | null) => {
    const ir = itemId ? rowById.get(itemId) : undefined;
    if (ir) return { brand: ir.brand, name: ir.name, size_ml: ir.size_ml, conc: ir.conc, gender: ir.gender, category: ir.category };
    const id = identify({ description: fallbackDesc, brand, size: sizeText, gender: null, brandAliases: aliases });
    return { brand: id.brand || null, name: id.nameText || fallbackDesc, size_ml: id.sizeMl, conc: id.conc || null, gender: id.gender || null, category: categoryOf(id.gender, id.flags) };
  };
  // Competitor lines not yet linked to an item on MY list: the pool "my list" rows are proposed from.
  const offerItemIds = new Set(x.myLineQ.map((l) => l.item_id).filter((v): v is string => Boolean(v)));
  // Each competitor line is read ONCE per build and remembered across builds while the brand index is unchanged
  // (cachedIdentity): 42,566 lines × 0.27 ms was 11.6 s, and it was done twice per build (measured 11-16).
  const lineId = (l: { description: string; brand: string | null; size_text: string | null; gender_override: string | null }) =>
    cachedIdentity({ description: l.description, brand: l.brand, size: l.size_text, gender: l.gender_override }, aliases);
  const compPool: CompetitorLine[] = x.theirLineQ.filter((l) => !(l.item_id && offerItemIds.has(l.item_id)) && l.price_cents != null).map((l) => ({
    row_id: l.id, vendor: vLabel.get(l.vendor_id) ?? "", description: l.description, price_cents: l.price_cents!, linked_to: l.item_id ? (itemById.get(l.item_id)?.display_name ?? null) : null,
    id: lineId(l),
  }));
  const brandCache = new Map<string, string | null>();
  // A line that starts with a brand the item master knows ("ANIMALE BLACK M 3.4oz") reads as that brand even when the
  // alias list does not carry it (measured live 11-14: 0 of the first 8 ESPERANZA lines had a brand read). Longest
  // brand first; the line's own words only — never the linked item's brand, so a wrong read stays visible.
  const knownBrands = [...new Set([...x.items.map((i) => i.brand), ...Object.values(aliases)].filter(Boolean))]
    .map((b) => ({ b, w: b.toUpperCase().replace(/[^A-Z0-9&]+/g, " ").trim() })).filter((o) => o.w.length >= 2)
    .concat(Object.entries(aliases).map(([a, b]) => ({ b, w: a.toUpperCase().replace(/[^A-Z0-9&]+/g, " ").trim() })).filter((o) => o.w.length >= 2))
    .sort((a, b) => b.w.length - a.w.length);
  // Bucketed by the brand's first word (a line can only start with a brand whose first word is its own first word),
  // longest first inside each bucket — the same answer as scanning every brand, without scanning every brand per line.
  const brandsByFirst = new Map<string, typeof knownBrands>();
  for (const o of knownBrands) { const f = o.w.split(" ")[0]; (brandsByFirst.get(f) ?? brandsByFirst.set(f, []).get(f)!).push(o); }
  const brandByName = (desc: string): string | null => {
    const d = ` ${desc.toUpperCase().replace(/[^A-Z0-9&]+/g, " ").trim()} `;
    const hit = (brandsByFirst.get(d.trim().split(" ")[0]) ?? []).find((o) => d.startsWith(` ${o.w} `));
    return hit ? canonicalBrand(hit.b, aliases) || hit.b : null;
  };
  const brandRead = (desc: string | null | undefined, brand: string | null = null): string | null => {
    if (!desc) return null;
    const k = `${brand ?? ""}|${desc}`;
    if (!brandCache.has(k)) brandCache.set(k, cachedIdentity({ description: desc, brand, size: null, gender: null }, aliases).brand || brandByName(desc));
    return brandCache.get(k)!;
  };
  const likelyCache = new Map<string, MatchCandidate[]>();
  const likelyFor = (itemId: string): MatchCandidate[] => {
    if (likelyCache.has(itemId)) return likelyCache.get(itemId)!;
    const it = itemById.get(itemId);
    const out = it ? likelyLines(toOfferItem(it), compPool, 5).map((cnd) => ({ row_id: cnd.row_id, item_id: itemId, label: `${cnd.description} · ${cnd.vendor}`, price_cents: cnd.price_cents, why: cnd.why })) : [];
    likelyCache.set(itemId, out);
    return out;
  };
  // My list carries the same bottle once per store (owner 2026-11-14 21:43 CT: "some might be various times because
  // they are in different stores"; measured live: 582 lines = 465 items, 78 items on 2–11 lines). The analysis shows
  // ONE row per item: its stock is the sum of every store's qty, its offer price the lowest line, STORES how many lines.
  // Owner 2026-11-15 07:10 CT: "if an item is repeated various times … it must show the same amount of lines as the
  // list" — every line of my list is its own row (one per store, its own qty and price); STORES says how many lines of
  // my list carry the same item, so the repeats are visible, never merged.
  const { storesByItem } = onePerItem(x.myLineQ);
  const myLines: GridRow[] = x.myLineQ.map((l) => {
    const ir = l.item_id ? rowById.get(l.item_id) : undefined;
    const an = l.item_id ? x.anByItem.get(l.item_id) : undefined;
    const matched = Boolean(an?.cBest);
    const state = !l.item_id ? "Not linked to an item" : matched ? "Matched" : "No competitor line linked";
    const cand: MatchCandidate[] = matched ? [] : l.item_id ? likelyFor(l.item_id)
      : (l.suggestions ?? []).slice(0, 5).map((sg) => ({ row_id: l.id, item_id: sg.item_id, label: sg.display_name, price_cents: null, why: sg.why ?? "" }));
    return {
      id: `m:${l.id}`, line_id: l.id, item_id: l.item_id, item_gender: (ir?.gender as string) ?? null, ...base(l.item_id, l.description, l.brand, l.size_text),
      ...analysisFields({
        upc: l.upc, sku: l.sku, brand: (ir?.brand as string) ?? null, name: l.description, size: (ir?.size_ml as number) ?? null, type: (ir?.conc as string) || null, gender: (ir?.gender as string) ?? null,
        purchDate: (ir?.my_purchase_date as string) ?? null, qtyPurch: (ir?.my_qty_purchased as number) ?? null, cost: (ir?.my_last_cost as number) ?? null, avgCost: (ir?.my_avg_cost as number) ?? null, sold: (ir?.my_qty_sold as number) ?? null,
        invQty: l.qty, offer: l.price_cents, comp: an?.cBest ?? null, lowVendor: null, lowPrice: null, minMargin: (ir?.["a:min_margin"] as number | undefined) ?? x.minMargin, matchUnder: x.rules.match_under_cents, myDesc: l.description, cBrand: brandRead(an?.cBest?.desc),
      }),
      "a:stores": l.item_id ? (storesByItem.get(l.item_id) ?? 1) : 1,
      "a:match": state, matched: matched ? 1 : 0, cand: cand as unknown as string,
      // What the match box links: an item-less line of mine → to an item; a line of mine with its item → a competitor line.
      link_mode: l.item_id ? "line" : "item", link_row: l.id, link_item: l.item_id,
    } as GridRow;
  });
  // Their list: my offer items proposed for each of their unmatched lines (strict rule, offer-review.ts).
  const myOfferItems = [...offerItemIds].map((id) => itemById.get(id)).filter((i): i is NonNullable<typeof i> => Boolean(i)).map(toOfferItem);
  await yieldToLoop();
  const theirLines: GridRow[] = [];
  for (let at = 0; at < x.theirLineQ.length; at += 2000) {
    if (at) await yieldToLoop();
    for (const l of x.theirLineQ.slice(at, at + 2000)) theirLines.push(theirLine(l));
  }
  return { myLines, theirLines };
  function theirLine(l: (typeof x.theirLineQ)[number]): GridRow {
    const ir = l.item_id ? rowById.get(l.item_id) : undefined;
    const onMine = Boolean(l.item_id && offerItemIds.has(l.item_id));
    const p = l.price_cents;
    const cushion = p == null ? null : Math.min(p, tieredCushionCents(p, x.rules.competitor_cushion_tiers));
    const comp: CompBest | null = p == null ? null : { list: p, cushion: cushion!, real: p - cushion!, desc: l.description, vendor: vLabel.get(l.vendor_id) ?? "" };
    const an = l.item_id ? x.anByItem.get(l.item_id) : undefined;
    let cand: MatchCandidate[] = [];
    if (!onMine) {
      const id = lineId(l);
      cand = offerCandidates({ description: l.description, brand: l.brand }, id, myOfferItems, 5).map((o) => ({ row_id: l.id, item_id: o.item_id, label: o.display_name, price_cents: null, why: o.why }));
    }
    return {
      id: `c:${l.id}`, line_id: l.id, item_id: l.item_id, c_vendor_id: l.vendor_id, ...base(l.item_id, l.description, l.brand, l.size_text),
      ...analysisFields({
        upc: (ir?.upc as string) ?? null, sku: (ir?.my_sku as string) ?? null, brand: (ir?.brand as string) ?? null, name: onMine ? ((ir?.my_offer_desc as string) ?? null) : null, size: (ir?.size_ml as number) ?? null, type: (ir?.conc as string) || null, gender: (ir?.gender as string) ?? null,
        purchDate: (ir?.my_purchase_date as string) ?? null, qtyPurch: (ir?.my_qty_purchased as number) ?? null, cost: (ir?.my_last_cost as number) ?? null, avgCost: (ir?.my_avg_cost as number) ?? null, sold: (ir?.my_qty_sold as number) ?? null,
        invQty: onMine ? ((ir?.my_qty as number) ?? null) : null, offer: onMine ? ((ir?.my_offer_price as number) ?? null) : null, comp, lowVendor: null, lowPrice: null,
        minMargin: (ir?.["a:min_margin"] as number | undefined) ?? x.minMargin, matchUnder: x.rules.match_under_cents, myDesc: onMine ? ((ir?.my_offer_desc as string) ?? null) : null, cBrand: brandRead(l.description, l.brand),
      }),
      "a:stores": onMine && l.item_id ? (storesByItem.get(l.item_id) ?? null) : null,
      "a:match": onMine ? "Matched" : l.item_id ? "Not on my list" : "Not linked to an item", matched: onMine ? 1 : 0, cand: cand as unknown as string,
      link_mode: "item", link_row: l.id, link_item: l.item_id,
    } as GridRow;
  }
}

/** My list carries the same bottle once per store (measured live: 582 lines = 465 items, 78 items on 2–11 lines).
 *  The analysis keeps EVERY line (owner 2026-11-15 07:10 CT: "same amount of lines as the list"); this gives the store
 *  count per item (storesByItem) and the per-item totals for any view that wants them. */
export function onePerItem<L extends { id: string; item_id: string | null; qty: number | null; price_cents: number | null }>(lines: readonly L[]):
  { lines: Array<L & { stores: number }>; storesByItem: Map<string, number> } {
  const groups = new Map<string, L[]>();
  for (const l of lines) {
    const k = l.item_id ?? `line:${l.id}`;
    const g = groups.get(k);
    if (g) g.push(l); else groups.set(k, [l]);
  }
  const storesByItem = new Map<string, number>();
  const out: Array<L & { stores: number }> = [];
  for (const [k, g] of groups) {
    if (!k.startsWith("line:")) storesByItem.set(k, g.length);
    const qtys = g.map((l) => l.qty).filter((q): q is number => q != null);
    const prices = g.map((l) => l.price_cents).filter((p): p is number => p != null);
    out.push({ ...g[0]!, qty: qtys.length ? qtys.reduce((a, b) => a + b, 0) : null, price_cents: prices.length ? Math.min(...prices) : null, stores: g.length });
  }
  return { lines: out, storesByItem };
}

export type AnalysisBase = "mine" | "theirs";
export type AnalysisMatch = "all" | "matched" | "unmatched";
/** List analysis rows: my list's lines or the competitors' full lists, all / matched (in common) / not matched. */
export function analysisRowsOf(g: Pick<GridPayload, "myLines" | "theirLines">, base: AnalysisBase, match: AnalysisMatch): GridRow[] {
  const src = (base === "theirs" ? g.theirLines : g.myLines) ?? [];
  return matchFilter(src, match);
}
function matchFilter(src: GridRow[], match: AnalysisMatch): GridRow[] {
  if (match === "matched") return src.filter((r) => r.matched === 1);
  if (match === "unmatched") return src.filter((r) => r.matched !== 1);
  return src;
}

/** Owner 2026-11-23 12:32 CT: the wholesalers picked with the toggle buttons (Esperanza, Broadway, Omni …). The cheapest
 *  SALES price (list − cushion) among only those for one item row, or null. */
export function compBestOf(itemRow: GridRow | undefined, comps: ReadonlySet<string>, label: (id: string) => string): CompBest | null {
  if (!itemRow) return null;
  let best: CompBest | null = null;
  for (const id of comps) {
    let c: CompBest | null = null;
    const real = itemRow[`s:${id}:real`] as number | null | undefined;
    if (real != null) c = { list: itemRow[`s:${id}:price`] as number, cushion: itemRow[`s:${id}:cushion`] as number, real, desc: (itemRow[`s:${id}:desc`] as string | null) ?? null, vendor: label(id) };
    else {
      // Owner 2026-11-27 15:40 CT: "in list analysis i should be able to select if vendor, or competition" — a supplier's real price
      // is its list price less the cushion it gives (the Purchase tab's "Cushion" column).
      const vl = itemRow[`v:${id}:price`] as number | null | undefined;
      if (vl != null) c = { list: vl, cushion: (itemRow[`v:${id}:cush`] as number | null | undefined) ?? 0, real: (itemRow[`v:${id}:net`] as number | null | undefined) ?? vl, desc: null, vendor: label(id) };
    }
    if (c && (!best || c.real < best.real)) best = c;
  }
  return best;
}
/** A line of my list re-measured against only the picked wholesalers: the same analysisFields, the same inputs the
 *  line already carries, only the competitor changes. */
export function reanalyseLine(r: GridRow, comp: CompBest | null, minMargin: number, matchUnder: number): GridRow {
  const n = (k: string) => (r[k] == null ? null : Number(r[k]));
  const t = (k: string) => (r[k] == null ? null : String(r[k]));
  const out: GridRow = {
    ...r,
    ...analysisFields({
      upc: t("a:upc"), sku: t("a:sku"), brand: t("a:brand"), name: t("a:name"), size: n("a:size"), type: t("a:type"), gender: t("item_gender"),
      purchDate: t("a:purch_date"), qtyPurch: n("a:qty"), cost: n("a:last_cost"), avgCost: n("a:avg_cost"), sold: n("a:sold"), invQty: n("a:inv_qty"),
      offer: n("a:offer"), comp, lowVendor: null, lowPrice: null, minMargin: n("a:min_margin") ?? minMargin, matchUnder, myDesc: t("a:name"),
      cBrand: comp && comp.desc === r["a:c_desc"] ? t("a:c_brand") : null,
    }),
    "a:stores": r["a:stores"] ?? null,
  };
  const matched = Boolean(comp);
  out.matched = matched ? 1 : 0;
  if (r.item_id) out["a:match"] = matched ? "Matched" : "No competitor line linked";
  if (matched) out.cand = [] as unknown as string;
  return out;
}

export function getOrBuildView(
  g: GridPayload,
  view: GridView,
  mine: MineFilter | undefined,
  sort: string | undefined,
  dir: "asc" | "desc",
  base: AnalysisBase = "mine",
  match: AnalysisMatch = "all",
  comps?: readonly string[] | null,
): ViewPayload {
  // Wholesalers count on every tab; List analysis also takes suppliers (owner 2026-11-27 15:40 CT "select if vendor, or competition").
  // An empty or unknown pick = all wholesalers (the toggle never shows an empty grid by accident).
  const wholesale = new Set(g.vendors.filter((v) => hasRole(v, "wholesale")).map((v) => v.id));
  const supplier = new Set(view === "analysis" ? g.vendors.filter((v) => hasRole(v, "purchase") && !wholesale.has(v.id)).map((v) => v.id) : []);
  const picked = [...new Set((comps ?? []).filter((id) => wholesale.has(id) || supplier.has(id)))].sort();
  const narrowed = picked.length > 0 && (picked.some((id) => supplier.has(id)) || picked.length < wholesale.size);
  const compKey = narrowed ? picked.join(",") : "";
  const key = `${g._vk}|${g.target_pct}|${g.earn_pct}|${view}|${mine ?? ""}|${sort ?? ""}|${dir}|${view === "analysis" ? `${base}|${match}` : ""}|${compKey}`;
  const hit = _viewCache.get(key);
  if (hit) return hit;
  let baseRows: GridRow[];
  if (view === "analysis") {
    if (!narrowed) baseRows = analysisRowsOf(g, base, match);
    else if (base === "theirs") baseRows = matchFilter((g.theirLines ?? []).filter((r) => picked.includes(String(r.c_vendor_id))), match);
    else {
      const set = new Set(picked);
      const byId = new Map(g.rows.map((r) => [String(r.id), r]));
      const vName = new Map(g.vendors.map((v) => [v.id, vendorLabel(v)]));
      const label = (id: string) => vName.get(id) ?? "";
      const mu = g.rules.match_under_cents;
      const mm = g.minMargin ?? 15;
      baseRows = matchFilter((g.myLines ?? []).map((r) => reanalyseLine(r, r.item_id ? compBestOf(byId.get(String(r.item_id)), set, label) : null, mm, mu)), match);
    }
  } else {
    baseRows = filterView(filterMine(g.rows, mine), view, mine);
    // Wholesale / Competition narrowed to the picked wholesalers: the items at least one of them carries.
    if (narrowed && !mine && (view === "wholesale" || view === "comp")) baseRows = baseRows.filter((r) => picked.some((id) => r[`s:${id}:price`] != null));
  }
  const sorted = sort ? sortRows(baseRows, sort, dir) : baseRows;
  const facets0 = gridFacets(sorted, { category: [], gender: [], brand: [], size: [], vendor: [], group: [] });
  const vp: ViewPayload = { sorted, facets0 };
  _viewCache.set(key, vp);
  return vp;
}

/** Wholesale: positive gap = my price is under the lowest competitor (room to raise); negative = I am over it. */
/** My offer price against a competitor's real price (list − cushion). diff > 0 = I am over them.
 *  diffPct = diff ÷ their real price; the action gives the % to cut MY price to meet theirs (or the room to raise). */
export function offerVsReal(myOfferCents: number, realCents: number): { diffCents: number; diffPct: number | null; action: string } {
  // Owner 2026-11-15 13:32 CT: "the negatives should also be in red … if I need to lower the price or if I'm expensive" —
  // the figure is their real price − my offer: negative = I am more expensive (same sign as the analysis' Over By).
  const diff = realCents - myOfferCents;
  const d = (Math.abs(diff) / 100).toFixed(2);
  const diffPct = realCents > 0 ? Math.round((diff / realCents) * 1000) / 10 : null;
  const ofMine = myOfferCents > 0 ? (Math.round((Math.abs(diff) / myOfferCents) * 1000) / 10).toFixed(1) : null;
  const pctTxt = diffPct == null ? "" : ` (${Math.abs(diffPct).toFixed(1)}%)`;
  if (diff < 0) return { diffCents: diff, diffPct, action: `Over by $${d}${pctTxt} — reduce${ofMine ? ` ${ofMine}%` : ""}` };
  if (diff > 0) return { diffCents: diff, diffPct, action: `Under by $${d}${pctTxt} — room to raise${ofMine ? ` ${ofMine}%` : ""}` };
  return { diffCents: 0, diffPct: 0, action: "Same as their real price" };
}

export function wholesaleAction(gapCents: number): string {
  const d = (Math.abs(gapCents) / 100).toFixed(2);
  if (gapCents > 0) return `Under by $${d} — can raise`;
  if (gapCents < 0) return `Over by $${d} — lower to compete`;
  return "Same as lowest competitor";
}

function round1(v: number | null): number | null {
  return v == null ? null : Math.round(v * 10) / 10;
}

function buyPriced(r: GridRow): boolean {
  return Object.keys(r).some((k) => k.startsWith("t:") && k.endsWith(":list") && r[k] != null);
}

/** Owner 2026-11-12: "a selector that will only show items from my list that I offer or from my needs list". */
export type MineFilter = "offer" | "inventory" | "need";
export function filterMine(rows: GridRow[], mine: MineFilter | undefined): GridRow[] {
  if (mine === "offer") return rows.filter((r) => r.in_offer === 1);
  if (mine === "inventory") return rows.filter((r) => r.in_inventory === 1);
  if (mine === "need") return rows.filter((r) => Number(r.my_need ?? 0) > 0);
  return rows;
}

/** Each tab shows only the items it can price. When the owner narrows to HIS OWN list (mine = offer / inventory /
 *  need), every item on that list stays: a blank supplier or competitor cell then says "nobody carries it", which is
 *  the answer he is looking for (owner 2026-11-13: 463 offer items, only 95 shown because 368 had no competitor). */
export function filterView(rows: GridRow[], view: GridView, mine?: MineFilter): GridRow[] {
  if (mine) return rows;
  if (view === "buy") return rows.filter((r) => (r.n_vendors as number) > 0);
  if (view === "trade") return rows.filter((r) => buyPriced(r));
  if (view === "wholesale") return rows.filter((r) => r.low_sell != null && (r.landed_likely != null || r.my_offer_price != null));
  if (view === "comp") return rows.filter((r) => r.low_sell != null);
  // List analysis is of MY list: items on my offer list or in my inventory.
  if (view === "analysis") return rows.filter((r) => r.in_offer === 1 || r.in_inventory === 1);
  return rows;
}

/** Every typed word must appear, in any order, in the item's code, UPCs, brand, name, or the text of any current
 *  vendor line for it (so the owner's own wording finds the item). A 6+ digit query also matches a UPC. */
/** The rows a desk list shows: searched → every match (inactive / "Stock item N" included, owner rule "keep in search");
 *  not searched → only the listed ones (row.listed 1). */
export function deskListRows(rows: GridRow[], q: string | undefined | null): GridRow[] {
  return q && q.trim() ? searchRows(rows, q) : rows.filter((r) => r.listed !== 0);
}

export function searchRows(rows: GridRow[], q: string): GridRow[] {
  const s = stripAccentsLite(q).trim().toUpperCase();
  if (!s) return rows;
  const digits = s.replace(/\D/g, "").replace(/^0+/, "");
  const words = s.replace(/[^A-Z0-9.&' ]+/g, " ").split(/\s+/).filter(Boolean).slice(0, 8);
  return rows.filter((r) => {
    if (digits.length >= 6 && /^[\d\s-]+$/.test(s) && String(r.upcs ?? "").includes(digits)) return true;
    const hay = stripAccentsLite(`${r.code ?? ""} ${r.upcs ?? ""} ${r.sku ?? ""} ${r.brand ?? ""} ${r.name ?? ""} ${r.display_name ?? ""} ${r.line_text ?? ""}`).toUpperCase();
    // L.160 (measured live 12-12: "9am" → 9 items, "9 am" → 2,805 — "AM" matched PARMA / CAMELIA, "9" any 9): a word of one or two
    // characters must be a whole word; longer words may be part of a word (typing "khamra" still finds KHAMRAH). The query with its
    // spaces removed also matches a name written without them, and the other way ("9 am" ↔ "9AM").
    const tokens = new Set(hay.split(/[^A-Z0-9.&']+/).filter(Boolean));
    const byWords = words.length > 0 && words.every((w) => (w.length <= 2 ? tokens.has(w) : hay.includes(w)));
    const compact = s.replace(/[^A-Z0-9]/g, "");
    const byCompact = compact.length >= 3 && words.length > 1 && hay.replace(/[^A-Z0-9]/g, "").includes(compact);
    const byJoined = compact.length >= 3 && words.length === 1 && /[0-9][A-Z]|[A-Z][0-9]/.test(compact) && hay.replace(/[^A-Z0-9]/g, "").includes(compact);
    return byWords || byCompact || byJoined;
  });
}

function stripAccentsLite(v: string): string {
  return v.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export type FacetPicks = { category: string[]; gender: string[]; brand: string[]; size?: string[]; vendor?: string[]; group?: string[] };
const FACET_KEYS = ["category", "gender", "brand", "size", "vendor", "group"] as const;
type FacetKey = (typeof FACET_KEYS)[number];

export function splitPicks(v: string): string[] {
  return [...new Set(v.split(",").map((x) => x.trim()).filter(Boolean))];
}

/** A row's values for one facet. Vendor is many-valued: every vendor that prices the item. */
function facetValues(r: GridRow, k: FacetKey): string[] {
  if (k === "vendor") { const v = String(r.carried_by ?? ""); return v ? v.split("\n") : ["—"]; }
  if (k === "size") return [r.size_ml == null || r.size_ml === "" ? "—" : String(r.size_ml)];
  if (k === "group") return [String(r.margin_group ?? "").trim() || "—"];
  return [String(r[k] ?? "").trim() || "—"];
}

/** Keeps rows whose type, gender, brand, size and vendor each match the picks; an empty pick list means all.
 *  Vendor: the item is carried by ANY picked vendor. */
export function filterFacets(rows: GridRow[], picks: FacetPicks): GridRow[] {
  const sets = FACET_KEYS.filter((k) => (picks[k] ?? []).length > 0).map((k) => [k, new Set(picks[k])] as const);
  if (sets.length === 0) return rows;
  return rows.filter((r) => sets.every(([k, set]) => facetValues(r, k).some((v) => set.has(v))));
}

export type GridFacet = { value: string; count: number };

/** Each facet's options with counts, measured against the other two facets' picks (so the counts always add up to
 *  what the grid would show), sorted A→Z with "—" (blank) last. */
export function gridFacets(rows: GridRow[], picks: FacetPicks): Record<FacetKey, GridFacet[]> {
  const out = {} as Record<FacetKey, GridFacet[]>;
  for (const k of FACET_KEYS) {
    const scoped = filterFacets(rows, { ...picks, [k]: [] });
    const counts = new Map<string, number>();
    for (const r of scoped) for (const v of facetValues(r, k)) counts.set(v, (counts.get(v) ?? 0) + 1);
    for (const v of picks[k] ?? []) if (!counts.has(v)) counts.set(v, 0);
    out[k] = [...counts].map(([value, count]) => ({ value, count }))
      .sort((a, b) => (a.value === "—" ? 1 : b.value === "—" ? -1 : _col.compare(a.value, b.value)));
  }
  return out;
}

/** Sort any column ascending or descending; empty cells always last; text compares A→Z, numbers numerically. */
export function sortRows(rows: GridRow[], key: string, dir: "asc" | "desc"): GridRow[] {
  const sign = dir === "asc" ? 1 : -1;
  return rows.slice().sort((a, b) => {
    const x = a[key], y = b[key];
    const xe = x == null || x === "", ye = y == null || y === "";
    if (xe && ye) return byBrandName(a, b);
    if (xe) return 1;
    if (ye) return -1;
    const c = typeof x === "number" && typeof y === "number" ? x - y : _col.compare(String(x), String(y));
    return c === 0 ? byBrandName(a, b) : c * sign;
  });
}

/** The standing tie-break under every sort: brand, then name, then size, then the full display name. */
function byBrandName(a: GridRow, b: GridRow): number {
  const t = (x: unknown) => String(x ?? "");
  return _col.compare(t(a.brand), t(b.brand))
    || _col.compare(t(a.name), t(b.name))
    || (Number(a.size_ml ?? 0) - Number(b.size_ml ?? 0))
    || _col.compare(t(a.display_name), t(b.display_name));
}

/* ---------------- Excel export ---------------- */

export type ExportFormula = { target: string; deps: string[]; build: (ref: (key: string) => string) => string };
/** The live Excel formula behind each computed column, written only when every input column is exported too.
 *  Money cells are dollars and % cells are fractions in the workbook, so the formulas are plain arithmetic. */
export function exportFormulas(cols: readonly GridCol[]): ExportFormula[] {
  const have = new Set(cols.map((c) => c.key));
  const out: ExportFormula[] = [];
  const add = (target: string, deps: string[], build: ExportFormula["build"]) => {
    if (have.has(target) && deps.every((d) => have.has(d))) out.push({ target, deps, build });
  };
  // Server money is whole cents (Math.round); ROUND(…,2) keeps the workbook to the cent the screen shows.
  for (const c of cols) {
    const m = /^([sctv]):([^:]+):(price|list)$/.exec(c.key);
    if (!m) continue;
    const id = m[2];
    if (m[1] === "v") {
      // Purchase: "Cushion" = their list price − the cushion that vendor gives.
      add(`v:${id}:net`, [`v:${id}:price`, `v:${id}:cush`], (r) => `MAX(0,${r(`v:${id}:price`)}-${r(`v:${id}:cush`)})`);
    } else if (m[1] === "t") {
      // Trading: sell to them ≈ = (their list − their cushion) × (1 − the % I estimate they earn); they earn = the rest.
      add(`t:${id}:cost`, [`t:${id}:list`, `t:${id}:cushion`, `t:${id}:pct`], (r) => `ROUND(MAX(0,${r(`t:${id}:list`)}-${r(`t:${id}:cushion`)})*(1-${r(`t:${id}:pct`)}),2)`);
      add(`t:${id}:earn`, [`t:${id}:list`, `t:${id}:cushion`, `t:${id}:cost`], (r) => `MAX(0,${r(`t:${id}:list`)}-${r(`t:${id}:cushion`)})-${r(`t:${id}:cost`)}`);
    } else if (m[1] === "s") {
      // Wholesale: real price = list − cushion; me vs real $ = my offer − real; % of real.
      add(`s:${id}:real`, [`s:${id}:price`, `s:${id}:cushion`], (r) => `${r(`s:${id}:price`)}-${r(`s:${id}:cushion`)}`);
      add(`s:${id}:diff`, ["my_offer_price", `s:${id}:real`], (r) => `${r(`s:${id}:real`)}-${r("my_offer_price")}`);
      add(`s:${id}:diff_pct`, [`s:${id}:diff`, `s:${id}:real`], (r) => `IF(${r(`s:${id}:real`)}=0,"",${r(`s:${id}:diff`)}/${r(`s:${id}:real`)})`);
      // Reduce / raise — the screen's sentence (offerVsReal), rebuilt from the cells so it follows a price typed in Excel.
      add(`s:${id}:action`, [`s:${id}:diff`, `s:${id}:real`, "my_offer_price"], (r) => {
        const d = r(`s:${id}:diff`), re = r(`s:${id}:real`), o = r("my_offer_price");
        const pctTxt = `IF(${re}>0," ("&TEXT(ABS(${d})/${re},"0.0%")&")","")`;
        const ofMine = `IF(${o}>0," "&TEXT(ABS(${d})/${o},"0.0%"),"")`;
        return `IF(${d}<0,"Over by "&TEXT(-${d},"$0.00")&${pctTxt}&" — reduce"&${ofMine},IF(${d}>0,"Under by "&TEXT(${d},"$0.00")&${pctTxt}&" — room to raise"&${ofMine},"Same as their real price"))`;
      });
    } else {
      // Competition: sales = their list − cushion; their cost ≈ = sales × (1 − my margin estimate); they earn = sales − cost.
      add(`c:${id}:sales`, [`c:${id}:price`, `c:${id}:cushion`], (r) => `${r(`c:${id}:price`)}-${r(`c:${id}:cushion`)}`);
      add(`c:${id}:cost`, [`c:${id}:sales`, `c:${id}:margin`], (r) => `ROUND(${r(`c:${id}:sales`)}*(1-${r(`c:${id}:margin`)}),2)`);
      add(`c:${id}:earn`, [`c:${id}:sales`, `c:${id}:cost`], (r) => `${r(`c:${id}:sales`)}-${r(`c:${id}:cost`)}`);
    }
  }
  // Mine: my offer against the lowest competitor, my offer margin, my profit at X%, and the raise / lower sentences.
  const action = (gap: string, same: string) => `IF(${gap}>0,"Under by "&TEXT(${gap},"$0.00")&" — can raise",IF(${gap}<0,"Over by "&TEXT(-(${gap}),"$0.00")&" — lower to compete","${same}"))`;
  add("offer_vs_low", ["low_sell", "my_offer_price"], (r) => `${r("low_sell")}-${r("my_offer_price")}`);
  add("offer_action", ["offer_vs_low"], (r) => action(r("offer_vs_low"), "Same as lowest competitor"));
  // Margin / markup on my list price: 0 until the cost is there (owner 2026-11-15), as on screen.
  const marg = (cost: string) => (r: (k: string) => string) => `IF(OR(${r("my_offer_price")}="",${r("my_offer_price")}=0),"",IF(${r(cost)}="",0,(${r("my_offer_price")}-${r(cost)})/${r("my_offer_price")}))`;
  const mark = (cost: string) => (r: (k: string) => string) => `IF(${r("my_offer_price")}="","",IF(OR(${r(cost)}="",${r(cost)}=0),0,(${r("my_offer_price")}-${r(cost)})/${r(cost)}))`;
  add("offer_margin_pct", ["my_offer_price", "my_last_cost"], marg("my_last_cost"));
  add("offer_markup_pct", ["my_offer_price", "my_last_cost"], mark("my_last_cost"));
  add("offer_margin_avg_pct", ["my_offer_price", "my_avg_cost"], marg("my_avg_cost"));
  add("offer_markup_avg_pct", ["my_offer_price", "my_avg_cost"], mark("my_avg_cost"));
  add("offer_profit", ["my_offer_price", "my_last_cost"], (r) => `IF(OR(${r("my_offer_price")}="",${r("my_last_cost")}=""),"",${r("my_offer_price")}-${r("my_last_cost")})`);
  add("buy_margin_pct", ["my_offer_price", "low_buy_price"], (r) => `IF(OR(${r("my_offer_price")}="",${r("my_offer_price")}=0,${r("low_buy_price")}=""),"",(${r("my_offer_price")}-${r("low_buy_price")})/${r("my_offer_price")})`);
  add("buy_markup_pct", ["my_offer_price", "low_buy_price"], (r) => `IF(OR(${r("my_offer_price")}="",${r("low_buy_price")}="",${r("low_buy_price")}=0),"",(${r("my_offer_price")}-${r("low_buy_price")})/${r("low_buy_price")})`);
  add("target_profit", ["target_price_margin", "landed_likely"], (r) => `${r("target_price_margin")}-${r("landed_likely")}`);
  add("target_action", ["low_sell", "target_price_margin"], (r) => action(`(${r("low_sell")}-${r("target_price_margin")})`, "Same as lowest competitor"));
  // List analysis — the owner's PERFUME_ENGINE_FORMATS.xlsx formulas, cell for cell.
  add("a:c_sales", ["a:c_list", "a:c_cushion"], (r) => `${r("a:c_list")}-${r("a:c_cushion")}`);
  add("a:esp", ["a:c_sales"], (r) => `${r("a:c_sales")}`);
  add("a:esp2", ["a:esp"], (r) => `${r("a:esp")}`);
  add("a:offer2", ["a:offer"], (r) => `${r("a:offer")}`);
  add("a:low_sales", ["a:offer", "a:esp"], (r) => `MIN(${r("a:offer")},${r("a:esp")})`);
  add("a:min_buy", ["a:esp", "a:min_margin", "a:offer"], (r) => `IF(AND(${r("a:esp")}<>"",${r("a:offer")}<>"",${r("a:esp")}<${r("a:offer")}),${r("a:esp")}*(1-${r("a:min_margin")}),"")`);
  add("a:buy_check", ["a:min_buy", "a:low_price"], (r) => `IF(${r("a:min_buy")}="","",IF(${r("a:low_price")}="","No supplier price",IF(${r("a:low_price")}<=${r("a:min_buy")},"YES","NO — "&TEXT(${r("a:low_price")}-${r("a:min_buy")},"$0.00")&" over")))`);
  add("a:margin", ["a:offer", "a:last_cost"], (r) => `IF(${r("a:offer")}=0,"",IF(${r("a:last_cost")}="",0,(${r("a:offer")}-${r("a:last_cost")})/${r("a:offer")}))`);
  add("a:markup", ["a:offer", "a:last_cost"], (r) => `IF(OR(${r("a:last_cost")}="",${r("a:last_cost")}=0),0,(${r("a:offer")}-${r("a:last_cost")})/${r("a:last_cost")})`);
  add("a:under_by", ["a:offer", "a:esp"], (r) => `MAX(${r("a:esp")}-${r("a:offer")},0)`);
  add("a:under_pct", ["a:under_by", "a:esp"], (r) => `IF(${r("a:esp")}=0,"",${r("a:under_by")}/${r("a:esp")})`);
  add("a:can_inc", ["a:under_by", "a:offer"], (r) => `IF(${r("a:offer")}=0,"",${r("a:under_by")}/${r("a:offer")})`);
  add("a:match_change", ["a:match_price", "a:offer"], (r) => `${r("a:match_price")}-${r("a:offer")}`);
  add("a:match_margin", ["a:match_price", "a:last_cost"], (r) => `IF(${r("a:match_price")}<=0,"",(${r("a:match_price")}-${r("a:last_cost")})/${r("a:match_price")})`);
  add("a:match_profit", ["a:match_price", "a:last_cost"], (r) => `${r("a:match_price")}-${r("a:last_cost")}`);
  add("a:match_margin_avg", ["a:match_price", "a:avg_cost"], (r) => `IF(${r("a:match_price")}<=0,"",(${r("a:match_price")}-${r("a:avg_cost")})/${r("a:match_price")})`);
  add("a:match_profit_avg", ["a:match_price", "a:avg_cost"], (r) => `${r("a:match_price")}-${r("a:avg_cost")}`);
  add("a:margin_avg", ["a:offer", "a:avg_cost"], (r) => `IF(${r("a:offer")}=0,"",IF(${r("a:avg_cost")}="",0,(${r("a:offer")}-${r("a:avg_cost")})/${r("a:offer")}))`);
  add("a:markup_avg", ["a:offer", "a:avg_cost"], (r) => `IF(OR(${r("a:avg_cost")}="",${r("a:avg_cost")}=0),0,(${r("a:offer")}-${r("a:avg_cost")})/${r("a:avg_cost")})`);
  add("a:new_margin", ["a:esp", "a:last_cost"], (r) => `IF(${r("a:esp")}=0,"",IF(${r("a:last_cost")}="",0,(${r("a:esp")}-${r("a:last_cost")})/${r("a:esp")}))`);
  add("a:over_by", ["a:offer", "a:esp"], (r) => `MIN(${r("a:esp")}-${r("a:offer")},0)`);
  add("a:lower_pct", ["a:over_by", "a:offer"], (r) => `IF(${r("a:offer")}=0,"",-${r("a:over_by")}/${r("a:offer")})`);
  return out;
}

/** One sheet of the view's visible columns, values as real numbers, plus a "How computed" sheet; landed cost,
 *  margin and markup are live Excel formulas so anyone can audit them in Excel. */
/** The columns a set of shown columns needs so every computed one stays a live formula: each formula's inputs,
 *  then their inputs, kept in the grid's own order. Owner 2026-11-14 18:37 CT: "export to excel in the same format
 *  … with the formula in case i need to change anything" — the screen's columns showed computed numbers whose
 *  inputs were hidden, so they exported as plain numbers. */
export function exportColumnsWithInputs(shown: readonly GridCol[], all: readonly GridCol[]): { cols: GridCol[]; added: Set<string> } {
  const want = new Set(shown.map((c) => c.key));
  const forms = exportFormulas(all);
  for (let changed = true; changed;) {
    changed = false;
    for (const f of forms) if (want.has(f.target)) for (const d of f.deps) if (!want.has(d)) { want.add(d); changed = true; }
    for (const [t, deps] of [["landed_likely", ["best_price", "cushion", "freight"]], ["margin", ["low_sell", "landed_likely"]], ["markup", ["low_sell", "landed_likely"]], ["profit", ["low_sell", "landed_likely"]]] as const) {
      if (want.has(t)) for (const d of deps) if (!want.has(d) && all.some((c) => c.key === d)) { want.add(d); changed = true; }
    }
  }
  const shownKeys = new Set(shown.map((c) => c.key));
  const added = new Set([...want].filter((k) => !shownKeys.has(k)));
  // Shown columns first, in the screen's order; the inputs the formulas need after them, in the grid's order.
  return { cols: [...shown, ...all.filter((c) => added.has(c.key))], added };
}

const LOW_FILL = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFDCEFE3" } };
/** The per-vendor columns that compare like with like: every vendor's "List price" (v:*:price), every competitor's "Real
 *  price" (s:*:real) … — one family per (prefix, field), only families with 2+ vendors. Returns column indexes. */
export function priceFamilies(keys: readonly string[], isMoney: (i: number) => boolean): number[][] {
  const fam = new Map<string, number[]>();
  keys.forEach((k, i) => {
    const m = /^([vtsc]):[^:]+:([a-z_]+)$/.exec(k);
    if (!m || !isMoney(i) || /diff|earn|cushion|cush|margin/.test(m[2]!)) return;
    const f = `${m[1]}:${m[2]}`;
    (fam.get(f) ?? fam.set(f, []).get(f)!).push(i);
  });
  return [...fam.values()].filter((x) => x.length >= 2);
}
/** Owner 2026-11-19 08:29 CT: "I NEED IT TO EXPORT WITH THE UPC CODES." Every Excel export carries the item's UPCs (all of
 *  them, one cell) and my own SKU / reference from my list, right after the item columns, whatever the screen shows. */
export function withUpcColumns(cols: GridCol[]): GridCol[] {
  const rest = cols.filter((c) => c.key !== "upc" && c.key !== "upcs" && c.key !== "my_sku");
  let at = 0;
  rest.forEach((c, i) => { if ((c.group || "Item") === "Item") at = i + 1; });
  const add: GridCol[] = [{ key: "upcs", label: "UPC", group: "Item", kind: "text" }, { key: "my_sku", label: "My SKU / ref", group: "Item", kind: "text" }];
  return [...rest.slice(0, at), ...add, ...rest.slice(at)];
}

/** Vendor column groups (v:<id>:…, t:<id>:…, s:<id>:…) with no value on any exported row are left out of the Excel
 *  (owner 2026-11-19 08:14 CT, Trading · sell to my vendors: "just those that do not have price, remove in the export").
 *  Item, mine and analysis columns always stay. */
export function dropEmptyVendorColumns(cols: GridCol[], rows: GridRow[]): GridCol[] {
  const groupKey = (k: string) => { const m = /^([vts]):([^:]+):/.exec(k); return m ? `${m[1]}:${m[2]}` : null; };
  const filled = new Set<string>();
  for (const c of cols) {
    const g = groupKey(c.key);
    if (!g || filled.has(g)) continue;
    if (rows.some((r) => r[c.key] != null && r[c.key] !== "")) filled.add(g);
  }
  return cols.filter((c) => { const g = groupKey(c.key); return !g || filled.has(g); });
}

export async function exportWorkbook(cols0: GridCol[], rows: GridRow[], rules: DeskRules, title: string, added: ReadonlySet<string> = new Set()): Promise<Buffer> {
  const cols = dropEmptyVendorColumns(cols0, rows);
  const wb = new ExcelJS.Workbook();
  wb.creator = "TIO Perfumes price desk";
  const ws = wb.addWorksheet(title.slice(0, 31));
  // The owner's format (PERFUME_ENGINE_FORMATS.xlsx): row 1 the group over its columns, row 2 the column names.
  const groupOf = (c: GridCol) => (added.has(c.key) ? "FORMULA INPUTS" : `${(c.group || "ITEM").toUpperCase()}${c.sub ? ` · ${c.sub}` : ""}`);
  ws.addRow(cols.map(groupOf));
  ws.addRow(cols.map((c) => c.label));
  for (let i = 0; i < cols.length;) {
    let j = i;
    while (j + 1 < cols.length && groupOf(cols[j + 1]!) === groupOf(cols[i]!)) j++;
    if (j > i) ws.mergeCells(1, i + 1, 1, j + 1);
    ws.getCell(1, i + 1).alignment = { horizontal: "center" };
    i = j + 1;
  }
  ws.getRow(1).font = { bold: true };
  ws.getRow(2).font = { bold: true };
  const lowFamilies = priceFamilies(cols.map((c) => c.key), (i) => cols[i]!.kind === "money");
  ws.views = [{ state: "frozen", ySplit: 2 }];
  const idx = (k: string) => cols.findIndex((c) => c.key === k);
  const L = (i: number) => ws.getColumn(i + 1).letter;
  rows.forEach((r, n) => {
    const excelRow = n + 3;
    const values = cols.map((c) => {
      const v = r[c.key];
      if (v == null) return null;
      // Link-to candidates are a list on screen; in Excel they are their labels, one cell.
      if (Array.isArray(v)) return v.map((x) => (x && typeof x === "object" && "label" in x ? String((x as { label: unknown }).label) : String(x))).join("; ") || null;
      if (typeof v === "object") return JSON.stringify(v);
      if (c.kind === "money") return Number(v) / 100;
      if (c.kind === "pct") return Number(v) / 100;
      return v;
    });
    const row = ws.addRow(values);
    // Owner 2026-11-16 16:31 CT: "if on any item there is a lowest item should also be colored in and if many have the same
    // price, then those have the same colors." Per family of vendor columns (every vendor's list price, every vendor's
    // real price …) the lowest is shaded, every tie the same shade.
    for (const fam of lowFamilies) {
      let min: number | null = null;
      for (const i of fam) { const v = values[i]; if (typeof v === "number" && (min == null || v < min)) min = v; }
      if (min == null) continue;
      for (const i of fam) if (values[i] === min) { const cell = row.getCell(i + 1); cell.fill = LOW_FILL; cell.font = { bold: true, color: { argb: "FF14532D" } }; }
    }
    // Live formulas: Est. cost (best supplier) = vendor price − cushion + freight; margin and markup from it.
    const p = idx("best_price"), cu = idx("cushion"), fr = idx("freight"), lk = idx("landed_likely"), lo = idx("low_sell"), mg = idx("margin"), mk = idx("markup"), pf = idx("profit");
    if (p >= 0 && cu >= 0 && fr >= 0 && lk >= 0 && r.best_price != null) {
      row.getCell(lk + 1).value = { formula: `${L(p)}${excelRow}-${L(cu)}${excelRow}+${L(fr)}${excelRow}`, result: Number(r.landed_likely) / 100 };
      if (lo >= 0 && r.low_sell != null) {
        if (pf >= 0) row.getCell(pf + 1).value = { formula: `${L(lo)}${excelRow}-${L(lk)}${excelRow}`, result: Number(r.profit) / 100 };
        if (mg >= 0) row.getCell(mg + 1).value = { formula: `(${L(lo)}${excelRow}-${L(lk)}${excelRow})/${L(lo)}${excelRow}`, result: Number(r.margin) / 100 };
        if (mk >= 0) row.getCell(mk + 1).value = { formula: `(${L(lo)}${excelRow}-${L(lk)}${excelRow})/${L(lk)}${excelRow}`, result: Number(r.markup) / 100 };
      }
    }
    // Every other computed column is a live formula too (owner 2026-11-14: "exported to excel, with formulas").
    for (const f of exportFormulas(cols)) {
      const t = idx(f.target);
      // min purchase / its check are formulas on EVERY row with an offer and an Esperanza price, blank when I am the
      // cheaper one — so changing a price or the margin in Excel brings them in and out (owner 19:03 CT).
      const always = f.target === "a:min_buy" || f.target === "a:buy_check";
      // Margin / Markup / New Margin need LAST COST, which no upload fills yet: the formula is written on every row with
      // an offer (or Esperanza) price and reads blank until a cost is typed (owner's engine: =(O3-J3)/O3 on every row).
      const costLed = f.target === "a:margin" || f.target === "a:markup" || f.target === "a:new_margin" || f.target === "a:margin_avg" || f.target === "a:markup_avg";
      if (t < 0 || (r[f.target] == null && !always && !costLed) || f.deps.some((k) => r[k] == null && !(always && (k === "a:min_buy" || k === "a:low_price")) && !(costLed && (k === "a:last_cost" || k === "a:avg_cost")))) continue;
      const ref = (k: string) => `${L(idx(k))}${excelRow}`;
      const kind = cols[t]!.kind;
      // R111 RUN3: null money/pct formula values use result:0 (not "") so ExcelJS writes <v>0</v> and
      // openpyxl data_only reads 0.0 instead of None. Same pattern as R110.1 for a:margin/a:markup.
      const result = r[f.target] == null ? (kind === "money" || kind === "pct" ? 0 : "") : kind === "money" || kind === "pct" ? Number(r[f.target]) / 100 : r[f.target];
      row.getCell(t + 1).value = { formula: f.build(ref), result: result as number };
    }
  });
  cols.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.kind === "money") col.numFmt = '"$"#,##0.00';
    if (c.kind === "pct") col.numFmt = "0.0%";
    col.width = c.key === "name" ? 40 : c.kind === "text" ? 18 : 13;
  });
  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: cols.length } };
  paintGridLikeTheDesk(ws, cols, rows);
  const how = wb.addWorksheet("How computed");
  for (const line of [
    ["Est. cost (best supplier)", "An estimate, not my cost: cheapest supplier price − low cushion + high freight (the safe number: the smaller discount and the larger freight)"],
    ["My actual cost (last purchase)", "What I really paid — from my inventory file (TIO · My inventory). Blank until that file is uploaded; never a supplier price"],
    ["Purchase · Cushion", "List price − the cushion that vendor gives (its own, else the rule's low cushion)"],
    ["Competition · Their sales price", "Their list price − the cushion tier ($10 and under: $0.25, over $10: $0.50, over $30: $1.00 — set in Rules)"],
    ["Competition · Their cost ≈", "Their sales price × (1 − the margin I estimate they earn) — typed on the grid, else the competitor's own %, else Rules"],
    ["Competition · They earn ≈", "Their sales price − Their cost ≈"],
    ["Trading · They earn ≈", "(Their list price − their cushion) − Sell to them ≈ — what that supplier makes on it"],
    ["Trading · Sell to them ≈", "(Their list price − their cushion) × (1 − the % they earn) — about what that supplier pays, so the most I can sell to them at"],
    ["Mine · My price beats their cost at", "Suppliers whose cost is at or above my price at X% — my offer is good enough for them"],
    ["Mine · Raise / lower", "Lowest competitor − my price at X%: positive = room to raise, negative = lower to compete"],
    ["Sell at X% margin", "Est. cost ÷ (1 − X%) — X is the margin typed on the grid"],
    ["Sell at X% markup", "Est. cost × (1 + X%)"],
    ["Profit at X% margin", "Sell at X% margin − est. cost"],
    ["Most I can pay for X%", "Lowest Laredo list price × (1 − X%) — buy at or under this to still earn X% at Laredo's low price"],
    ["Laredo low − my X% price", "Positive = my X% price is under the lowest Laredo price"],
    ["Closed numbers", rules.round_step === "1" ? "Exact to the cent — no price is rounded" : `Every computed price rounds ${rules.round_dir} to ${rules.round_step === "75" ? "a price ending in .75" : `$${(Number(rules.round_step) / 100).toFixed(2)}`}`],
    ["Default cushion", `$${(rules.cushion_lo_cents / 100).toFixed(2)} – $${(rules.cushion_hi_cents / 100).toFixed(2)} (each vendor can override)`],
    ["Default freight", `$${(rules.freight_lo_cents / 100).toFixed(2)} – $${(rules.freight_hi_cents / 100).toFixed(2)} per piece`],
  ]) how.addRow(line);
  how.getColumn(1).width = 26; how.getColumn(2).width = 80;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * The workbook carries the desk's colours (owner 2026-11-15: "make sure that the prices esperanza has cheaper are also
 * colored in as in the program, and the negatives are in red … colors everything as it is in the app … always all
 * reports"). One painter for every grid export (every view), mirroring PerfumeDeskPage's cell rules:
 *  - the lower of my offer and the competitor's price (a:offer · a:esp · a:offer2 · a:esp2 = MIN(offer, esp)):
 *    green fill #DCEFE3, bold #14532D — a live conditional rule, so it follows a price typed in Excel;
 *  - every negative money / % figure: red #B91C1C (bold on money) — live rule;
 *  - % at or over 20: bold slate #334155 — live rule (the desk's strong-margin tone);
 *  - Match: matched bold green #1F8A4C, otherwise bold amber #C76A0A;
 *  - tied lowest supplier: slate fill #F1F5F9;
 *  - a heavy slate rule (#64748B) on the first column of every group (Mine, each supplier, each competitor).
 */
export function paintGridLikeTheDesk(ws: ExcelJS.Worksheet, cols: GridCol[], rows: GridRow[]): void {
  const first = 3;
  const last = Math.max(first, rows.length + 2);
  const idx = (k: string) => cols.findIndex((c) => c.key === k);
  const L = (i: number) => ws.getColumn(i + 1).letter;
  const range = (i: number) => `${L(i)}${first}:${L(i)}${last}`;
  const GREEN_FILL = { type: "pattern" as const, pattern: "solid" as const, bgColor: { argb: "FFDCEFE3" }, fgColor: { argb: "FFDCEFE3" } };
  let priority = 1;
  const off = idx("a:offer"), esp = idx("a:esp");
  for (const k of ["a:offer", "a:esp", "a:offer2", "a:esp2"]) {
    const i = idx(k);
    if (i < 0 || off < 0 || esp < 0) continue;
    const x = `${L(i)}${first}`, o = `$${L(off)}${first}`, e = `$${L(esp)}${first}`;
    ws.addConditionalFormatting({ ref: range(i), rules: [{ type: "expression", priority: priority++, formulae: [`AND(ISNUMBER(${x}),ISNUMBER(${o}),ISNUMBER(${e}),${x}=MIN(${o},${e}))`], style: { fill: GREEN_FILL, font: { bold: true, color: { argb: "FF14532D" } } } }] });
  }
  cols.forEach((c, i) => {
    if (c.kind !== "money" && c.kind !== "pct") return;
    ws.addConditionalFormatting({ ref: range(i), rules: [{ type: "cellIs", operator: "lessThan", formulae: ["0"], priority: priority++, style: { font: { bold: c.kind === "money", color: { argb: "FFB91C1C" } } } }] });
    if (c.kind === "pct") ws.addConditionalFormatting({ ref: range(i), rules: [{ type: "expression", formulae: [`AND(ISNUMBER(${L(i)}${first}),${L(i)}${first}>=0.2)`], priority: priority++, style: { font: { bold: true, color: { argb: "FF334155" } } } }] });
  });
  // Advice that says I am more expensive / must lower: bold red, as on screen (PerfumeDeskPage: /reduce|lower to
  // compete|more expensive/i) — a live rule, so a formula sentence that flips in Excel flips colour too.
  cols.forEach((c, i) => {
    if (c.kind !== "text") return;
    if (!/action$/.test(c.key) && !rows.some((r) => typeof r[c.key] === "string" && /reduce|lower to compete|more expensive/i.test(r[c.key] as string))) return;
    const x = `${L(i)}${first}`;
    ws.addConditionalFormatting({ ref: range(i), rules: [{ type: "expression", priority: priority++, formulae: [`OR(ISNUMBER(SEARCH("reduce",${x})),ISNUMBER(SEARCH("lower to compete",${x})),ISNUMBER(SEARCH("more expensive",${x})))`], style: { font: { bold: true, color: { argb: "FFB91C1C" } } } }] });
  });
  const match = idx("a:match"), best = idx("best_vendor");
  rows.forEach((r, n) => {
    const row = ws.getRow(n + first);
    if (match >= 0 && r["a:match"] != null) row.getCell(match + 1).font = { bold: true, color: { argb: r.matched === 1 ? "FF1F8A4C" : "FFC76A0A" } };
    if (best >= 0 && r.tied) row.getCell(best + 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
  });
  const seen = new Set<string>();
  cols.forEach((c, i) => {
    if (seen.has(c.group)) return;
    seen.add(c.group);
    if ((c.group || "Item") === "Item") return;
    for (let r = 1; r <= last; r++) {
      const cell = ws.getCell(r, i + 1);
      cell.border = { ...(cell.border ?? {}), left: { style: "medium", color: { argb: "FF64748B" } } };
    }
  });
  for (const r of [1, 2]) ws.getRow(r).eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF7F8FA" } }; });
}

/**
 * One vendor list as an Excel file, line for line, the description EXACTLY as the vendor wrote it, beside the BRAND
 * the engine reads (owner 2026-11-14: "keep the description as it is, but add a brand column so I can confirm the
 * brands … all this in the excel"). Each linked line carries the item it is linked to, that item's brand, a live
 * BRANDS AGREE formula, and how many OTHER vendors sell the same item with the lowest of their prices — so the owner
 * sees, on every upload, whether the list matched and whether the item is shared by 2+ vendors.
 */
export async function exportListWorkbook(c: PoolClient, listId: string): Promise<{ buf: Buffer; fileName: string } | null> {
  const head = await c.query<{ vendor: string; created_at: string }>(
    `SELECT v.name AS vendor, l.list_date::text AS created_at FROM perfume.price_lists l JOIN perfume.vendors v ON v.id = l.vendor_id WHERE l.id = $1`, [listId]);
  if (!head.rows[0]) return null;
  await loadNameBrands(c);
  const ba = await c.query<{ alias: string; brand: string }>(`SELECT alias, brand FROM perfume.brand_aliases`);
  const aliases: Record<string, string> = Object.fromEntries(ba.rows.map((r) => [r.alias, r.brand]));
  // Read the line exactly as the match index does: every item-master brand is a known spelling (addItem puts them in
  // the index's alias object), so "RAYHAAN AZUL" reads RAYHAAN here too (measured live 11-15: brand column empty).
  for (const b of (await c.query<{ brand: string }>(`SELECT DISTINCT brand FROM perfume.items WHERE merged_into_id IS NULL AND brand <> ''`)).rows) {
    if (!(b.brand in aliases)) aliases[b.brand] = b.brand;
  }
  const q = await c.query<{
    sheet: string | null; row_no: number | null; description: string; brand: string | null; upc: string | null; sku: string | null; size_text: string | null;
    price_cents: number | null; match_status: string; gender_override: string | null; item_id: string | null; display_name: string | null; item_brand: string | null;
    other_vendors: number; low_other_cents: number | null; item_upcs: string | null;
  }>(
    `SELECT r.sheet, r.row_no, r.description, r.brand, r.upc, r.sku, r.size_text, r.price_cents, r.match_status, r.gender_override, r.item_id,
            i.display_name, i.brand AS item_brand,
            COALESCE(o.n, 0)::int AS other_vendors, o.low AS low_other_cents,
            iu_agg.upcs AS item_upcs
       FROM perfume.price_list_rows r
       JOIN perfume.price_lists l ON l.id = r.list_id
       LEFT JOIN perfume.items i ON i.id = r.item_id
       LEFT JOIN LATERAL (
         SELECT count(DISTINCT l2.vendor_id) AS n, min(r2.price_cents) AS low
           FROM perfume.price_list_rows r2 JOIN perfume.price_lists l2 ON l2.id = r2.list_id AND l2.voided_at IS NULL
          WHERE r.item_id IS NOT NULL AND r2.item_id = r.item_id AND l2.vendor_id <> l.vendor_id) o ON true
       LEFT JOIN LATERAL (
         SELECT string_agg(iu.upc, ', ' ORDER BY iu.upc) AS upcs
           FROM perfume.item_upcs iu WHERE iu.item_id = r.item_id) iu_agg ON true
      WHERE r.list_id = $1
      ORDER BY r.sheet NULLS FIRST, r.row_no NULLS LAST, r.id`, [listId]);

  const wb = new ExcelJS.Workbook();
  wb.creator = "TIO Perfumes price desk";
  const ws = wb.addWorksheet("List with brand");
  const cols: Array<{ group: string; label: string; width: number }> = [
    { group: "VENDOR LINE (AS WRITTEN)", label: "Row", width: 6 },
    { group: "VENDOR LINE (AS WRITTEN)", label: "DESCRIPTION", width: 60 },
    { group: "VENDOR LINE (AS WRITTEN)", label: "UPC", width: 16 },
    { group: "VENDOR LINE (AS WRITTEN)", label: "SKU", width: 12 },
    { group: "VENDOR LINE (AS WRITTEN)", label: "PRICE", width: 10 },
    { group: "ENGINE READS", label: "BRAND", width: 24 },
    { group: "ENGINE READS", label: "MATCH", width: 11 },
    { group: "LINKED ITEM", label: "LINKED ITEM", width: 48 },
    { group: "LINKED ITEM", label: "ITEM ID", width: 38 },
    { group: "LINKED ITEM", label: "ITEM UPCS", width: 36 },
    { group: "LINKED ITEM", label: "ITEM BRAND", width: 24 },
    { group: "LINKED ITEM", label: "BRANDS AGREE", width: 13 },
    { group: "OTHER VENDORS", label: "OTHER VENDORS SELLING IT", width: 14 },
    { group: "OTHER VENDORS", label: "LOWEST OTHER PRICE", width: 12 },
    { group: "OTHER VENDORS", label: "THIS LIST CHEAPER?", width: 12 },
  ];
  ws.addRow(cols.map((x) => x.group));
  ws.addRow(cols.map((x) => x.label));
  for (let i = 0; i < cols.length;) {
    let j = i;
    while (j + 1 < cols.length && cols[j + 1]!.group === cols[i]!.group) j++;
    if (j > i) ws.mergeCells(1, i + 1, 1, j + 1);
    ws.getCell(1, i + 1).alignment = { horizontal: "center" };
    i = j + 1;
  }
  cols.forEach((x, i) => { ws.getColumn(i + 1).width = x.width; });
  ws.getRow(1).font = { bold: true };
  ws.getRow(2).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 2 }];
  const red = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFF8D7DA" } };
  const yellow = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFFF3CD" } };
  q.rows.forEach((r, n) => {
    const x = n + 3;
    const read = identify({ description: r.description, brand: r.brand, size: r.size_text, gender: r.gender_override, brandAliases: aliases }).brand;
    const itemBrand = r.item_brand ? canonicalBrand(r.item_brand, aliases) : null;
    // A line that names no brand but is linked (by UPC, SKU or the brand-free key) carries its item's brand — shown in
    // italics so the owner sees it came from the link, not from the line's own words.
    const brand = read || itemBrand || "";
    const row = ws.addRow([
      r.row_no ?? n + 1, r.description, r.upc ?? null, r.sku ?? null, r.price_cents == null ? null : r.price_cents / 100,
      brand || null, r.item_id ? "linked" : r.match_status, r.display_name ?? null,
      // RC9: live item id + all live UPCs (merge-followed) — owner can cross-check without looking up each row
      r.item_id ?? null, r.item_upcs ?? null,
      itemBrand, null,
      r.item_id ? r.other_vendors : null, r.low_other_cents == null ? null : r.low_other_cents / 100, null,
    ]);
    row.getCell(3).numFmt = "@"; // a UPC is text: leading zeros stay, no 1.2E+11
    if (r.upc) row.getCell(3).value = String(r.upc);
    row.getCell(5).numFmt = "$#,##0.00";
    row.getCell(9).numFmt = "@"; // ITEM ID: UUID as text
    row.getCell(10).numFmt = "@"; // ITEM UPCS: comma-separated text
    row.getCell(14).numFmt = "$#,##0.00";
    // Live formulas: the owner corrects a BRAND cell and the check re-reads it.
    // Col 11 = ITEM BRAND (K), Col 12 = BRANDS AGREE (L), Col 14 = LOWEST OTHER PRICE (N), Col 15 = THIS LIST CHEAPER (O)
    row.getCell(12).value = { formula: `IF(K${x}="","",IF(UPPER(TRIM(F${x}))=UPPER(TRIM(K${x})),"YES","NO"))`, result: itemBrand ? (brand === itemBrand ? "YES" : "NO") : "" };
    row.getCell(15).value = {
      formula: `IF(OR(E${x}="",N${x}=""),"",IF(E${x}<N${x},"YES",IF(E${x}=N${x},"SAME","NO")))`,
      result: r.price_cents == null || r.low_other_cents == null ? "" : r.price_cents < r.low_other_cents ? "YES" : r.price_cents === r.low_other_cents ? "SAME" : "NO",
    };
    if (!read && brand) row.getCell(6).font = { italic: true, color: { argb: "FF6B7280" } };
    if (!brand) row.getCell(6).fill = yellow;
    if (itemBrand && brand !== itemBrand) { row.getCell(6).fill = red; row.getCell(11).fill = red; row.getCell(12).fill = red; }
    if (!r.item_id) row.getCell(7).fill = yellow;
  });
  const last = q.rows.length + 2;
  ws.addConditionalFormatting({ ref: `L3:L${Math.max(3, last)}`, rules: [{ type: "containsText", operator: "containsText", text: "NO", priority: 1, style: { fill: red } }] });
  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: Math.max(2, last), column: cols.length } };
  const sum = wb.addWorksheet("Summary");
  sum.addRow(["Vendor", head.rows[0].vendor]);
  sum.addRow(["Lines", { formula: `COUNTA('List with brand'!B3:B${Math.max(3, last)})` }]);
  sum.addRow(["Linked", { formula: `COUNTIF('List with brand'!G3:G${Math.max(3, last)},"linked")` }]);
  sum.addRow(["In review", { formula: `COUNTIF('List with brand'!G3:G${Math.max(3, last)},"review")` }]);
  sum.addRow(["Unmatched", { formula: `COUNTIF('List with brand'!G3:G${Math.max(3, last)},"unmatched")` }]);
  sum.addRow(["No brand read", { formula: `COUNTBLANK('List with brand'!F3:F${Math.max(3, last)})` }]);
  sum.addRow(["Brands disagree", { formula: `COUNTIF('List with brand'!L3:L${Math.max(3, last)},"NO")` }]);
  sum.addRow(["Linked items sold by 1+ other vendor", { formula: `COUNTIF('List with brand'!M3:M${Math.max(3, last)},">=1")` }]);
  sum.addRow(["Linked items sold by 2+ other vendors", { formula: `COUNTIF('List with brand'!M3:M${Math.max(3, last)},">=2")` }]);
  sum.addRow(["This list cheaper than every other vendor", { formula: `COUNTIF('List with brand'!O3:O${Math.max(3, last)},"YES")` }]);
  sum.getColumn(1).width = 42; sum.getColumn(2).width = 40; sum.getColumn(1).font = { bold: true };
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const safe = head.rows[0].vendor.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  return { buf, fileName: `${safe}-LIST-WITH-BRAND-${new Date().toISOString().slice(0, 10)}.xlsx` };
}

// ── L.49 Stranded merged-item costs ──────────────────────────────────────────
// Owner 2026-11-28 19:19 CT ("make sure brands are not duplicated") — the brand merges left the merged twin's AVERAGE COST
// (perfume.item_costs, from the owner's own cost file) on the merged item; #30144 now carries it on every new merge.
// Stock and its per-location cost (perfume.item_stock) already move with the merge (linkItemTo), so only item_costs is stranded.
// The rule (LEAD review of CC2's patch): a merged twin's cost is copied to the item that survives ONLY when the survivor has no cost
// and every merged twin of it agrees on one cost. Weighting needs the quantities each twin held when the owner's file was taken —
// not on record — so a survivor that already has a cost, or twins that disagree, are LISTED for the owner, never guessed.
// Idempotent: a survivor that has a cost is never written. Never deletes the twin's row (history). One 'edited' event per write.
export type HealCostRow = { survivor_id: string; survivor_display_name: string; survivor_cost: number | null;
  twins: Array<{ merged_id: string; display_name: string; cost: number }>; to?: number; why?: string };
export type HealStrandedResult = { dry_run: boolean; twins_with_cost: number; copy: HealCostRow[]; listed: HealCostRow[]; written: number };

export async function healStrandedMergedCosts(c: PoolClient, uid: string | null, opts: { dry_run?: boolean } = {}): Promise<HealStrandedResult> {
  const dryRun = opts.dry_run !== false;
  const rows = (await c.query<{ merged_id: string; merged_display: string; merged_cost: string; survivor_id: string; survivor_display: string; survivor_cost: string | null }>(`
    WITH RECURSIVE chain(root_id, cur_id, depth) AS (
      SELECT m.id, m.merged_into_id, 0 FROM perfume.items m JOIN perfume.item_costs mc ON mc.item_id = m.id
       WHERE m.merged_into_id IS NOT NULL AND mc.avg_cost_cents > 0
      UNION ALL
      SELECT ch.root_id, i.merged_into_id, ch.depth + 1 FROM chain ch JOIN perfume.items i ON i.id = ch.cur_id
       WHERE i.merged_into_id IS NOT NULL AND ch.depth < 20
    ),
    ends AS (SELECT DISTINCT ON (root_id) root_id, cur_id AS survivor_id FROM chain ORDER BY root_id, depth DESC)
    SELECT m.id::text AS merged_id, m.display_name AS merged_display, mc.avg_cost_cents::text AS merged_cost,
           s.id::text AS survivor_id, s.display_name AS survivor_display, sc.avg_cost_cents::text AS survivor_cost
      FROM ends e
      JOIN perfume.items m ON m.id = e.root_id
      JOIN perfume.item_costs mc ON mc.item_id = m.id
      JOIN perfume.items s ON s.id = e.survivor_id AND s.merged_into_id IS NULL
      LEFT JOIN perfume.item_costs sc ON sc.item_id = s.id
     ORDER BY s.display_name, m.display_name`)).rows;
  const by = new Map<string, HealCostRow>();
  for (const r of rows) {
    const g = by.get(r.survivor_id) ?? { survivor_id: r.survivor_id, survivor_display_name: r.survivor_display,
      survivor_cost: r.survivor_cost == null ? null : Number(r.survivor_cost), twins: [] };
    g.twins.push({ merged_id: r.merged_id, display_name: r.merged_display, cost: Number(r.merged_cost) });
    by.set(r.survivor_id, g);
  }
  const out: HealStrandedResult = { dry_run: dryRun, twins_with_cost: rows.length, copy: [], listed: [], written: 0 };
  // Owner 2026-11-28 22:53 CT "the real cost, always": a cost under MIN_COST_CENTS ($1 — the same floor every pricer uses) is a
  // placeholder, not a cost. A survivor holding only a placeholder takes its twins' real cost; a twin's placeholder is never carried.
  const real = (v: number | null) => v != null && v >= MIN_COST_CENTS;
  for (const g of by.values()) {
    const costs = [...new Set(g.twins.map((t) => t.cost).filter((x) => real(x)))];
    if (!costs.length) continue;
    if (real(g.survivor_cost)) { if (!costs.every((x) => x === g.survivor_cost)) out.listed.push({ ...g, why: "the item that stays already has its own cost" }); continue; }
    if (costs.length > 1) { out.listed.push({ ...g, why: "its merged twins carry different costs" }); continue; }
    const to = costs[0]!;
    out.copy.push({ ...g, to });
    if (dryRun) continue;
    const w = await c.query(`INSERT INTO perfume.item_costs (item_id, avg_cost_cents, updated_at) VALUES ($1::uuid, $2, now())
                              ON CONFLICT (item_id) DO UPDATE SET avg_cost_cents = EXCLUDED.avg_cost_cents, updated_at = now()
                              WHERE coalesce(perfume.item_costs.avg_cost_cents, 0) < $3`, [g.survivor_id, to, MIN_COST_CENTS]);
    if (!w.rowCount) continue;
    await c.query(`INSERT INTO perfume.item_events (item_id, kind, detail, created_by) VALUES ($1::uuid, 'edited', $2::jsonb, $3)`,
      [g.survivor_id, JSON.stringify({ field: "avg_cost_cents", from: g.survivor_cost, to, merged_from: g.twins.map((t) => t.merged_id),
        how: g.survivor_cost == null ? "carried from the merged twin (L.49)" : "placeholder cost replaced by the merged twin's real cost (owner 22:53 CT)" }), uid]);
    out.written++;
  }
  return out;
}


/** L.134 (owner 12-12-2026 10:09 CT) — re-checks every matched line of every list in use against what the line says and what
 *  today's engine picks. Read-only: it reports, it never relinks. Lines the owner confirmed are checked for size / tester / brand
 *  / price but never for "engine disagrees". */
export async function auditMatches(c: PoolClient, page: { offset: number; limit: number } = { offset: 0, limit: 1_000_000 }) {
  const ix = await loadIndex(c);
  const rows = (await c.query<{ id: string; list_id: string; file_name: string; vendor_id: string; vendor: string; vendor_kind: VendorRow["kind"];
      upc: string | null; sku: string | null; brand: string | null; description: string; size_text: string | null; gender_override: string | null;
      item_id: string; match_method: string | null; price_cents: number | null }>(
    `SELECT r.id::text, l.id::text AS list_id, l.file_name, l.vendor_id::text, coalesce(v.short_name, v.name) AS vendor, v.kind AS vendor_kind,
            r.upc, r.sku, r.brand, r.description, r.size_text, r.gender_override, r.item_id::text, r.match_method, r.price_cents
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.match_status = 'matched' AND r.item_id IS NOT NULL AND l.is_current AND l.voided_at IS NULL
      ORDER BY r.id OFFSET $1 LIMIT $2`, [page.offset, page.limit])).rows;
  const total = (await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
      WHERE r.match_status = 'matched' AND r.item_id IS NOT NULL AND l.is_current AND l.voided_at IS NULL`)).rows[0].n;
  // Prices of EVERY matched line in use (not only this page), so each line is compared with all other vendors.
  const allPrices = (await c.query<{ item_id: string; vendor_id: string; price_cents: number }>(
    `SELECT r.item_id::text, l.vendor_id::text, r.price_cents FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
       JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.match_status = 'matched' AND r.item_id IS NOT NULL AND r.price_cents > 0 AND l.is_current AND l.voided_at IS NULL
        AND v.kind NOT IN ('offer', 'inventory')`)).rows;
  const merged = new Map((await c.query<{ id: string; to: string }>(
    `SELECT id::text, merged_into_id::text AS to FROM perfume.items WHERE merged_into_id IS NOT NULL`)).rows.map((r) => [r.id, r.to]));
  const live = (id: string) => { let x = id; for (let i = 0; i < 10 && merged.has(x); i++) x = merged.get(x)!; return x; };
  const prices = new Map<string, Array<{ v: string; p: number }>>();
  for (const r of allPrices) {
    const k = live(r.item_id); if (!prices.has(k)) prices.set(k, []); prices.get(k)!.push({ v: r.vendor_id, p: r.price_cents });
  }
  const counts: Record<string, number> = {}; const byVendor: Record<string, { lines: number; flagged: number }> = {};
  const out: Array<Record<string, unknown>> = [];
  let n = 0;
  for (const r of rows) {
    if (++n % 200 === 0) await new Promise((res) => setImmediate(res));
    const own = r.vendor_kind === "offer" || r.vendor_kind === "inventory";
    const m = matchLine(ix, r.vendor_id, { upc: r.upc, sku: r.sku, description: r.description, brand: r.brand, size_text: r.size_text, gender: r.gender_override },
      { allowNewItem: false, ownList: own });
    const itemId = live(r.item_id);
    const it = ix.items.get(itemId) ?? null;
    const others = (prices.get(itemId) ?? []).filter((x) => x.v !== r.vendor_id).map((x) => x.p);
    const flags: AuditFlag[] = auditLink({ line: m.identity, storedItem: it, engineItemId: m.itemId ? live(m.itemId) : null, storedItemId: itemId,
      confirmed: r.match_method === "confirmed", priceCents: own ? null : r.price_cents, medianOthersCents: others.length >= 2 ? median(others) : null,
      description: r.description, brandAliases: ix.brandAliases });
    const bv = (byVendor[r.vendor] ??= { lines: 0, flagged: 0 }); bv.lines++;
    if (!flags.length) continue;
    bv.flagged++;
    for (const f of flags) counts[f] = (counts[f] ?? 0) + 1;
    const eng = m.itemId ? ix.items.get(live(m.itemId)) : null;
    if (out.length < 30000) out.push({ row_id: r.id, vendor: r.vendor, file: r.file_name, description: r.description, upc: r.upc, sku: r.sku,
      size_text: r.size_text, price_cents: r.price_cents, method: r.match_method, flags,
      line_reads: { brand: m.identity.brand, size_ml: m.identity.sizeMl, conc: m.identity.conc, flags: m.identity.flags },
      linked_item: it ? { id: it.id, name: it.displayName, size_ml: it.sizeMl, conc: it.conc, flags: it.flags } : { id: itemId },
      engine_item: eng ? { id: eng.id, name: eng.displayName, method: m.method } : null,
      others_median_cents: others.length >= 2 ? median(others) : null });
  }
  return { total, offset: page.offset, lines: rows.length, flagged: out.length, counts, by_vendor: byVendor, rows: out };
}
