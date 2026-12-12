/**
 * L.104.2 — UPC majority engine (pure: no DB calls).
 *
 * For an item with UPCs, the identity is determined by running identify() over all current
 * price-list lines that carry those UPCs. The most common identity key (by line count; ties
 * broken by vendor count) is the item's true identity. Apply: rename the item to that identity;
 * two items whose majorities are the same key → merge (via the ONE merge engine).
 */
import { identify, type Identity } from "./normalize.js";

export type UpcLine = {
  description: string;
  vendorId: string;
  brandAliases?: Record<string, string>;
  /** B6: pre-computed SOURCE_TRUST rank; falls back to SOURCE_TRUST[vendorId] if omitted. */
  sourceRank?: number;
};

export type UpcMajorityResult = {
  key: string;
  identity: Identity;
  lineCount: number;
  vendorCount: number;
  topRank?: number;
};

/**
 * B6 trust order: PCA > MTZ > own HK Dec > HK Nov > others.
 * Stored as the topRank on each KeyVote; upcMajority callers may also pass sourceRank per UpcLine.
 */
export const SOURCE_TRUST: Record<string, number> = { PCA: 4, MTZ: 3 };

/** Returns the majority identity for a set of price-list lines, or null if lines is empty. */
export function upcMajority(lines: UpcLine[]): UpcMajorityResult | null {
  if (lines.length === 0) return null;
  const counts = new Map<string, { identity: Identity; lineCount: number; vendors: Set<string>; topRank: number }>();
  for (const line of lines) {
    const id = identify({ description: line.description, brandAliases: line.brandAliases });
    const rank = line.sourceRank ?? SOURCE_TRUST[line.vendorId.toUpperCase()] ?? 0;
    const existing = counts.get(id.key);
    if (existing) {
      existing.lineCount++;
      existing.vendors.add(line.vendorId);
      if (rank > existing.topRank) existing.topRank = rank;
    } else {
      counts.set(id.key, { identity: id, lineCount: 1, vendors: new Set([line.vendorId]), topRank: rank });
    }
  }
  let best: UpcMajorityResult | null = null;
  for (const [key, { identity, lineCount, vendors, topRank }] of counts) {
    const vendorCount = vendors.size;
    if (!best || lineCount > best.lineCount
      || (lineCount === best.lineCount && topRank > (best.topRank ?? 0))
      || (lineCount === best.lineCount && topRank === (best.topRank ?? 0) && vendorCount > best.vendorCount)) {
      best = { key, identity, lineCount, vendorCount, topRank };
    }
  }
  return best;
}

/* ---------------- L.129 — apply: the item IS its barcode's most common description ---------------- */

/** One reading of an item's barcodes: the identity key every price line carrying them was read as, how many lines,
 *  how many vendors, and the highest B6 source trust rank among lines voting for this key. */
export type KeyVote = { key: string; lines: number; vendors: number; topRank?: number };

/** A brand the item should never keep: none, unknown, a placeholder, or junk that starts with a symbol ("- CAROLINA HERRERA"). */
export function isJunkBrand(b: string): boolean {
  return !b || b === "?" || /^(UNDEFINED|UNKNOWN|N\/A)$/i.test(b) || /^[^A-Z0-9]/i.test(b);
}

/**
 * The decision for one item: keep its key, or take the majority's — REFINE ONLY (owner 2026-12-11 20:37 CT; the first
 * dry run 21:00 CT showed a free majority would merge LE MALE INTENSE into LE MALE, move IN MOTION 90 → 100, turn JEAN
 * PAUL GAULTIER into "JP GAULTIER" and lose genders). The majority may only:
 *  - drop name words that are barcodes (6+ digits), the brand's own words or a repeated word — it never ADDS a word;
 *  - fill a size / type / gender the item does not know; a known one that differs = no change;
 *  - replace a junk brand (none, UNDEFINED, "- BRAND"); a real brand is never changed;
 *  - never change the flags (TESTER / SET / MINI / BODY) or a set's contents — those are other products.
 * It needs a clear winner of >= 2 lines that beats the item's own reading. Returns the final key or null.
 */
export function majorityDecision(currentKey: string, votes: KeyVote[]): { key: string; lines: number; vendors: number } | null {
  if (!votes.length) return null;
  // B6: PCA > MTZ > own HK Dec > HK Nov > others when line counts tie.
  const sorted = [...votes].sort((a, b) =>
    b.lines - a.lines || (b.topRank ?? 0) - (a.topRank ?? 0) || b.vendors - a.vendors || a.key.localeCompare(b.key));
  const top = sorted[0]!;
  if (top.key === currentKey) return null;
  const second = sorted[1];
  if (second && second.lines === top.lines && second.vendors === top.vendors) return null;
  const own = votes.find((v) => v.key === currentKey)?.lines ?? 0;
  if (top.lines < 2 || top.lines <= own) return null;
  const cur = currentKey.split("|"), maj = top.key.split("|");
  if (maj.length < 6 || cur.length < 6) return null;
  const known = (x: string | undefined) => !!x && x !== "?";
  let brand = cur[0]!;
  if (isJunkBrand(brand)) { if (!known(maj[0]) || isJunkBrand(maj[0]!)) return null; brand = maj[0]!; }
  else if (known(maj[0]) && maj[0] !== brand) return null;
  const brandWords = new Set([...brand.split(/[\s&.-]+/), ...cur[0]!.split(/[\s&.-]+/)].filter(Boolean));
  const majWords = (maj[1] ?? "").split(" ").filter(Boolean);
  if (!majWords.length) return null;
  const majSet = new Set(majWords);
  const curWords = (cur[1] ?? "").split(" ").filter(Boolean);
  // Second live dry run (21:20 CT, 329 planned): every ADDED word was vendor noise often enough to be unsafe ("M COL",
  // "ELIZABET ARDEN", "GUES", "UPC", "EMPORIO HE RENO") — the majority never adds a word, and never leaves one twice.
  if (majWords.some((w) => !curWords.includes(w)) || majSet.size !== majWords.length) return null;
  for (const w of curWords) {
    if (majSet.has(w) || /^\d{6,}$/.test(w) || brandWords.has(w) || w === "-") continue;
    return null;
  }
  const pick = (i: number): string | null => { if (!known(cur[i])) return maj[i] ?? "?"; if (!known(maj[i]) || maj[i] === cur[i]) return cur[i]!; return null; };
  const size = pick(2), conc = pick(3), gender = pick(4);
  if (size === null || conc === null || gender === null || !known(size)) return null;
  if ((cur[5] ?? "") !== (maj[5] ?? "")) return null;
  if ((cur[6] ?? "") !== (maj[6] ?? "")) return null;
  const key = [brand, majWords.join(" "), size, conc, gender, maj[5] ?? "", ...(maj[6] ? [maj[6]] : [])].join("|");
  if (key === currentKey) return null;
  return { key, lines: top.lines, vendors: top.vendors };
}

/** An identity key back to the identity it was made from (brand|name|size|conc|gender|flags[|contents]). */
export function identityFromKey(key: string): Identity {
  const [brand = "", name = "", size = "?", conc = "?", gender = "?", flags = "", contents] = key.split("|");
  const nameWords = name ? name.split(" ") : [];
  return {
    brand: brand === "?" ? "" : brand,
    nameWords,
    nameText: nameWords.join(" "),
    sizeMl: size === "?" || size === "" ? null : Number(size),
    conc: (conc === "?" ? "" : conc) as Identity["conc"],
    gender: (gender === "?" ? "" : gender) as Identity["gender"],
    flags: flags ? flags.split("+") : [],
    key,
    ...(contents ? { contents } : {}),
  };
}
