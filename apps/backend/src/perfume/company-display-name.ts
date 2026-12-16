/**
 * ROUND 175.1 — two names per company. Owner 12-16-2026 04:53 CT, verbatim: "you can have both names, jpa international, llc dba
 * jpa duty free, the doing business as."
 *
 *   name        = the trade name / doing-business-as: what the owner calls them. An engine never writes it.
 *   legal_name  = the registered name (own site, registry, the owner's mail). Fill-blank only.
 *
 * THE ONE RULE for showing a company's full name: "<legal_name> dba <name>" when a legal name is on file and is not the trade name
 * written another way, else "<name>". The frontend's copy (apps/frontend/src/lib/perfume/companyDisplayName.ts) is the same rule
 * character for character; scripts/verify-legal-name-never-overwrites-trade-name.mjs runs both on the same cases.
 */
export const LEGAL_NAME_SOURCES = ["own_site", "registry", "mail", "owner"] as const;
export type LegalNameSource = (typeof LEGAL_NAME_SOURCES)[number];

const key = (s: unknown): string =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Are two names the same name written another way (case, accents, punctuation, spaces)? */
export function sameCompanyName(a: unknown, b: unknown): boolean {
  const x = key(a), y = key(b);
  return !!x && x === y;
}

/** "<legal_name> dba <name>" when the two differ, else the one name there is. ROUND 176.1: with the company's contact code,
 *  "<code> - <that name>" (the code sorts ahead of the name; its first digit names the source). */
export function companyDisplayName(name: string | null | undefined, legalName: string | null | undefined, code?: number | string | null): string {
  const n = String(name ?? "").trim(), l = String(legalName ?? "").trim();
  const full = !l || sameCompanyName(l, n) ? (n || l) : !n ? l : `${l} dba ${n}`;
  const k = String(code ?? "").trim();
  return k ? `${k} - ${full}` : full;
}

/** Where a found registered name came from, as the legal_name_source column records it; null = not evidence for a legal name. */
export function legalNameSourceOf(sourceType: string | null | undefined): LegalNameSource | null {
  switch (sourceType) {
    case "own_site": case "own_social": return "own_site";
    case "registry": return "registry";
    case "owner_mail": return "mail";
    default: return null;
  }
}
