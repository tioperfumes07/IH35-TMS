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

// Words a company name carries that say nothing about WHICH company it is (legal form, connectors).
const LEGAL = new Set(["sa", "de", "cv", "rl", "srl", "sas", "sl", "llc", "inc", "ltd", "co", "corp", "corporation", "company", "limited", "gmbh", "bv", "spa", "the", "and", "y", "of", "el", "la"]);
// An email at these hosts says nothing about the company.
const FREE_MAIL = new Set(["gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "aol.com", "icloud.com", "live.com", "msn.com", "yahoo.com.mx", "hotmail.es", "prodigy.net.mx", "me.com", "mail.com", "qq.com", "163.com"]);
const allWords = (s: string | null | undefined) =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Owner 12-11-2026 18:39 CT ("assign to correct companies") — measured live: 119 of the first 200 phone contacts got a suggestion and
 * most were wrong ("Alejandro Gomez" → company "Alejandro Valencia", "Ivana Berg Simiz" → Bergdorf Goodman, "Aurora Alcaraz" →
 * Aurora World, an email address as the company). Rules now:
 *  - a company whose name is an email address is never suggested; a free-mail domain (gmail, yahoo…) never matches by domain;
 *  - a word matches only at word boundaries of the company name ("berg" is not "Bergdorf"; "loreal" is "L'Oréal");
 *  - a word that comes only from the PERSON's name (not "company as saved in the phone") must leave no other identifying word of the
 *    company unmentioned: "Alicia Coppel" → "Coppel, S.A. de C.V." yes, "Alberto Fuentes" → "Alberto Cortes" no.
 */
export function suggestCompany(pc: SuggestInput, companies: SuggestCompany[]): SuggestCompany | null {
  const nameWs = words(pc.name);
  const textWs = words(pc.company_text);
  const ws = [...new Set([...nameWs, ...textWs])];
  const wsSet = new Set(ws);
  const textSet = new Set(textWs);
  const anchors = ws.filter((w) => w.length >= 4 && !GENERIC.has(w));
  const domains = new Set(pc.emails.map((e) => e.split("@")[1]?.toLowerCase()).filter((d): d is string => Boolean(d) && !FREE_MAIL.has(d as string)));
  const country = squash(pc.country);
  let best: { co: SuggestCompany; score: number } | null = null;
  for (const co of companies) {
    if (!co.name || co.name.includes("@")) continue;
    const key = squash(co.name);
    if (!key) continue;
    const cw = allWords(co.name);
    const byDomain = co.domain != null && domains.has(co.domain.toLowerCase());
    let anchored = false;
    for (const a of anchors) {
      // the anchor is the first k words of the company name joined ("l"+"oreal"), or the whole company name is the anchor's start
      let k = 0, joined = "";
      while (k < cw.length && joined.length < a.length) joined += cw[k++];
      const wholePrefix = joined === a;
      const keyInAnchor = key.length >= 4 && a.startsWith(key);
      if (!wholePrefix && !keyInAnchor) continue;
      const rest = keyInAnchor ? [] : cw.slice(k);
      const restOk = rest.every((w) => w.length <= 2 || LEGAL.has(w) || GENERIC.has(w) || wsSet.has(w));
      if (textSet.has(a) || restOk) { anchored = true; break; }
    }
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
