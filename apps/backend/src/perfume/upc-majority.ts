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
};

export type UpcMajorityResult = {
  key: string;
  identity: Identity;
  lineCount: number;
  vendorCount: number;
};

/** Returns the majority identity for a set of price-list lines, or null if lines is empty. */
export function upcMajority(lines: UpcLine[]): UpcMajorityResult | null {
  if (lines.length === 0) return null;
  const counts = new Map<string, { identity: Identity; lineCount: number; vendors: Set<string> }>();
  for (const line of lines) {
    const id = identify({ description: line.description, brandAliases: line.brandAliases });
    const existing = counts.get(id.key);
    if (existing) {
      existing.lineCount++;
      existing.vendors.add(line.vendorId);
    } else {
      counts.set(id.key, { identity: id, lineCount: 1, vendors: new Set([line.vendorId]) });
    }
  }
  let best: UpcMajorityResult | null = null;
  for (const [key, { identity, lineCount, vendors }] of counts) {
    const vendorCount = vendors.size;
    if (!best || lineCount > best.lineCount || (lineCount === best.lineCount && vendorCount > best.vendorCount)) {
      best = { key, identity, lineCount, vendorCount };
    }
  }
  return best;
}

/* ---------------- L.129 — apply: the item IS its barcode's most common description ---------------- */

/** One reading of an item's barcodes: the identity key every price line carrying them was read as, how many lines,
 *  how many vendors. Lines are the vendors' own descriptions read with their list's brand/size/section columns. */
export type KeyVote = { key: string; lines: number; vendors: number };

/** The decision for one item: keep its key, or take the majority's. Never a reading that loses the brand, the name or
 *  the bottle size; never a one-line opinion; never a tie with the item's own reading. */
export function majorityDecision(currentKey: string, votes: KeyVote[]): { key: string; lines: number; vendors: number } | null {
  if (!votes.length) return null;
  const sorted = [...votes].sort((a, b) => b.lines - a.lines || b.vendors - a.vendors || a.key.localeCompare(b.key));
  const top = sorted[0]!;
  if (top.key === currentKey) return null;
  const second = sorted[1];
  if (second && second.lines === top.lines && second.vendors === top.vendors) return null; // no clear majority
  const own = votes.find((v) => v.key === currentKey)?.lines ?? 0;
  if (top.lines < 2 || top.lines <= own) return null;
  const p = top.key.split("|");
  if (p.length < 6 || !p[0] || p[0] === "?" || !p[1] || p[2] === "?" || !p[2]) return null;
  return top;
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
