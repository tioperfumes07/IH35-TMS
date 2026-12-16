/**
 * ROUND 175.3 — where a company_name candidate goes. Owner 12-16: "you can have both names, jpa international, llc dba jpa duty free".
 *   name        = the trade name, what he calls them. NEVER written from a research candidate.
 *   legal_name  = the registered name (own site, registry). Fill-blank only, with legal_name_source.
 *
 * The rules (KIND_COLUMN / ENGINE_FIELD send company_name to legal_name since 175.1; this file adds the "same name" test):
 *   1. registry (DENUE razón social and the state registries) -> legal_name, source registry — even when it is the trade name with
 *      its "S DE RL DE CV": the registered form is the finding (Gifan, Miniso, Mega Fix). NEVER the name.
 *   2. any other source whose value is the trade name after normalizing case, accents, punctuation, spaces and the legal suffixes
 *      -> rejected "same name, different spelling" (redecideName, the engine's fill, the 175.3 one pass).
 *   3. own_site -> legal_name, source own_site, blank only; a legal name on file is confirmed or waits for the owner.
 * Mirrored in SQL by perfume.legal_name_key() (migration 202617880900; the guard runs both on the same cases). Guard: scripts/verify-company-name-candidate-targets-legal-name.mjs.
 */
export const LEGAL_SUFFIXES = ["inc", "incorporated", "llc", "llp", "pllc", "lp", "corp", "corporation", "co", "company", "companies", "ltd", "ltda",
  "limited", "plc", "pty", "pvt", "pte", "sa", "sas", "sapi", "sab", "srl", "spa", "sl", "sarl", "gmbh", "kg", "ag", "bv", "nv", "oy", "ab", "aps", "sp", "z", "oo", "o",
  "de", "cv", "rl", "s", "the", "dba"] as const;
const SUFFIX = new Set<string>(LEGAL_SUFFIXES);

/** The name with case, accents, punctuation and legal suffixes taken out: "GIFAN INTERNACIONAL S. DE R.L. DE C.V." -> "gifan internacional". */
export function legalKey(v: unknown): string {
  const s = String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/\./g, "").replace(/[^a-z0-9]+/g, " ").trim();
  return s.split(" ").filter((w) => w && !SUFFIX.has(w)).join(" ");
}
/** Spaces do not count either: "Alchemyamericas" (the name from the mail domain) is "Alchemy Americas, LLC". */
export const sameLegalName = (a: unknown, b: unknown): boolean => { const x = legalKey(a).replace(/ /g, ""); return x !== "" && x === legalKey(b).replace(/ /g, ""); };

export const SAME_NAME_REASON = "same name, different spelling";

