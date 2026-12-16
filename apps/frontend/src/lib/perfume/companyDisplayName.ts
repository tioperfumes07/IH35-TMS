/**
 * ROUND 175.1 — two names per company (owner 12-16-2026: "jpa international, llc dba jpa duty free, the doing business as").
 * THE ONE RULE, the same character for character as apps/backend/src/perfume/company-display-name.ts:
 * "<legal_name> dba <name>" when a legal name is on file and is not the trade name written another way, else "<name>".
 * scripts/verify-legal-name-never-overwrites-trade-name.mjs runs both copies on the same cases.
 */
const key = (s: unknown): string =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Are two names the same name written another way (case, accents, punctuation, spaces)? */
export function sameCompanyName(a: unknown, b: unknown): boolean {
  const x = key(a), y = key(b);
  return !!x && x === y;
}

/** "<legal_name> dba <name>" when the two differ, else the one name there is. */
export function companyDisplayName(name: string | null | undefined, legalName: string | null | undefined): string {
  const n = String(name ?? "").trim(), l = String(legalName ?? "").trim();
  if (!l || sameCompanyName(l, n)) return n || l;
  if (!n) return l;
  return `${l} dba ${n}`;
}
