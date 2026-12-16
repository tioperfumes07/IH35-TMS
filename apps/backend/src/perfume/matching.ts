/**
 * PERFUME-DESK — matching a vendor line to an item. Pure (no DB): the service loads the index and
 * writes the result. Order, strongest first:
 *   1. UPC already on an item                       → matched "upc"
 *   2. this vendor's SKU already linked             → matched "sku"
 *   3. this vendor's spelling already confirmed     → matched "alias"
 *   4. identical identity key (brand+name+size+type+gender+flags) → matched "key"
 *   5. brand-less line, identical loose key, exactly ONE item has it → matched "loose_key"
 *   5b. a line with NO barcode (competitor lists such as La Esperanza print none): same name words + same bottle
 *       size + same flags, the same brand when the line names one, and every type / gender the line DOES print
 *       agrees — and exactly ONE item fits → matched "name". Two or more fits (EDT and EDP both on file, a line
 *       that prints no type) → review: the engine never picks between real products.
 *   6. a line WITH a brand and a UPC or SKU from a vendor I buy from → a NEW item ("new_item")
 *   7. anything else → "review" with up to 5 suggestions. Never counted in a price until confirmed.
 * Owner rule: identified correctly or not at all — no fuzzy score ever links an item by itself.
 */
import { BUILTIN_BRAND_ALIASES, NAME_BRAND_HINTS, embeddedUpcsOf, genderHintOf, identify, looseKey, normalizeUpc, productHouseOf, type Identity } from "./normalize.js";
import { SISTER_HOUSES } from "./product-knowledge.js";
import { guessHouses, isSignatureName, nameTokens, offerKind, rawWords, sameHouse, shortFormOf, sizeOfferable, omniGender, wordScore } from "./suggest-words.js";

export type IndexItem = {
  id: string;
  brand: string;
  name: string;
  sizeMl: number | null;
  conc: string;
  gender: string;
  flags: string[];
  identityKey: string;
  looseKey: string;
  displayName: string;
  /** Recent prices (cents) from current vendor lists — used by the price guard. */
  recentPriceCents?: number[];
};

export type MatchIndex = {
  items: Map<string, IndexItem>;
  byUpc: Map<string, string>;
  /** L.158: barcodes HK prints on ONE item of its current on-hand report (owner 12-12: his HK inventory is one of his most
   *  reliable UPC sources). On these a vendor's EDT / EDP / EDC word does not refuse the barcode link. */
  hkUpcs?: Set<string>;
  byKey: Map<string, string>;
  /** The identity key with the name's spaces removed — "LOVEME AMETHYST" = "LOVE ME AMETHYST" (owner 19:03 CT: "loveme
   *  amethyst is love me amethyst, it is a typo in their list"). Item ids; one id = an exact bottle. */
  byCompact: Map<string, string[]>;
  /** Item ids per brand — suggestions are same-brand only, so they never scan the other 13,000 items. */
  byBrand: Map<string, string[]>;
  byLoose: Map<string, string[]>;
  /** `${nameWords}|${size}|${flags}` → items with that name, size and flags (any brand, type, gender). */
  byName: Map<string, string[]>;
  vendorSku: Map<string, string>;   // `${vendorId}|${sku}` → item id
  vendorText: Map<string, string>;  // `${vendorId}|${textKey}` → item id
  /** Keys of vendorText the engine remembered itself (method 'import'); the owner's confirmed words are not in it. */
  vendorTextAuto: Set<string>;
  brandAliases: Record<string, string>;
};

export type LineIn = {
  upc?: string | null;
  sku?: string | null;
  brand?: string | null;
  description: string;
  size_text?: string | null;
  gender?: string | null;
  type?: string | null;
  section?: string | null;
  /** Vendor line price in cents — used by the price guard on key/name tier matches. */
  price_cents?: number | null;
};

export type Suggestion = { item_id: string; display_name: string; score: number; why: string };
export type LineMatch = {
  identity: Identity;
  upc: string;
  textKey: string;
  itemId: string | null;
  method: "upc" | "sku" | "alias" | "key" | "loose_key" | "name" | "new_item" | null;
  status: "matched" | "review" | "unmatched";
  suggestions: Suggestion[];
};

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
/**
 * L.169 (owner 12-13-2026 16:01 CT "make sure they are correctly matched with vendors … no mistakes"; measured 12-13): a vendor's
 * "SKU" column is a product code only when it carries a digit. HAZ International's file puts its section code there — W, WT, M,
 * MT, MGS, WGS, VIALS, ACC — the same code on hundreds of lines, so one confirmed line taught "HAZ|WT" = Chloe Signature tester
 * and the next import filed Miss Dior Originale and three Parfums de Marly testers on that Chloe (18 HAZ lines on 9 wrong
 * items). A code with no digit never links a line and is never saved as a product code.
 */
export function isProductCode(sku: string | null | undefined): boolean {
  return /\d/.test(String(sku ?? "").trim());
}

export function emptyIndex(brandAliases: Record<string, string> = {}): MatchIndex {
  return { items: new Map(), byUpc: new Map(), byKey: new Map(), byCompact: new Map(), byBrand: new Map(), byLoose: new Map(), byName: new Map(), vendorSku: new Map(), vendorText: new Map(), vendorTextAuto: new Set(), brandAliases };
}

export function addItem(ix: MatchIndex, it: IndexItem) {
  ix.items.set(it.id, it);
  ix.byKey.set(it.identityKey, it.id);
  if (it.brand) { const bl = ix.byBrand.get(it.brand) ?? []; if (!bl.includes(it.id)) bl.push(it.id); ix.byBrand.set(it.brand, bl); }
  const ck = compactKey(it.identityKey);
  if (ck) { const l0 = ix.byCompact.get(ck) ?? []; if (!l0.includes(it.id)) l0.push(it.id); ix.byCompact.set(ck, l0); }
  const l = ix.byLoose.get(it.looseKey) ?? [];
  if (!l.includes(it.id)) l.push(it.id);
  ix.byLoose.set(it.looseKey, l);
  const nk = nameKeyOfIdentityKey(it.identityKey);
  if (nk) { const n = ix.byName.get(nk) ?? []; if (!n.includes(it.id)) n.push(it.id); ix.byName.set(nk, n); }
  // A spelling the built-in list already maps (NINA → NINA RICCI, ARDEN → ELIZABETH ARDEN) keeps its mapping.
  // every known brand is detectable in brand-less lines. Own-property checks + no prototype keys: a brand typed "__proto__" in a
  // vendor file must never reach Object.prototype (CodeQL js/remote-property-injection).
  if (it.brand && !UNSAFE_KEYS.has(it.brand) && !Object.hasOwn(ix.brandAliases, it.brand) && !Object.hasOwn(BUILTIN_BRAND_ALIASES, it.brand)) {
    ix.brandAliases[it.brand] = it.brand;
  }
}

/** identity key = brand|name|size|type|gender|flags[|contents]. Sets with listed contents never name-match. */
/** brand|NAMEWITHOUTSPACES|size|type|gender|flags — null for a key without brand or name. */
export function compactKey(k: string): string | null {
  const p = k.split("|");
  if (p.length < 6 || !p[0] || p[0] === "?" || !p[1]) return null;
  return [p[0], p[1].replace(/\s+/g, ""), ...p.slice(2)].join("|");
}

function nameKeyOfIdentityKey(k: string): string | null {
  const p = k.split("|");
  if (p.length !== 6 || p[2] === "?") return null;
  if (!p[1] && (!p[0] || p[0] === "?")) return null; // a brand-only item needs its brand
  return `${p[1]}|${p[2]}|${p[5]}`;
}

/** Tier 5b — see the header. Returns the ONE item that fits, else null. */
export function nameMatch(ix: MatchIndex, id: Identity): string | null {
  if (id.sizeMl == null || id.contents) return null;
  // A brand-only bottle ("ANIMALE M 3.4OZ EDT") matches only an item of that same brand with no name words.
  if (!id.nameWords.length && !id.brand) return null;
  const cands = ix.byName.get(`${id.nameWords.join(" ")}|${id.sizeMl}|${id.flags.join("+")}`) ?? [];
  const fits = cands.filter((cid) => {
    const it = ix.items.get(cid);
    if (!it) return false;
    // A line that prints its house never takes an item filed under another house — or under none (measured 12-10:
    // "PERRY ELLIS SKY 3.4oz" linked to the brandless "SKY · 100 ml · EDP · Women").
    if (id.brand && it.brand && it.brand !== id.brand) return false;
    if (!id.nameWords.length && it.brand !== id.brand) return false;
    if (id.conc && it.conc && it.conc !== id.conc) return false;
    const itGender = it.gender || genderHintOf(it.name);
    if (id.gender && itGender && itGender !== id.gender) return false;
    return true;
  });
  // An item filed with no house (old imports) is taken only when the line's OWN house has no item that is this bottle
  // (measured 12-10: "PERRY ELLIS SKY 3.4oz" took the brandless "SKY · EDP · Women" while PERRY ELLIS · PERRY ELLIS SKY
  // exists; "FACE SPF 50 MIN SUNSCREE" with vendor brand CLINI rightly takes its brandless item — no Clinique twin exists).
  if (fits.length === 1 && id.brand && !ix.items.get(fits[0]!)?.brand && sameProduct(ix, id)) return null;
  return fits.length === 1 ? fits[0] : null;
}

/** An item filed with no house whose NAME carries the house ("ANDREW H AC AMERICAN TOBACCO"). */
function houseInName(house: string, name: string): boolean {
  const n = new Set(name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean));
  const hw = house.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  return hw.length > 0 && hw.every((w) => n.has(w));
}

/** The line prints no type and no kind, and the same house + name + size also exists as a body product or a mist
 *  ("ARMAF ODYSSEY MEGA 6.7oz" at $31: ODYSSEY MEGA 200 EDP and ODYSSEY MEGA BODY 200 MIST) — the words cannot choose
 *  (owner M4: concentration classes are separate products) → Review with both offered. */
/** Owner 12-10 06:55 CT: body mists are usually under $8 for every brand. */
export const BODY_MIST_MAX_CENTS = 800;
function typeSilentTwin(ix: MatchIndex, id: Identity, pick: string): string | null {
  if (id.conc || id.flags.length || id.sizeMl == null || !id.brand) return null;
  const p = ix.items.get(pick); if (!p) return null;
  const want = nameSetOf(p.name, p.brand);
  for (const iid of ix.byBrand.get(id.brand) ?? []) {
    if (iid === pick) continue;
    const it = ix.items.get(iid);
    if (!it || it.sizeMl !== id.sizeMl || (productKind(it.flags) !== "BODY" && it.conc !== "MIST")) continue;
    const s = nameSetOf(it.name, it.brand); s.delete("BODY"); s.delete("MIST");
    if (s.size === want.size && [...s].every((w) => want.has(w))) return iid;
  }
  return null;
}
const medianAny = (p: number[] | undefined): number | null => {
  if (!p?.length) return null;
  const s = [...p].sort((a, b) => a - b); const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
/** Which of the two the line's PRICE clearly is (within 0.7–1.4× of its median, and outside 0.6–1.67× of the other), or null. */
function byPrice(ix: MatchIndex, price: number | null | undefined, a: string, b: string): string | null {
  if (!price || price <= 0) return null;
  const ma = medianAny(ix.items.get(a)?.recentPriceCents), mb = medianAny(ix.items.get(b)?.recentPriceCents);
  const near = (m: number | null) => m != null && price >= 0.7 * m && price <= 1.4 * m;
  const far = (m: number | null) => m == null || price < 0.6 * m || price > 1.67 * m;
  if (near(ma) && far(mb)) return a;
  if (near(mb) && far(ma)) return b;
  return null;
}

/** Owner M9: a line that names only the house ("BURBERRY W 3.4oz EDP") is the house's own signature bottle — the item
 *  whose name is the house again ("BURBERRY · BURBERRYS") or empty — of that size, type, gender and kind. Never a named
 *  product (BURBERRY · HER is a product, not the signature). One such item, or none. */
function signatureItem(ix: MatchIndex, id: Identity): string | null {
  if (!id.brand || id.sizeMl == null) return null;
  const bw = id.brand.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const hits: string[] = [];
  for (const iid of ix.byBrand.get(id.brand) ?? []) {
    const it = ix.items.get(iid);
    if (!it || it.sizeMl !== id.sizeMl || productKind(it.flags) !== productKind(id.flags)) continue;
    if (id.conc && it.conc && id.conc !== it.conc) continue;
    const itGender = it.gender || genderHintOf(it.name);
    if (id.gender && itGender && id.gender !== "U" && itGender !== "U" && itGender !== id.gender) continue;
    const words = it.name.toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w && !bw.includes(w));
    if (words.every((w) => bw.some((b) => w.startsWith(b) && w.length - b.length <= 1))) hits.push(iid);
  }
  return hits.length === 1 ? hits[0]! : null;
}

/** Words that never tell two bottles of one brand apart ("THE DREAMER" = "DREAMER"; a leading TT is Euro's tester mark). */
const NAME_FILLER = new Set(["THE", "TT", "EAU", "DE", "DU", "LA", "LE", "FOR", "BY", "AND", "&", "POUR", "HOMME", "FEMME", "MEN", "WOMEN", "MAN",
  "WOMAN", "HIM", "HER", "M", "W", "L", "U"]);
function nameSetOf(name: string, brand: string): Set<string> {
  const brandWords = new Set(brand.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean));
  return new Set(name.toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w && !brandWords.has(w) && !NAME_FILLER.has(w)));
}
/**
 * The same bottle under another spelling (owner 2026-11-26 17:48 CT "DO NOT PAUSE, FINISH"). Measured 23:50Z in Review:
 * "VERSACE DREAMER 100 ML EDT" vs VERSACE · THE DREAMER · 100 ml · EDT (60%), "MOSCHINO TOY YUMMY 100 ML EDP" vs TOY 2
 * YUMMY, "PALOMA PICASSO EDT SP 3.4oz (TESTER)" vs PALOMA PICASSO 100 ml EDT TESTER. One item of the same brand, the
 * same bottle size, the same kind of product (tester / set / body …), no clashing type or gender, and the same name
 * words — or one extra number ("TOY 2 YUMMY") — is that item. Two candidates = Review (the owner decides).
 */
export function sameProduct(ix: MatchIndex, id: Identity): string | null {
  if (!id.brand || id.sizeMl == null || id.contents) return null;
  const line = nameSetOf(id.nameText, id.brand);
  if (!line.size) return signatureItem(ix, id);
  const hits: string[] = [];
  for (const iid of ix.byBrand.get(id.brand) ?? []) {
    const it = ix.items.get(iid);
    if (!it || it.sizeMl !== id.sizeMl || productKind(it.flags) !== productKind(id.flags)) continue;
    if (id.conc && it.conc && id.conc !== it.conc) continue;
    const itGender = it.gender || genderHintOf(it.name);
    if (id.gender && itGender && id.gender !== "U" && itGender !== "U" && itGender !== id.gender) continue;
    const item = nameSetOf(it.name, it.brand);
    const [small, big] = line.size <= item.size ? [line, item] : [item, line];
    if (![...small].every((w) => big.has(w))) continue;
    const extra = [...big].filter((w) => !small.has(w));
    if (extra.length > 1 || (extra.length === 1 && !/^\d+$/.test(extra[0]!))) continue;
    hits.push(iid);
  }
  return hits.length === 1 ? hits[0]! : null;
}

/** The vendor's own spelling, normalized — what a confirmation remembers. */
export function textKeyOf(line: LineIn): string {
  return [line.brand ?? "", line.description, line.size_text ?? ""].join(" ").toUpperCase().replace(/\s+/g, " ").trim();
}

function trigrams(s: string): Set<string> {
  const t = `  ${s.toLowerCase()} `;
  const out = new Set<string>();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}
export function similarity(a: string, b: string): number {
  const A = trigrams(a), B = trigrams(b);
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter || 1);
}

/** The flags that make a different PRODUCT (not just a different condition such as DAMAGED / UNBOXED). */
const KIND_FLAGS = ["SET", "TESTER", "MINI", "BODY", "OIL", "VARIOUS", "REFILL"];
/** Owner M5: an UNBOXED bottle is a tester ("TESTER / TST / T / UNBOXED / W/O BOX never link to the regular item"). Items
 *  filed before 12-10 carry UNBOXED without TESTER; lines are read as TESTER since L.79.1 — both are the same kind. */
export const kindFlags = (flags: readonly string[]): readonly string[] => (flags.includes("UNBOXED") && !flags.includes("TESTER") ? [...flags, "TESTER"] : flags);
export function productKind(flags: readonly string[]): string {
  const k = kindFlags(flags);
  return KIND_FLAGS.filter((f) => k.includes(f)).join("+");
}

/** What makes a barcode-twin a DIFFERENT product: only tester and refill (sets, body sets and minis share the barcode
 *  of the same product line in the owner's lists). */
const DISTINCT_PRODUCT_FLAGS = ["TESTER", "REFILL"];

const sameWords = (a: Set<string>, b: Set<string>): boolean => a.size === b.size && [...a].every((w) => b.has(w));

/** Median of a price array; null when fewer than 3 values (guard needs at least 3 data points). */
function medianOf(prices: number[]): number | null {
  if (prices.length < 3) return null;
  const s = [...prices].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1]! + s[m]!) / 2 : s[m]!;
}

/** All items of same brand+size+kind+gender where EVERY word in the line's name set appears in the item's name set.
 *  Returns ≥2 when the line is ambiguous — the engine cannot pick for the owner (E2 / E1 owner law). */
function ambiguousCandidates(ix: MatchIndex, id: Identity): string[] {
  if (!id.brand || id.sizeMl == null || id.contents) return [];
  const line = nameSetOf(id.nameText, id.brand);
  const result: string[] = [];
  for (const iid of ix.byBrand.get(id.brand) ?? []) {
    const it = ix.items.get(iid);
    if (!it || it.sizeMl !== id.sizeMl || productKind(it.flags) !== productKind(id.flags)) continue;
    if (id.conc && it.conc && id.conc !== it.conc) continue;
    const itGender = it.gender || genderHintOf(it.name);
    if (id.gender && itGender && id.gender !== "U" && itGender !== "U" && itGender !== id.gender) continue;
    const item = nameSetOf(it.name, it.brand);
    if ([...line].every((w) => item.has(w))) result.push(iid);
  }
  return result;
}
export function distinctProductOf(flags: readonly string[]): string {
  const k = kindFlags(flags);
  return DISTINCT_PRODUCT_FLAGS.filter((f) => k.includes(f)).join("+");
}

/** Words that say nothing about WHICH fragrance it is (never enough on their own to pair two brands). */
const GENERIC_WORDS = new Set(["EDT", "EDP", "EDC", "PARFUM", "PERFUME", "COLOGNE", "SPRAY", "SP", "MEN", "WOMEN", "MAN", "WOMAN",
  "HOMME", "FEMME", "POUR", "FOR", "HIM", "HER", "THE", "DE", "LA", "LE", "OZ", "ML", "M", "W", "U", "EAU", "TOILETTE", "NEW"]);
// "PERRY ELLIS18" → PERRY ELLIS 18: a word glued to a number is two words.
const wordsOf = (s: string): string[] => s.toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").replace(/([A-Z])(\d)/g, "$1 $2").replace(/(\d)([A-Z])/g, "$1 $2").split(/\s+/).filter((w) => w.length > 1 && !GENERIC_WORDS.has(w));
const itemCache = new WeakMap<IndexItem, { full: Set<string>; words: Set<string>; stripped: string }>();
function itemFacts(it: IndexItem) {
  let f = itemCache.get(it);
  if (!f) {
    const brandWords = new Set(wordsOf(it.brand));
    // Some item names repeat their brand ("PERRY ELLIS · PERRY ELLIS18", "NARCISO R · NR VETIVER MUSC HIM").
    const stripped = wordsOf(it.name).filter((w) => !brandWords.has(w)).join(" ");
    f = { full: trigrams(`${it.brand} ${it.name}`), words: new Set(wordsOf(`${it.brand} ${it.name}`)), stripped };
    itemCache.set(it, f);
  }
  return f;
}

/** Brands read from a line that are really a product word (the line names no house): "BODY 360 DAY DREAM",
 *  "212 W 2PC SET W/BODY LOTION" read as house BODY (measured 12-09: 18 gold lines). */
const PRODUCT_WORD_BRANDS = new Set(["BODY", "MIST", "SPRAY", "SET", "TESTER", "MINI", "GIFT", "LOTION", "FRESH", "SIGNATURE", "CURVE"]);
const prefixCache = new WeakMap<MatchIndex, Map<string, Set<string>>>();
/** Houses with 5+ items whose name starts with these words (the first one or two words of the name). */
function namePrefixHouses(ix: MatchIndex, brand: string): string[] {
  let m = prefixCache.get(ix);
  if (!m) {
    const count = new Map<string, Map<string, number>>();
    for (const it of ix.items.values()) {
      const w = rawWords(it.name);
      for (const k of [w[0], w.slice(0, 2).join(" ")]) {
        if (!k || k.length < 4) continue;
        const c = count.get(k) ?? new Map<string, number>(); c.set(it.brand, (c.get(it.brand) ?? 0) + 1); count.set(k, c);
      }
    }
    m = new Map();
    for (const [k, c] of count) { const hs = [...c].filter(([b, n]) => n >= 5 && b && b !== k).map(([b]) => b); if (hs.length && hs.length <= 2) m.set(k, new Set(hs)); }
    prefixCache.set(ix, m);
  }
  return [...(m.get(rawWords(brand).join(" ")) ?? [])];
}

const pieceCount = (t: string): number | null => { const m = t.match(/\b(\d)\s*(?:PC|PCS|PZ|PZS|PZAS|PIECES?)\b/); return m ? Number(m[1]) : null; };
const PIECE: Array<[RegExp, string]> = [[/S\/?G(?:EL)?|SHOWER\s*GEL|GEL/g, " SG "], [/B\/?L(?:OTION)?|BODY\s*LOTION|BLOTION/g, " BL "],
  [/A\/?S(?:B|BALM)?|AFTER\s*SHAVE(?:\s*BALM)?/g, " AS "], [/DEO(?:DORANT)?(?:\s*STICK|\s*SPRAY)?/g, " DEO "], [/MIST|BODY\s*SPRAY/g, " MIST "],
  [/CREAM|SOUFFLE/g, " CREAM "], [/MINI|TRAVEL|POCKET|\d+\s*ML/g, " MINI "], [/BAG|POUCH/g, " BAG "]];
/** Which kinds of pieces a set text lists (SG, BL, AS, DEO, MIST, CREAM, MINI, BAG). */
function setPieces(t: string): Set<string> {
  let u = ` ${t.toUpperCase()} `;
  for (const [re, w] of PIECE) u = u.replace(re, w);
  return new Set(u.split(/[^A-Z]+/).filter((w) => ["SG", "BL", "AS", "DEO", "MIST", "CREAM", "MINI", "BAG"].includes(w)));
}
/** Rank bonus (−0.4 … +0.2) for a set item against a set line: same piece count, same kinds of pieces. */
function setLikeness(id: Identity, it: IndexItem): number {
  const lineText = `${id.nameText} ${id.contents ?? ""}`, itemText = `${it.name} ${it.identityKey.split("|")[6] ?? ""}`;
  let b = 0;
  const pa = pieceCount(lineText), pb = pieceCount(itemText);
  if (pa != null && pb != null) b += pa === pb ? 0.1 : -0.3;
  const a = setPieces(lineText), c = setPieces(itemText);
  if (a.size && c.size) { const inter = [...a].filter((x) => c.has(x)).length; b += 0.1 * (inter / Math.max(a.size, c.size)) * 2 - 0.1; }
  return b;
}

export function suggest(ix: MatchIndex, id: Identity, limit = 8): Suggestion[] {
  const lineIsSet = id.flags.includes("SET");
  const lineGender = id.gender || omniGender(id.nameText);
  // Omni (filed as "Sonia" until ROUND 179.4) writes body mists as "BODY ARI", "BODY ROME D." — the leading BODY / MIST is the KIND, not a house.
  // Same for a leading TESTER / SET / MINI ("TESTER ARI ARIANA GD", "SET URBAN ELIXIR"): the kind word was read as the house.
  const leadKind: Record<string, string> = { BODY: "BODY", MIST: "BODY", TESTER: "TESTER", SET: "SET", MINI: "MINI" };
  const lead = leadKind[id.brand] ?? (!id.brand ? leadKind[rawWords(id.nameText)[0] ?? ""] : undefined);
  const kindFlags0 = lead && !id.flags.includes(lead) ? [...id.flags, lead] : id.flags;
  const lineKind = offerKind(kindFlags0, id.conc), lineExact = productKind(kindFlags0);
  const readBrand = PRODUCT_WORD_BRANDS.has(id.brand) ? "" : id.brand;
  // Omni's H. / D. (filed as "Sonia" until 179.4) are the gender (owner M8), never a word of the name ("SET COACH H." is the men's set, not a set named H).
  const lineAll = nameTokens(id.nameText).filter((t) => !(omniGender(id.nameText) && (t === "H" || t === "D")));
  // Which houses to look in: the line's own house and the same house spelled another way (LATTAFA PRIDE, MAISON
  // ALHAMBRA, MOSHINO); a line whose house was not read — its OWN house read from its misspelled / short words
  // (BAHARARA, D.G, MT BLANC, PARIS HIL). Never a house the line does not print.
  const houses = new Map<string, { guessed: boolean; used: Set<string> }>();
  if (readBrand) for (const b of ix.byBrand.keys()) if (sameHouse(readBrand, b)) houses.set(b, { guessed: b !== readBrand, used: new Set(rawWords(readBrand)) });
  // L.91: one maker filed under two names (FRENCH AVENUE SPECTRE is FRAGRANCE WORLD · SPECTRE on the desk).
  if (readBrand) for (const b of SISTER_HOUSES[readBrand] ?? []) if (ix.byBrand.has(b) && !houses.has(b)) houses.set(b, { guessed: true, used: new Set(rawWords(readBrand)) });
  // A product line filed under its maker: the line prints the LINE ("TUBBEES DREAMY TREATS", "ARMAF VENTANA MARINE") and the
  // item master files it under the house that makes it, with the line's words leading the item's name (GRANDEUR · TUBBEES
  // DREAMY TREATS, STERLING · ARMAF VENTANA MARINE). Measured 12-10: 12 owner-approved lines never offered their item.
  // A maker counts only with 5+ items named that way (GRANDEUR: 10 TUBBEES …): JUICY COUTURE holds 4 misfiled "JIMMY CHOO
  // 3PC …" items, and a JIMMY CHOO line must never be offered a JUICY COUTURE bottle (owner 11-14 "IT MUST BE FROM SAME BRAND").
  if (readBrand) for (const b of namePrefixHouses(ix, readBrand)) if (!houses.has(b)) houses.set(b, { guessed: true, used: new Set() });
  // "XS BY PACO RABANE", "SET EROS BY VERSACE": the house printed after BY (misspelled or cut) is the line's house.
  const byAt = rawWords(`${id.brand} ${id.nameText}`).indexOf("BY");
  if (byAt >= 0) {
    const after = rawWords(`${id.brand} ${id.nameText}`).slice(byAt + 1).join(" ");
    for (const g of guessHouses(after, ix.byBrand.keys())) if (!houses.has(g.house)) houses.set(g.house, { guessed: true, used: new Set(["BY", ...g.used]) });
  }
  if (!readBrand) {
    const text = `${id.brand} ${id.nameText}`;
    // The house whose PRODUCT the line names ("CURVE CONNECT" = LIZ CLAIBORNE, owner 12-10 "RED JEANS = VERSACE").
    const ph = productHouseOf(text);
    if (ph && ix.byBrand.has(ph)) houses.set(ph, { guessed: true, used: new Set() });
    for (const g of guessHouses(text, ix.byBrand.keys())) houses.set(g.house, { guessed: true, used: new Set(g.used.flatMap((u) => [u, u.replace(/\./g, "")])) });
    // …or through a short form of the house on file ("POLO" = RALPH LAUREN, "MOS" = MOSCHINO), matched as a whole word.
    const words = new Set(rawWords(text));
    for (const [alias, house] of Object.entries({ ...NAME_BRAND_HINTS, ...BUILTIN_BRAND_ALIASES, ...ix.brandAliases })) {
      if (!house || houses.has(house) || !ix.byBrand.has(house) || alias.length < 2) continue;
      const aw = rawWords(alias); if (aw.length && aw.every((w) => words.has(w)) && aw.join("").length >= 3) houses.set(house, { guessed: true, used: new Set(aw) });
    }
  }
  type Cand = { it: IndexItem; guessed: boolean; used: Set<string> };
  const cands = new Map<string, Cand>();
  for (const [b, h] of houses) for (const iid of ix.byBrand.get(b) ?? []) { const it = ix.items.get(iid); if (it) cands.set(iid, { it, ...h }); }
  // Owner 2026-11-14 17:34 CT: "IT MUST BE FROM SAME BRAND" — no bottle of another house is ever offered, and a line
  // whose house cannot be read (not even misspelled) gets no suggestion; it is linked by search in Review.
  const scored: (Suggestion & { rank: number })[] = [];
  for (const { it, guessed, used } of cands.values()) {
    if (!sizeOfferable(id.sizeMl, it.sizeMl, lineIsSet)) continue;
    // An item filed with no gender still has the one its name says (BURBERRY BRIT HER → W, … POUR HIM → M).
    const itGender = it.gender || genderHintOf(it.name);
    // Men vs Women never; Unisex beside either is allowed. An unstated gender ranks the bottle well below.
    if (lineGender && itGender && lineGender !== "U" && itGender !== "U" && lineGender !== itGender) continue;
    // A set is never offered for a single bottle (or the reverse), nor a tester for a boxed bottle, a mini for a full
    // bottle, a body product for a fragrance (owner 2026-11-12). A set with a body lotion and a set with a mini are both sets.
    if (lineKind !== offerKind(it.flags, it.conc)) continue;
    const gFactor = lineGender && itGender ? (lineGender === itGender ? 1 : 0.85) : 0.6;
    const f = itemFacts(it);
    const houseWords = new Set([...rawWords(it.brand), ...used]);
    const hw = [...houseWords];
    const lineToks = lineAll.filter((t) => !houseWords.has(t) && !used.has(t) && !hw.some((h) => (t.length >= 4 && shortFormOf(t, h)) || (t.length === 1 && hw.length >= 2 && h[0] === t)));
    const itemToks = nameTokens(it.name).filter((t) => !houseWords.has(t));
    const tri = Math.max(similarity(id.nameText, it.name), f.stripped ? similarity(id.nameText, f.stripped) : 0);
    const ws = wordScore(lineToks, itemToks);
    // A line that names only the house ("CALVIN KLEIN M 3.4oz", "TOUS MAN", "PARIS HILTON H.") is the house's own bottle.
    // … or its name is the house word again ("BURBERRY · BURBERRYS").
    const initials = rawWords(it.brand).filter((w) => w !== "&").map((w) => w[0]).join("");
    const houseAgain = itemToks.length > 0 && itemToks.every((t) => t === initials || hw.some((h) => shortFormOf(h, t) || shortFormOf(t, h)));
    const sig = !lineToks.length && (!itemToks.length || houseAgain || isSignatureName(itemToks.join(" "))) ? 0.55 : 0;
    const houseOnly = !lineToks.length ? 0.35 : 0;
    let score = Math.max(tri, ws, sig, houseOnly);
    if (score < 0.3) continue;
    if (guessed) score = Math.min(score, 0.9) * 0.95;
    // 95 % and up is the owner's bulk-confirm line: only a suggestion with the same size (both printed), the same type and
    // the same kind may reach it (measured 12-09: "ANDY WARHOL UNION SQRE EDP50" scored 100 % on the 100 ml bottle).
    const sameSize = id.sizeMl != null && it.sizeMl != null && Math.abs(id.sizeMl - it.sizeMl) <= 0.5;
    if (!sameSize || id.conc !== it.conc || lineExact !== productKind(it.flags)) score = Math.min(score, 0.94);
    score *= gFactor;
    const why: string[] = [];
    if (!lineGender || !itGender) why.push(!lineGender && !itGender ? "GENDER NOT STATED — check" : !lineGender ? "GENDER NOT STATED on the line — check" : "GENDER NOT STATED on the item — check");
    else if (lineGender !== itGender) why.push(`gender ${lineGender} vs ${itGender}`);
    if (!id.gender && lineGender) why.push(`gender read from ${lineGender === "W" ? "D." : "H."}`);
    if (guessed) why.push(id.brand ? `house read ${id.brand} — item ${it.brand}; check` : `house not printed — read as ${it.brand}; check`);
    if (id.sizeMl != null && it.sizeMl != null && Math.abs(id.sizeMl - it.sizeMl) > 0.5) why.push(`size ${id.sizeMl} vs ${it.sizeMl} ml`);
    if (id.conc !== it.conc) why.push(`type ${id.conc || "?"} vs ${it.conc || "?"}`);
    if (id.flags.join() !== it.flags.join()) why.push(`flags ${id.flags.join("+") || "none"} vs ${it.flags.join("+") || "none"}`);
    if (!id.brand) why.push("line has no brand");
    // Owner M1: a line with no size is the standard large bottle (100 / 105 / 90 ml) — it ranks first.
    const standard = id.sizeMl == null && !lineIsSet && it.sizeMl != null && [90, 100, 105].includes(Math.round(it.sizeMl)) ? 0.04 : 0;
    // L.92: a gift set is told apart by its piece count and its pieces ("3PC SET (3.3+3.0SG+7.5ML)" is not the 2PC set).
    const setBonus = lineIsSet ? setLikeness(id, it) : 0;
    const rank = score + standard + setBonus + (lineExact === productKind(it.flags) ? 0.03 : 0) + (id.sizeMl != null && it.sizeMl != null && Math.abs(id.sizeMl - it.sizeMl) <= 0.5 ? 0.03 : 0) + (id.conc && id.conc === it.conc ? 0.02 : 0);
    scored.push({ item_id: it.id, display_name: it.displayName, score: Math.round(score * 100) / 100, why: why.join("; ") || "name differs", rank });
  }
  return scored.sort((a, b) => b.rank - a.rank).slice(0, limit).map(({ rank: _r, ...s }) => s);
}

/**
 * L.107.1 — returns true when the line's known facts contradict the UPC-linked item and the link should be
 * refused (sent to Review) instead of auto-accepted. Only fires when there is NO kind clash already.
 * Four cases: (1) size >12% apart and the line is NOT a set, (2) tester on one side only (defence-in-depth
 * beyond the kind-clash gate), (3) concentration EDT↔EDP, (4) brand: both sides name a brand, neither is
 * the other's brand, and the brand was not read from the product name only (brandFrom="product").
 */
const brandWords = (t: string) => new Set(t.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !["THE", "AND", "PARIS", "PARFUMS", "PERFUMES", "FRAGRANCES", "LONDON", "NEW", "YORK"].includes(w)));
/** L.140 — true when either side names the other's brand (shared brand word, line brand inside the item's name, or the
 *  item's brand inside the line's own words). Exported for the guard. */
export function brandNamedEitherSide(lineBrand: string, itemBrand: string, line: Pick<Identity, "nameText">, item: Pick<IndexItem, "name" | "displayName">): boolean {
  const lb = brandWords(lineBrand), ib = brandWords(itemBrand);
  if ([...lb].some((w) => ib.has(w))) return true;
  const itemText = brandWords(`${item.displayName ?? ""} ${item.name ?? ""}`);
  if (lb.size && [...lb].every((w) => itemText.has(w))) return true;
  const lineText = brandWords(line.nameText ?? "");
  if (ib.size && [...ib].every((w) => lineText.has(w))) return true;
  return false;
}

function upcContradiction(line: Identity, item: IndexItem, ix: MatchIndex, upc = ""): boolean {
  // (1) Size >12% and not a set line (a set line may differ from each piece; we do not refuse those).
  // On a barcode HK itself prints on exactly one item the barcode is the bottle's identity: the vendor's rounding of a vial
  // (MTZ 12-15 "VIAL VERSACE YELLOW DIAMOND 1ML" vs HK's 1.2 ml) and the vendor's parent-company brand (MTZ "AROMATIC ELIXIR"
  // under ESTEE LAUDER vs HK's CLINIQUE) are the vendor's words, not another product. Tester and >0.5 ml size still refuse.
  const hk = !!(upc && ix.hkUpcs?.has(upc));
  const isSetLine = line.flags.includes("SET");
  if (!isSetLine && line.sizeMl != null && item.sizeMl != null && line.sizeMl > 0 && item.sizeMl > 0) {
    const diff = Math.abs(line.sizeMl - item.sizeMl);
    if (diff / Math.max(line.sizeMl, item.sizeMl) > 0.12 && !(hk && diff <= 0.5)) return true;
  }
  // (2) Tester on exactly one side (the kind-clash gate catches TESTER in distinctProductOf, but covers the
  // item side too — a plain-bottle item linked to a tester line).
  const lineTester = line.flags.includes("TESTER");
  const itemTester = item.flags.includes("TESTER");
  if (lineTester !== itemTester) return true;
  // (3) Concentration: EDT vs EDP (and other known pairs). Both sides must name a type for this check.
  // Not on a barcode HK itself prints on this item: there the vendor's type word is the vendor's mistake (measured 12-15:
  // MOD / United "CLINIQUE HAPPY … EDT" vs HK's EDC, "BLUE GRASS 3.4 EDT" vs HK's EDP went to Review on every new list).
  const knownConc = (c: string) => c && c !== "UNK" && c !== "?" && c !== "PARFUM";
  if (!hk && knownConc(line.conc) && knownConc(item.conc) && line.conc !== item.conc) {
    const CONC_CLASHES = new Set([`EDT|EDP`, `EDP|EDT`, `EDT|EDC`, `EDC|EDT`, `EDP|EDC`, `EDC|EDP`]);
    if (CONC_CLASHES.has(`${line.conc}|${item.conc}`)) return true;
  }
  // (4) Brand: both sides name a brand, they differ, and neither is an alias of the other.
  if (!hk && line.brand && line.brandFrom !== "product" && item.brand) {
    const normalize = (b: string) => (ix.brandAliases[b.toUpperCase()] ?? b).toUpperCase();
    const lb = normalize(line.brand);
    const ib = normalize(item.brand);
    // L.140 (lead 12-12-2026, measured): "differs" alone refused good links — a house and its line (LATTAFA item named
    // MAISON ALHAMBRA …, STERLING item named ARMAF …), DUNHILL vs ALFRED DUNHILL. Post-fix audit: 1,830 brand flags, only 15
    // where neither side names the other's brand. Refuse only those: no shared brand word, the line's brand is not in the
    // item's name, and the item's brand is not in the line's words.
    if (lb !== ib && !brandNamedEitherSide(lb, ib, line, item)) return true;
  }
  return false;
}

export function matchLine(ix: MatchIndex, vendorId: string, line: LineIn, opts: { allowNewItem: boolean; ownList?: boolean }): LineMatch {
  const identity = identify({
    description: line.description, brand: line.brand, size: line.size_text, gender: line.gender, type: line.type,
    section: line.section, brandAliases: ix.brandAliases,
  });
  // L.122: no UPC column → the barcode printed in the description is the UPC (step 1 then finds the item that owns it).
  const upc = normalizeUpc(line.upc) || (embeddedUpcsOf(line.description)[0] ?? "");
  const textKey = textKeyOf(line);
  const done = (itemId: string, method: LineMatch["method"]): LineMatch => ({ identity, upc, textKey, itemId, method, status: "matched", suggestions: [] });

  // (a) AMBIGUITY GUARD (L.79.2): key/loose_key/name tiers link only when ONE candidate fits.
  // Two items of same brand+size+gender that both contain the line's name words → REVIEW, both offered.
  // (b) PRICE GUARD (L.79.2): an auto link whose price is <50% or >200% of the item's median current
  // price (≥3 prices on current lists) → REVIEW.
  const checkGuards = (matchedId: string, tier: "key" | "loose_key" | "name"): LineMatch => {
    // An item whose name words ARE the line's name words is the line's item ("212 M 3.4oz EDT" = CAROLINA HERRERA · 212,
    // not also 212 VIP / 212 HEROES, which only CONTAIN the word). Measured 12-10 05:50 CT: the containment-only rule sent
    // 533 owner-approved lines from RIGHT to Review (gold replay 1,551 → 1,018). A one-letter "variant" is not a reason to
    // doubt: the item master holds hundreds of names with a stray letter from old imports ("THE ONE Z", "FREE T").
    const lineSet = nameSetOf(identity.nameText, identity.brand);
    const matchedIt = ix.items.get(matchedId);
    const exact = matchedIt ? sameWords(nameSetOf(matchedIt.name, matchedIt.brand), lineSet) || (lineSet.size === 0 && signatureItem(ix, identity) === matchedId) : false;
    const ambig = exact ? [matchedId] : ambiguousCandidates(ix, identity);
    if (ambig.length > 1) {
      const ambigSugs: Suggestion[] = ambig
        .map((cid) => ix.items.get(cid)).filter((it): it is IndexItem => it != null)
        .map((it) => ({ item_id: it.id, display_name: it.displayName, score: 0.95, why: "ambiguous — name matches multiple items; check" }));
      const other = suggest(ix, identity).filter((s) => !ambig.includes(s.item_id));
      return { identity, upc, textKey, itemId: null, method: null, status: "review", suggestions: [...ambigSugs, ...other].slice(0, 5) };
    }
    if (line.price_cents != null && line.price_cents > 0) {
      const it = ix.items.get(matchedId);
      const median = it ? medianOf(it.recentPriceCents ?? []) : null;
      if (median !== null && (line.price_cents < median * 0.5 || line.price_cents > median * 2.0)) {
        return { identity, upc, textKey, itemId: null, method: null, status: "review", suggestions: suggest(ix, identity) };
      }
    }
    return done(matchedId, tier);
  };

  // A barcode links the line to its item — unless the line itself says it is another KIND of product than that item
  // (REFILL / TESTER / SET / MINI …). Measured 11-14: "AZZ WTD EDT SP100ML REFILL /MAD" rode UPC 3351500016617 onto
  // "AZZARO WANTED 100 ml EDT" because another vendor's plain line had carried that barcode there first. The owner
  // decides those in Review; the barcode alone never does.
  // Owner 2026-11-26 15:56 CT: "if descriptions vary but are upc the same, then it is same. just description changed" —
  // the barcode links through SET / BODY / MINI / OIL wording ("ED HARDY EDP SP 3.4OZ + 6.8OZ B/L" = "ED HARDY 2 PC SET
  // WOMAN BODY SET"). Only a TESTER or a REFILL is another product on the same barcode (their own price — owner
  // 2026-11-20 21:58 CT tester cost; 11-14 AZZARO WANTED REFILL): those still go to Review with the item first.
  const upcItem = upc ? ix.byUpc.get(upc) : undefined;
  const upcKindClash = Boolean(upcItem && ix.items.get(upcItem) && distinctProductOf(ix.items.get(upcItem)!.flags) !== distinctProductOf(identity.flags));
  // L.107.1 — contradict check: a UPC link is REFUSED when the line and the item disagree on a fact that
  // identifies a DIFFERENT product. The owner resolves it in Review; the UPC item is offered first.
  // Rules (spec 12-12-2026): size >12% difference (not a set line), tester mismatch (already in kindClash
  // for TESTER|REFILL, but cover the item side too), EDT↔EDP, brand neither side names.
  const upcContradicts = !upcKindClash && upcItem ? upcContradiction(identity, ix.items.get(upcItem)!, ix, upc) : false;
  if (upcItem && !upcKindClash && !upcContradicts) return done(upcItem, "upc");
  if (upcItem && !upcKindClash && upcContradicts) {
    const upcIt = ix.items.get(upcItem)!;
    const first: Suggestion = { item_id: upcIt.id, display_name: upcIt.displayName, score: 0.9, why: "upc_contradicts — confirm or pick another" };
    return { identity, upc, textKey, itemId: null, method: null, status: "review", suggestions: [first, ...suggest(ix, identity).filter((s) => s.item_id !== upcIt.id)].slice(0, 5) };
  }
  const sku = isProductCode(line.sku) ? String(line.sku).trim() : "";
  // A SKU this vendor's earlier list linked links again — unless the line says it is another KIND of product than that
  // item (a TESTER line on a regular bottle): owner 2026-11-20 21:58 CT, HK "(MT)" testers had been linked to the
  // regular bottle and their $0 cost showed as its last cost. Same rule as the barcode above.
  const skuItem = sku ? ix.vendorSku.get(`${vendorId}|${sku}`) : undefined;
  // A body mist is a BODY product whether its file says so with the flag or only with the type MIST (L.93).
  const kindOfItem = (it: IndexItem) => productKind(it.conc === "MIST" && !it.flags.includes("BODY") ? [...it.flags, "BODY"] : it.flags);
  const kindOfLine = productKind(identity.conc === "MIST" && !identity.flags.includes("BODY") ? [...identity.flags, "BODY"] : identity.flags);
  const skuKindClash = Boolean(skuItem && ix.items.get(skuItem) && kindOfItem(ix.items.get(skuItem)!) !== kindOfLine);
  if (skuItem && !skuKindClash) return done(skuItem, "sku");
  // The vendor's own words, linked before (owner 2026-11-26 19:12 CT: "save all the descriptions from different vendors linked
  // to ours … so any will match automatically"). Words the owner confirmed always link; words the engine remembered link
  // unless the line is another KIND of product than that item (same rule as the SKU above).
  const tk = `${vendorId}|${textKey}`;
  const textItem = ix.vendorText.get(tk);
  const textKindClash = Boolean(textItem && ix.vendorTextAuto.has(tk) && ix.items.get(textItem) && kindOfItem(ix.items.get(textItem)!) !== kindOfLine);
  if (textItem && !textKindClash) return done(textItem, "alias");
  // A line whose name is empty after cleaning ("DIOR HOMME COLOGNE" → brand + type only) never links by key.
  const named = identity.nameWords.length > 0;
  if (named && identity.brand && ix.byKey.has(identity.key)) return checkGuards(ix.byKey.get(identity.key)!, "key");
  // Same bottle, the name only spaced differently ("LOVEME" / "LOVE ME"): exactly one item → linked.
  if (named && identity.brand) {
    const ck = compactKey(identity.key);
    const cc = ck ? ix.byCompact.get(ck) ?? [] : [];
    if (cc.length === 1) return checkGuards(cc[0]!, "key");
  }
  // A brand-less line that carries its OWN barcode (one no known item has) is a different product until the owner
  // says otherwise (measured 11-14: PPW "M-SP KING" UPC 819929011994 $2.95 was glued to BHARARA KING by name).
  if (named && !identity.brand && !upc) {
    const c = ix.byLoose.get(looseKey(identity)) ?? [];
    if (c.length === 1) return checkGuards(c[0], "loose_key");
  }
  // A line silent on its type whose name + size is both a fragrance and a body mist: its price decides, or Review.
  const typeChoice = (pick: string): string | null => {
    const twin = typeSilentTwin(ix, identity, pick);
    if (!twin) return pick;
    // Owner 12-10 06:55 CT: "at that price is regular goods — body mists are usually under 8 dollars for all brands".
    // When the two bottles' own prices do not tell, a line at $8 or more is the fragrance, never the body mist.
    return byPrice(ix, line.price_cents, pick, twin) ?? (line.price_cents != null && line.price_cents >= BODY_MIST_MAX_CENTS ? pick : null);
  };
  if (!upc && (named || identity.brand)) { const n0 = nameMatch(ix, identity); const n = n0 ? typeChoice(n0) : null; if (n) return checkGuards(n, "name"); }
  // A barcode no item carries is a new bottle (5b): the same-spelling rule is for lines without one.
  if (!upc) { const sp0 = sameProduct(ix, identity); const sp = sp0 ? typeChoice(sp0) : null; if (sp) return checkGuards(sp, "name"); }
  // A brand-only bottle ("4711 3.4 EDC U") is a strong identity only when the vendor also gives its barcode.
  // With its barcode a line is a strong identity even when the vendor prints no known brand (Lux America
  // "AL HAMBRA ANARCH 100ML EDP"); without a barcode it needs brand + name + size.
  // A non-fragrance item (blotter, bag, cosmetic) has no bottle size; with its barcode it is still an item.
  const sizeOk = identity.sizeMl != null || (upc !== "" && (identity.flags.includes("VARIOUS") || identity.flags.includes("BODY")));
  // A house read from the product name only (owner 12-10: "RED JEANS" = VERSACE) finds the item and its suggestions, but
  // never makes a NEW item by itself: a product filed under a wrong house once would file every new bottle there too.
  const strongIdentity = sizeOk && ((identity.brand !== "" && identity.brandFrom !== "product") || upc !== "") && (identity.nameWords.length > 0 || upc !== "");
  if (upcKindClash) {
    // Owner 2026-11-15 20:10 CT ("if they have the upc in common or what?"): the item that already carries this barcode
    // is the FIRST suggestion, said plainly — measured 15 waiting lines whose UPC is on an item never showed that item
    // (suggest() skips another kind of product). Its % alike is the words' own similarity (never a made-up 100%), so
    // the "95% and up" bulk confirm never takes a kind clash; the owner decides.
    const it = ix.items.get(upcItem!)!;
    // Capped at 94 %: a kind clash (tester / refill vs bottle on one barcode) is never inside the owner's 95 % bulk confirm —
    // measured 12-09 22:55 CT: "Hero EDP 100ml" offered BURBERRY HERO TESTER at 100 %, "TUSCAN LEATHER EDP 50ML Tester" the
    // regular bottle at 100 % (owner M5: a tester never links to the regular item).
    const words = Math.min(0.94, Math.round(Math.max(similarity(identity.nameText, it.name), similarity(`${identity.brand} ${identity.nameText}`, `${it.brand} ${it.name}`)) * 100) / 100);
    const kindLine = productKind(identity.flags) || "plain bottle", kindItem = productKind(it.flags) || "plain bottle";
    const upcSuggestion: Suggestion = { item_id: it.id, display_name: it.displayName, score: words, why: `same UPC ${upc} — line is ${kindLine}, item is ${kindItem}; check` };
    const s = suggest(ix, identity).filter((x) => x.item_id !== it.id);
    return { identity, upc, textKey, itemId: null, method: null, status: "review", suggestions: [upcSuggestion, ...s].slice(0, 5) };
  }
  if (opts.allowNewItem && strongIdentity && (upc || sku) && !ix.byKey.has(identity.key)) {
    return { identity, upc, textKey, itemId: null, method: "new_item", status: "matched", suggestions: [] };
  }
  const suggestions = suggest(ix, identity);
  // Owner 2026-11-26 15:56 CT: "if there are completely new items that do not share upc code with anyone, then they
  // should be automatically created" — a line with its own barcode (no item carries it) and nothing that even resembles
  // it is created, even when the vendor prints no size (PPW "M-COSTUME NATIONAL PARFUM SPR - 34211").
  if (opts.allowNewItem && upc && (named || identity.brand) && !suggestions.length && !ix.byKey.has(identity.key)) {
    return { identity, upc, textKey, itemId: null, method: "new_item", status: "matched", suggestions: [] };
  }
  // 6b. MY OWN list (offer / inventory): a line with MY item number that no item fits and nothing even resembles is
  // its own product — my item number identifies it (owner 2026-11-20 20:46 CT, HK inventory: 341 of 1,715 lines were
  // left with no item, so their cost and stock showed nowhere). Anything that resembles an item still goes to Review.
  if (opts.allowNewItem && opts.ownList && sku && named && !suggestions.length && !ix.byKey.has(identity.key)) {
    return { identity, upc, textKey, itemId: null, method: "new_item", status: "matched", suggestions: [] };
  }
  // 6c. A line with the vendor's own code or a barcode, a readable name, and nothing at least half alike is a new product
  // (owner 2026-11-26 15:56 CT "completely new items … should be automatically created", 16:59 CT "get this all completely
  // done"). Measured 23:00Z: of 958 waiting lines, MOD's minis / roll-ons ("MINI DAZZLING SILVER 5ML L", code
  // MINIDAZSIL5ML) had no suggestion at all and my inventory's gifts ("PARIS HILTON TOTE BAG GWP" vs "WHITE TOTE BAG", 25%)
  // only far ones. Measured 23:20Z after that: Parvin / Sanya / Sushmaa print no code at all — a line with its brand, its
  // name and its bottle size ("Gucci Rush Women 1 OZ EDT SP", brand Gucci) is a product too. A suggestion 50% alike or more still goes to Review — the owner decides those. A line whose name is
  // empty after cleaning (brand only, "DIOR HOMME COLOGNE") is never created by itself.
  const bestAlike = suggestions.reduce((b, x) => Math.max(b, x.score), 0);
  if (opts.allowNewItem && (upc || (sku && identity.brandFrom !== "product") || strongIdentity) && named && bestAlike < NEW_ITEM_BELOW && !ix.byKey.has(identity.key)) {
    return { identity, upc, textKey, itemId: null, method: "new_item", status: "matched", suggestions: [] };
  }
  return { identity, upc, textKey, itemId: null, method: null, status: suggestions.length ? "review" : "unmatched", suggestions };
}
/** A line whose closest item is less alike than this is its own product (when it carries a code or barcode). */
export const NEW_ITEM_BELOW = 0.5;

export function displayNameOf(id: Identity): string {
  const size = id.sizeMl != null ? `${id.sizeMl} ml` : "";
  const g = id.gender === "M" ? "Men" : id.gender === "W" ? "Women" : id.gender === "U" ? "Unisex" : "";
  // F20: don't double-print flags that are already words in nameText ("3PC SET · Men · SET" → "3PC SET · Men")
  const nameWords = new Set(id.nameText ? id.nameText.toUpperCase().split(" ") : []);
  const displayFlags = id.flags.filter((f) => !nameWords.has(f));
  const base = [id.brand, id.nameText, size, id.conc, g, displayFlags.join(" ")].filter(Boolean).join(" · ");
  return id.contents ? `${base} · + ${id.contents.split("+").join(" + ")}` : base;
}
