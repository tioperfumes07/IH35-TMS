/**
 * Phone contacts › To assign — the company each phone contact most likely belongs to (owner 2026-12-11 12:03 CT: "in contacts telephone
 * to assign, you did not read the names correctly, many have franslux, loreal and brands directly in the name, you should suggest the
 * companies, and remember there is loreal mexico, loreal latam, loreal travel retail, also coty or puig"). A SUGGESTION only — nothing
 * is assigned until the owner presses Assign.
 *
 * How: the words of the phone contact's name and "company as saved in the phone" (and the domains of its emails) are matched against
 * every live company's name with spaces and punctuation dropped ("L'Oréal México" → "lorealmexico"). A company is a candidate when
 * one word of 4+ letters (not a generic word such as "perfumes" or a city) is the start of its name, or an email domain equals its
 * domain. Among candidates the one matching MORE of the words wins ("Loreal Mexico Letty" → L'Oréal México, not L'Oreal USA), then
 * the one in the phone contact's own country, then the shorter name.
 *
 * And the label the owner reads first (12:03 CT): "Mexico-Franslux SA de CV-Rodrigo Arevalo-Director of Sales" — country, company,
 * contact, role — blanks left out.
 */
export type SuggestCompany = { id: string; name: string; domain: string | null; country: string | null };
export type SuggestInput = { name: string | null; company_text: string | null; emails: string[]; country: string | null };

const GENERIC = new Set([
  "perfume", "perfumes", "perfumeria", "perfumerias", "parfum", "parfums", "fragrance", "fragrances", "cosmetics", "cosmeticos", "beauty",
  "distribution", "distributor", "distributors", "distribuidora", "trading", "international", "intl", "group", "global", "brands", "brand",
  "marcas", "nuevo", "nueva", "cliente", "clientes", "mexico", "miami", "panama", "usa", "cdmx", "tijuana", "laredo", "monterrey",
  "guadalajara", "dubai", "spain", "canada", "france", "paris", "london", "senor", "seor", "sales", "ventas", "director", "gerente", "manager",
  "store", "tienda", "shop", "duty", "free", "dutyfree", "express", "import", "export", "imports", "exports", "importaciones", "company",
  "corp", "corporation", "inc", "llc", "ltd", "the", "and", "del", "las", "los", "jose", "luis", "maria", "juan", "carlos", "jorge",
]);

export const squash = (s: string | null | undefined) =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const words = (s: string | null | undefined) =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);

export function suggestCompany(pc: SuggestInput, companies: SuggestCompany[]): SuggestCompany | null {
  const ws = [...new Set([...words(pc.name), ...words(pc.company_text)])];
  const anchors = ws.filter((w) => w.length >= 4 && !GENERIC.has(w));
  const domains = new Set(pc.emails.map((e) => e.split("@")[1]?.toLowerCase()).filter((d): d is string => Boolean(d)));
  const country = squash(pc.country);
  let best: { co: SuggestCompany; score: number } | null = null;
  for (const co of companies) {
    const key = squash(co.name);
    if (!key) continue;
    const byDomain = co.domain != null && domains.has(co.domain.toLowerCase());
    const anchored = anchors.some((a) => key.startsWith(a) || a.startsWith(key) && key.length >= 4);
    if (!byDomain && !anchored) continue;
    let score = (byDomain ? 100 : 0) + ws.filter((w) => key.includes(w)).length * 10;
    if (country && squash(co.country) === country) score += 5;
    score -= key.length / 1000;
    if (!best || score > best.score) best = { co, score };
  }
  return best?.co ?? null;
}

/** "Country-Company-Contact-Role", blanks left out. */
export const contactLabel = (country: string | null, company: string | null, contact: string | null, role: string | null) =>
  [country, company, contact, role].map((x) => (x ?? "").trim()).filter(Boolean).join("-");
