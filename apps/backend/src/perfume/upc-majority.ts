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
