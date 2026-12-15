/**
 * L.152 — ONE "Sort contacts" screen (owner 12-12-2026 13:50 + 14:11 CT): "we have made too many screens … in that screen we add the
 * contact or email to a company and role and title and we approve as vendor or customer"; "i can just click click save"; "multiple
 * selector … categorize as vendors or customers or both … searchable … creator if no company"; "a number i can assign to amine from bs";
 * remove Nuevo Laredo / San Antonio / Laredo contacts unless the company or name says customer; Lamba is perfume in Laredo, Bobby and
 * Sanjeev are Broadway, Vikram is La Esperanza; traffic / trafix / ayuda / contador / taxi / operador / chofer / anything transport → out.
 *
 * The queue = every contact not approved yet: each person (email) on a lead company or on an email-named record, and each phone contact
 * not placed. Each row carries ONE suggestion with its reason; the owner approves, changes it, or sets it aside. Nothing is deleted:
 * "Not relevant" archives (Deleted → Put back), exactly as the old tabs did. Writes reuse the existing services (one writer each).
 */
import type pg from "pg";
import { z } from "zod";
import { isFreeMail } from "./free-mail.js";
import { listContactsView, assignPeopleToCompany, type ContactViewRow } from "./leaked-emails.service.js";
import { addPerson, assignPhoneContacts, removePerson, updatePerson, type AssignAs } from "./company-people.service.js";
import { archivePhoneContacts, markPhoneContactAssigned } from "./phone-contacts.service.js";
import { approveCompanies } from "./lead-approval.service.js";
import { deleteContacts } from "./contact-delete.service.js";
import { importRecords, emptyTally } from "./contacts.import.js";
import { mergePeoplePair } from "./person-duplicates.service.js";
import { logEvent } from "./leads.events.js";
import { setCompanyRole } from "./vendor-company.service.js";

type Q = pg.PoolClient;
export type SortSuggestion =
  | { kind: "not_relevant"; reason: string }
  | { kind: "individual"; reason: string; role: "customer" | "vendor" }
  | { kind: "company"; reason: string; company_id: string | null; company_name: string; role: "customer" | "vendor" | "both"; possible_duplicate?: { company_id: string; company_name: string } };

/** Words that make it obvious the contact is not a perfume customer or vendor (owner 14:11 CT list + the standing junk list). */
const NOT_PERFUME = new RegExp("\\b(" + [
  "traf+i[ck]+", "trafix", "trafick", "trafic", "ayuda", "contador(a)?", "contable", "taxi", "operador(a)?", "chofer(es)?", "choffer", "driver",
  "transport\\w*", "transporte\\w*", "trucking", "trucks?", "cami[oó]n(es)?", "tractor\\w*", "trailer\\w*", "remolque\\w*", "diesel", "llanta\\w*",
  "mec[aá]nic\\w*", "taller", "gr[uú]as?", "logistic\\w*", "log[ií]stica\\w*", "dispatch\\w*", "despach\\w*", "broker\\w*", "aduan\\w*", "fletes?",
  "fletero\\w*", "carrier\\w*", "unidad", "fuel", "gasolin\\w*", "samsara", "alvys", "peterbilt", "freightliner", "kenworth", "insurance",
  "seguros?", "aseguradora", "loans?", "funding", "factoring", "multisys", "brosig", "dealership", "candy", "dulces", "toys?", "juguete\\w*",
  "liquor", "licor(es)?", "beer", "cerveza", "abogad[oa]", "notar\\w*", "dentist\\w*", "odontolog\\w*", "iglesia", "pizza", "restaurant\\w*",
  "uber", "lavander\\w*", "plomer\\w*", "electricista",
].join("|") + ")\\b", "i");
/** A sign the contact IS perfume business — beats every rule above (owner: "unless company or name suggests it might be customer"). */
const PERFUME_SIGN = /perfum|parfum|fragran|cosmet|beauty|duty ?free|\btpmx|broadway|esperanza|cl[aá]sica|lamba|bobby|sanjeev|sanjib|vikram|sharad|\braj\b|sharma|malik|\bhkg?\b|border freight|marcas|distribu|wholesale|mayoreo|boutique|\bclientes?\b|\bcustomers?\b|\bclient\b|tewani|\budf\b|universo de fragancias|worldwid/i;
const IH_PREFIX = /^\s*IH\s?-?\s?35\b|^\s*IH\b/i;
const FAMILY = /\b(mam[aá]|pap[aá]|mom|dad|abuel[oa]|herman[oa]|esposa|wife|suegr[oa]|cu[nñ]ad[oa])\b/i;
/** Known Laredo perfume people → their company (owner 14:11 CT). Lamba: perfume in Laredo, company not named — kept, sorted by hand. */
const KNOWN: Array<{ re: RegExp; company: RegExp; label: string }> = [
  { re: /\b(bobby|sanjeev|sanjib)\b/i, company: /broadway/i, label: "Broadway" },
  { re: /\bvikram\b/i, company: /esperanza/i, label: "La Esperanza" },
];
const BUSINESS_NAME = /\b(inc|llc|ltd|limited|corp|co|company|s\.?a\.?|cv|gmbh|bv|srl|spa|group|grupo|trading|store|shop|tienda|perfum\w*|parfum\w*|fragranc\w*|beauty|cosmetic\w*|distrib\w*|wholesale|import\w*|export\w*|supply|boutique|international|enterprises?)\b/i;

/** L.171: trade words glued inside a free-mail address ("abperfume", "perfumeriamajed", "karishmaimportacionesltda") — split them out so
 *  the address can name a NEW company ("AB Perfume", "Perfumeria Majed", "Karishma Importaciones Ltda"). Longest words first. */
const GLUED_TRADE = /(perfume(?=s(?:ource|cent|tore|hop|upply))|perfumeria|perfumes|perfume|parfums|parfum|fragrances|fragrance|fragancias|cosmetics|cosmetica|cosmetic|trading|importaciones|importers|importer|imports|import|wholesale|scents|beauty|outlet|boutique|distributors|distribution|company|source|supply)/gi;
const GLUED_END = /(ltda|llc|inc|ltd|corp)$/i;
const GLUED_TRADE_WORD = /^(perfumeria|perfumes|perfume|parfums|parfum|fragrances|fragrance|fragancias|cosmetics|cosmetica|cosmetic|trading|importaciones|importers|importer|imports|import|wholesale|scents|beauty|outlet|boutique|distributors|distribution|company|source|supply|ltda|llc|inc|ltd|corp)$/i;
export function splitTradeWords(local: string): string {
  const core = local.toLowerCase().replace(/[0-9]+/g, " ").replace(/[._-]+/g, " ");
  return core.split(" ").map((w) => w.replace(GLUED_END, " $1").replace(GLUED_TRADE, " $1 ")).join(" ").replace(/\s+/g, " ").trim();
}

/** Local (Laredo 956, San Antonio 210, Nuevo Laredo 867) phone — owner: not perfume prospects unless the name says so. */
export function localArea(phone: string | null | undefined): "Laredo (956)" | "San Antonio (210)" | "Nuevo Laredo (867)" | null {
  let d = String(phone ?? "").replace(/\D/g, "");
  if (d.startsWith("52")) { d = d.slice(2); if (d.startsWith("1") && d.length === 11) d = d.slice(1); return d.startsWith("867") ? "Nuevo Laredo (867)" : null; }
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  if (d.length !== 10) return null;
  if (d.startsWith("956")) return "Laredo (956)";
  if (d.startsWith("210")) return "San Antonio (210)";
  if (d.startsWith("867")) return "Nuevo Laredo (867)";
  return null;
}

export type SortCtx = { companies: Array<{ id: string; name: string; domain: string | null; role: string | null }> };
const domainOf = (email: string | null) => (email && email.includes("@") ? email.split("@")[1]!.toLowerCase().trim() : null);
const titleCase = (s: string) => s.replace(/[-_.]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase()).trim();
/** "ab perfume" → "AB Perfume", "karishma importaciones ltda" → "Karishma Importaciones Ltda": short letter groups are initials. */
export const companyTitle = (s: string) => s.split(" ").filter(Boolean)
  .map((w) => w.length <= 3 && !/^(the|and|de|del|la|el|los|las|y|of|llc|inc|ltd)$/i.test(w) ? w.toUpperCase()
    : /^(llc|inc|ltd)$/i.test(w) ? (w.toLowerCase() === "llc" ? "LLC" : w[0]!.toUpperCase() + w.slice(1).toLowerCase())
    : w[0]!.toUpperCase() + w.slice(1).toLowerCase()).join(" ");
const looksLikeEmail = (s: string | null | undefined) => !!s && s.includes("@");

/** Strip legal suffixes, filler, language variants of "perfume/parfum", country codes → lowercase alpha only. Used for duplicate detection. */
function coreName(n: string): string {
  return n.toLowerCase()
    .replace(/\b(l\.?l\.?c\.?|inc\.?|ltd\.?|limited|corp\.?|s\.?\s*a\.?\s*de\s*c\.?v\.?|sa\s*de\s*cv|gmbh|b\.?v\.?|srl|spa|llp|lp)\b/g, " ")
    .replace(/\b(international|intl|int'?l|general|trading|group|grupo|enterprises?|company)\b/g, " ")
    .replace(/\bparfums?\b|\bperfumes?\b/g, " ")
    .replace(/\b(usa?|uae|ny|nj|ca|fl|hk|cn|uk|gb|fr|de|it|es|mx|au)\b/g, " ")
    .replace(/[^a-z]/g, "");
}

/** If another on-file company shares a core name with the suggestion, attach a possible_duplicate hint. */
function withDuplicate(s: Extract<SortSuggestion, { kind: "company" }>, companies: SortCtx["companies"]): SortSuggestion {
  if (!s.company_id) return s;
  const cn = coreName(s.company_name);
  if (cn.length < 6) return s;
  for (const co of companies) {
    if (co.id === s.company_id) continue;
    const tn = coreName(co.name);
    if (tn.length >= 6 && (tn.includes(cn) || cn.includes(tn))) return { ...s, possible_duplicate: { company_id: co.id, company_name: co.name } };
  }
  return s;
}

/** One suggestion per row — pure, so the guard can pin every rule. */
const GENERIC_TRADE = /^(perfu|perfumes?|perfumeria|perfumerias|parfums?|fragrances?|fragancias?|cosmetics?|cosmeticos|beauty|import|imports|importadora|export|exports|trading|traders?|trade|wholesale|distribution|distributors?|distribuidora|distribuzione|international|intl|global|group|world|worldwide|fashion|store|stores|shop|outlet|inc|llc|ltd|corp|co|company|sa|de|cv|srl|the|and|y|of|scents?|brands?|supply|supplies|center|centre|farmacias?|pharma|duty|free|dutyfree|boutique|discount|descuentos|almacen|mx|usa|us)$/;

/** The company's own words: its name without generic trade words, letters only. "1Angie's Import" → "angies"; "99Perfume" → "". */
export function companyOwnKey(name: string): string {
  return name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/)
    .map((w) => w.replace(/^[0-9]+|[0-9]+$/g, "")).filter((w) => w && !GENERIC_TRADE.test(w)).join("");
}

/** L.175: trade-word families — the same business word in any spelling. */
const FAMILY_OF: Array<[RegExp, string]> = [
  [/^(perfumes?|perfumeria|perfumerias|parfums?|profumi|profumeria)$/, "perfume"],
  [/^(fragrances?|fragancias?|fragranze)$/, "fragrance"],
  [/^scents?$/, "scent"],
  [/^(cosmetics?|cosmetica|cosmeticos)$/, "cosmetic"],
  [/^beauty$/, "beauty"],
  [/^(import|imports|importer|importers|importaciones|importadora)$/, "import"],
  [/^wholesale$/, "wholesale"],
  [/^(trading|traders?|trade)$/, "trading"],
  [/^outlet$/, "outlet"],
  [/^(distribution|distributors?|distribuidora)$/, "distribution"],
];
export function tradeFamilies(words: string[]): Set<string> {
  const out = new Set<string>();
  for (const w of words) for (const [re, f] of FAMILY_OF) if (re.test(w)) out.add(f);
  return out;
}
/** Own words too common to name one company on their own. */
const COMMON_OWN = /^(imperial|prince|princess|queen|king|royal|prime|premier|united|niche|elite|luxury|gold|golden|star|stars|oasis|forever|unlimited|paris|miami|london|dubai|europa|america|american|euro|classic|crown|diamond|perfect|depot|express|plus|best|first|new|smart|top|vip|vips)$/;

/** L.163: the one company whose own words appear whole in a free-mail local part (≥5 letters); none or several → null. */
export function emailNamesCompany<T extends { name: string }>(local: string, companies: T[]): T | null {
  // L.174: the company's own words must BE the address's own words — the whole own part, or one of its separated pieces — never a piece
  // inside a longer word (live 12-12: borismartinez → "Perfume Smart", blanca / corinne.blanche → "Blanc", royalfashions → "Royal Beauty").
  // Allowed after it: a short place / legal tag only (angiesimportpr → "angies" + "pr").
  const toks = splitTradeWords(local).split(" ").filter((w) => w && !GLUED_TRADE_WORD.test(w)).map((w) => w.replace(/[^a-z]/g, "")).filter(Boolean);
  const cands = [...new Set([toks.join(""), ...toks])].filter(Boolean);
  const TAIL = /^(|pr|us|usa|mx|ny|nj|fl|ca|tx|uk|ae|inc|llc|ltd|co|corp|sa|srl)$/;
  const fits = (k: string) => cands.some((c) => c.startsWith(k) && TAIL.test(c.slice(k.length)));
  // L.175 (live 12-12 hand-check, 25 samples): the trade words must agree too — perfumeforever ≠ "Scents Forever", primefragrances ≠
  // "Prime Trading International", unitedwholesale ≠ "United Perfumes", vipsimportsmiami ≠ "Miami Perfume". And a company whose own
  // word is a common word (Imperial, Prince, Niche, Queen…) needs a shared trade word — princesa2859 ≠ "Prince Parfums".
  const mailFam = tradeFamilies(splitTradeWords(local).split(" "));
  let found: T | null = null;
  for (const co of companies) {
    const k = companyOwnKey(co.name);
    if (k.length < 5 || !fits(k)) continue;
    const coFam = tradeFamilies(co.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z]+/));
    const shared = [...mailFam].some((f) => coFam.has(f));
    if (mailFam.size > 0 && !shared) continue;
    if (COMMON_OWN.test(k) && !shared) continue;
    if (found && companyOwnKey(found.name) !== k) return null;
    found = found ?? co;
  }
  return found;
}

export function suggestFor(r: Pick<ContactViewRow, "kind" | "name" | "email" | "phones" | "company" | "company_id" | "role"> & { sources?: string[] }, ctx: SortCtx): SortSuggestion {
  const text = [r.name, r.company, r.email].filter(Boolean).join(" ");
  const perfume = PERFUME_SIGN.test(text);
  if (IH_PREFIX.test(r.name ?? "") || IH_PREFIX.test(r.company ?? "")) return { kind: "not_relevant", reason: "IH / IH35 contact — trucking" };
  const bad = text.match(NOT_PERFUME);
  if (bad && !perfume) return { kind: "not_relevant", reason: `"${bad[0]}" in the name — not perfume` };
  if (FAMILY.test(text) && !perfume) return { kind: "not_relevant", reason: "family" };
  for (const k of KNOWN) {
    if (k.re.test(text)) {
      const co = ctx.companies.find((c) => k.company.test(c.name));
      return { kind: "company", reason: `${k.label} contact (your rule)`, company_id: co?.id ?? null, company_name: co?.name ?? k.label, role: "both" };
    }
  }
  const realCompany = r.company && !looksLikeEmail(r.company) && r.company.trim().toLowerCase() !== (r.name ?? "").trim().toLowerCase() ? r.company : null;
  const phones = (r.phones ?? []).filter((p) => String(p).replace(/\D/g, "").length >= 7);
  const areas = phones.map(localArea);
  if (!perfume && !realCompany && phones.length && areas.every(Boolean) && (!r.email || isFreeMail(domainOf(r.email)))) {
    return { kind: "not_relevant", reason: `${areas[0]} number, nothing says perfume` };
  }
  const role = (rl: string | null | undefined): "customer" | "vendor" | "both" => (rl === "vendor" || rl === "both" ? rl : "customer");
  if (realCompany && (r.company_id || BUSINESS_NAME.test(realCompany))) {
    const s: Extract<SortSuggestion, { kind: "company" }> = { kind: "company",
      reason: r.company_id ? "already on this company" : "company written on the phone card",
      company_id: r.company_id ?? null, company_name: realCompany, role: role(r.role) };
    return withDuplicate(s, ctx.companies);
  }
  const dom = domainOf(r.email);
  if (dom && !isFreeMail(dom)) {
    const co = ctx.companies.find((c) => c.domain && c.domain.toLowerCase() === dom);
    if (co) return withDuplicate({ kind: "company", reason: `email domain ${dom}`, company_id: co.id, company_name: co.name, role: role(co.role) }, ctx.companies);
    return { kind: "company", reason: `business email ${dom} — new company`, company_id: null, company_name: titleCase(dom.split(".")[0]!), role: "customer" };
  }
  // L.163: one rule for "the free-mail address names the company" (replaces 106.3(a) and L.107.2, which matched generic words:
  // 90 addresses → "99Perfume", "azizafragrance" → "Fragrance"). The company's own words, whole, ≥5 letters, exactly one company.
  if (dom && isFreeMail(dom) && r.email) {
    const fits = emailNamesCompany(r.email.split("@")[0]!, ctx.companies);
    if (fits) return withDuplicate({ kind: "company", reason: "the email names the company", company_id: fits.id, company_name: fits.name, role: role(fits.role) }, ctx.companies);
  }
  if (/^\s*tpmx/i.test(r.name ?? "")) return { kind: "individual", reason: "TPMX — Mexico customer", role: "customer" };
  const local = (r.email ?? "").split("@")[0] ?? "";
  // L.171: a free-mail address made of a business name ("abperfume@aol.com", "perfumeriamajed@gmail.com") names a NEW company, whether or not
  // the row has a person's name (the person then goes on that company). Trade words are split out first; the name needs 2+ letters besides them.
  const split = splitTradeWords(local);
  if (BUSINESS_NAME.test(split) && split.replace(BUSINESS_NAME, "").replace(/[^a-z]/gi, "").length >= 2) {
    return { kind: "company", reason: "business word in the email", company_id: null, company_name: companyTitle(split), role: "customer" };
  }
  const st = (r.sources ?? []).includes("Phone") ? vendorStateOf(r.phones) : null;
  if (st) return { kind: "individual", reason: `${st} number — usually a vendor (your rule)`, role: "vendor" };
  return { kind: "individual", reason: r.email ? "personal email, no company found" : "person's name, no company found", role: "customer" };
}

/** L.180 (owner 12-13 16:09 CT: "most contacts in my phone … from Jersey Florida California and ny … should be vendors"). The state comes
 *  from the US area code of the number as saved — never from the person's name. */
const VENDOR_STATE: Record<string, string> = {};
for (const [st, codes] of Object.entries({
  "New Jersey": "201 551 609 640 732 848 856 862 908 973",
  "New York": "212 315 332 347 363 516 518 585 607 631 646 680 716 718 838 845 914 917 929 934",
  "Florida": "239 305 321 324 352 386 407 448 561 645 656 689 727 728 754 772 786 813 850 863 904 941 954",
  "California": "209 213 279 310 323 341 350 408 415 424 442 510 530 559 562 619 626 628 650 657 661 669 707 714 747 760 805 818 820 831 840 858 909 916 925 949 951",
})) for (const c of codes.split(" ")) VENDOR_STATE[c] = st;
export function vendorStateOf(phones: string[] | null | undefined): string | null {
  for (const ph of phones ?? []) {
    const raw = ph.trim(); const d = raw.replace(/\D/g, "");
    const ten = d.length === 10 && !raw.startsWith("+") ? d : d.length === 11 && d.startsWith("1") ? d.slice(1) : null;
    if (ten && VENDOR_STATE[ten.slice(0, 3)]) return VENDOR_STATE[ten.slice(0, 3)]!;
  }
  return null;
}

/** Country of a contact: its company's country, else the phone's country code (owner 14:32 CT: sort / filter by country). */
const CC: Array<[string, string]> = [["52", "Mexico"], ["971", "UAE"], ["852", "Hong Kong"], ["86", "China"], ["44", "United Kingdom"], ["33", "France"],
  ["34", "Spain"], ["39", "Italy"], ["31", "Netherlands"], ["49", "Germany"], ["91", "India"], ["65", "Singapore"], ["507", "Panama"], ["57", "Colombia"],
  ["58", "Venezuela"], ["54", "Argentina"], ["55", "Brazil"], ["56", "Chile"], ["1", "United States"]];
const COUNTRY_NAME: Record<string, string> = { US: "United States", USA: "United States", MX: "Mexico", HK: "Hong Kong", AE: "UAE", "UNITED ARAB EMIRATES": "UAE",
  GB: "United Kingdom", FR: "France", DE: "Germany", IT: "Italy", ES: "Spain", IN: "India", CH: "Switzerland", AU: "Australia", "HONG KONG SAR": "Hong Kong" };
export function countryOf(companyCountry: string | null | undefined, phones: string[] | null | undefined): string | null {
  const cc = (companyCountry ?? "").trim();
  if (cc && !/^not (verified|stated)$/i.test(cc)) return COUNTRY_NAME[cc.toUpperCase()] ?? cc;
  for (const p of phones ?? []) {
    const raw = String(p).trim(); const d = raw.replace(/\D/g, "");
    // L.178 (owner 12-13 11:58 CT): a 10-digit number with no country code says nothing about the country (856 and 867, 551 and 55…) —
    // no guess; it stays "No country" until he or a real source sets it.
    for (const [code, name] of CC) if (raw.startsWith("+") && d.startsWith(code)) return name;
  }
  return null;
}

/* ------------------------------------------------------------------------------------------------------------------------------
 * L.159 (owner 12-12-2026 15:12 CT): "gerardo rangel … his telephone number is empty, in my contacts he should appear, gerardo r,
 * rangel, gera, etc. where are those suggestions … if already assigned then should not be available". For each contact to sort, the
 * phone contacts (not on anyone yet) that are probably the same person — and for each phone contact, the people on file that are.
 * ---------------------------------------------------------------------------------------------------------------------------- */
const NICK: Record<string, string> = { gera: "gerardo", jerry: "gerardo", pepe: "jose", chepe: "jose", paco: "francisco", pancho: "francisco",
  kiko: "francisco", lupe: "guadalupe", lupita: "guadalupe", chuy: "jesus", chucho: "jesus", memo: "guillermo", beto: "roberto", tono: "antonio",
  tony: "antonio", lalo: "eduardo", nacho: "ignacio", quique: "enrique", rafa: "rafael", fer: "fernando", ale: "alejandro", alex: "alejandro",
  manny: "manuel", meme: "manuel", poncho: "alfonso", toño: "antonio", chema: "jose", juancho: "juan", nico: "nicolas", santi: "santiago",
  mike: "miguel", bob: "robert", bobby: "robert", bill: "william", will: "william", jim: "james", jimmy: "james", joe: "joseph", dave: "david",
  chris: "christopher", tom: "thomas", tommy: "thomas", dan: "daniel", danny: "daniel", sam: "samuel", ben: "benjamin", nick: "nicholas" };
const TITLES = new Set(["sr", "sra", "srta", "lic", "ing", "dr", "dra", "don", "dona", "mr", "mrs", "ms", "c", "cp", "arq", "mtro", "tpmx"]);
export function nameTokens(name: string | null | undefined): string[] {
  return (name ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z\s]/g, " ").split(/\s+/)
    .filter((w) => w.length >= 1 && !TITLES.has(w));
}
const canon = (w: string) => NICK[w] ?? w;
/** How likely two names are the same person: 1 full first + last; .8 first + last initial ("Gerardo R"); .7 a title + the surname
 *  ("Sr Rangel") when the other has that surname; .6 nickname + surname; 0 otherwise. First names alone never match (too many Gerardos). */
export function sameNameScore(a: string | null | undefined, b: string | null | undefined, rawB?: string | null): number {
  const x = nameTokens(a), y = nameTokens(b);
  if (!x.length || !y.length) return 0;
  const fx = canon(x[0]!), fy = canon(y[0]!), lx = x.slice(1), ly = y.slice(1);
  const nick = (x[0] !== fx) || (y[0] !== fy);
  if (fx === fy && lx.length && ly.length) {
    if (lx.some((w) => ly.includes(w))) return nick ? 0.9 : 1;
    if (ly.some((w) => w.length === 1 && lx.some((v) => v.startsWith(w))) || lx.some((w) => w.length === 1 && ly.some((v) => v.startsWith(w)))) return 0.8;
  }
  // "Sr Rangel" / "Rangel": one token that is the other's surname, with a title in front.
  const titled = /^\s*(sr|sra|srta|lic|ing|dr|don|dona|mr|mrs)\b/i.test(rawB ?? b ?? "");
  if (y.length === 1 && lx.includes(y[0]!) && y[0]!.length >= 4 && titled) return 0.7;
  if (x.length === 1 && ly.includes(x[0]!) && x[0]!.length >= 4 && /^\s*(sr|sra|srta|lic|ing|dr|don|dona|mr|mrs)\b/i.test(a ?? "")) return 0.7;
  return 0;
}
export type SortMatch = { kind: "phone_card" | "person"; id: string; name: string | null; detail: string; score: number; why: string };

export async function sortQueue(c: Q) {
  const view = await listContactsView(c);
  const companies = (await c.query<SortCtx["companies"][number]>(
    `SELECT id::text, name, lower(domain) AS domain, role FROM perfume.contact_companies
      WHERE archived_at IS NULL AND merged_into_id IS NULL AND name NOT LIKE '%@%'`)).rows;
  const ctx: SortCtx = { companies };
  const countries = new Map((await c.query<{ id: string; country: string | null }>(
    `SELECT id::text, country FROM perfume.contact_companies WHERE archived_at IS NULL AND country IS NOT NULL`)).rows.map((r) => [r.id, r.country]));
  // Candidates: phone contacts on nobody yet, and people on file. Indexed by canonical first name and by surname.
  // L.107.2 invariant: approved email/phone never offered again — phone_cards already filter assigned_person_id IS NULL;
  // people on approved companies ARE included as match targets (you need to find them to merge), but a person whose
  // exact email already matches the row is a self-match and excluded in matchesFor below.
  const cards = view.rows.filter((r) => r.kind === "phone_card" && r.status === "pending");
  const people = view.rows.filter((r) => r.kind === "person" && r.status !== "removed" && (r.name ?? "").trim());
  const index = <T extends { name: string | null }>(xs: T[]) => { const m = new Map<string, T[]>();
    for (const x of xs) for (const w of nameTokens(x.name)) { const k = canon(w); if (k.length < 3) continue; m.set(k, [...(m.get(k) ?? []), x]); } return m; };
  const cardIx = index(cards), peopleIx = index(people);
  const digits = (p: string) => p.replace(/\D/g, "").slice(-10);
  const matchesFor = (r: ContactViewRow): SortMatch[] => {
    const pool = new Map<string, ContactViewRow>();
    const ix = r.kind === "person" ? cardIx : peopleIx;
    for (const w of nameTokens(r.name)) for (const x of ix.get(canon(w)) ?? []) pool.set(x.id, x);
    const mine = new Set((r.phones ?? []).map(digits).filter((d) => d.length >= 7));
    const out: SortMatch[] = [];
    for (const x of pool.values()) {
      if (x.id === r.id) continue;
      // L.107.2 invariant: skip a person who already carries this exact email (they ARE this contact, already assigned)
      if (r.email && x.email && r.email.toLowerCase() === x.email.toLowerCase()) continue;
      const samePhone = (x.phones ?? []).some((p) => mine.has(digits(p)));
      const score = samePhone ? 1 : sameNameScore(r.name, x.name, x.name);
      if (score < 0.7) continue;
      out.push({ kind: x.kind, id: x.id, name: x.name, score, why: samePhone ? "same phone number" : score === 1 ? "same name" : score >= 0.8 ? "same first name + surname initial" : "title + surname",
        detail: x.kind === "phone_card" ? (x.phones ?? []).slice(0, 2).join(", ") : [x.email, x.company].filter(Boolean).join(" · ") });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 5);
  };
  const rows = view.rows.filter((r) => r.status === "pending" || r.status === "lead")
    .map((r) => ({ kind: r.kind, id: r.id, name: r.name, email: r.email, phones: r.phones, company_id: r.company_id, company: r.company,
      role: r.role, sources: r.sources, country: countryOf(r.company_id ? countries.get(r.company_id) : null, r.phones), suggestion: suggestFor(r, ctx),
      matches: matchesFor(r) }));
  const counts = { to_sort: rows.length, not_relevant: rows.filter((r) => r.suggestion.kind === "not_relevant").length,
    individual: rows.filter((r) => r.suggestion.kind === "individual").length, company: rows.filter((r) => r.suggestion.kind === "company").length };
  return { counts, rows };
}

const item = z.object({ kind: z.enum(["person", "phone_card"]), id: z.string().uuid() });
export const sortApplySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("not_relevant"), items: z.array(item).min(1).max(500), reason: z.string().trim().max(300).optional() }),
  z.object({
    action: z.literal("approve"), items: z.array(item).min(1).max(500), role: z.enum(["customer", "vendor", "both"]),
    // exactly one target: an existing company, a new company by name, an existing PERSON (a number for Amine at B&S), or individual.
    company_id: z.string().uuid().optional(), new_company: z.string().trim().min(1).max(300).optional(),
    person_id: z.string().uuid().optional(), individual: z.boolean().optional(),
    title_id: z.string().uuid().nullable().optional(),
    // L.156 (owner 14:59 CT "assign to company and create a new contact person name"): with a company, the contact person by name.
    person_name: z.string().trim().min(1).max(200).optional(),
    // L.179 (owner 12-13 13:35 CT "add one more role, trader … approve as customer"): the customer type set on every approved record.
    customer_type: z.string().trim().min(1).max(200).optional(),
  }).refine((b) => [b.company_id, b.new_company, b.person_id, b.individual ? "x" : undefined].filter(Boolean).length === 1,
    { message: "pick one: a company, a new company, a person, or individual" })
    .refine((b) => !b.person_name || Boolean(b.company_id || b.new_company), { message: "a new contact person needs the company" }),
]);
export type SortApply = z.infer<typeof sortApplySchema>;

export async function newCompany(c: Q, uid: string, name: string, role: "customer" | "vendor" | "both", individual: boolean): Promise<string> {
  let id: string | null = null;
  await importRecords(c, [{ company: { name, role, source: "Sort contacts" }, people: [] }], uid, emptyTally(), (cid) => { id = cid; });
  if (!id) throw new Error("company_not_created");
  if (individual) await c.query(`UPDATE perfume.contact_companies SET is_individual = true, updated_at = now() WHERE id = $1::uuid`, [id]);
  return id;
}

/** Every picked phone card and email person becomes part of ONE person (owner: "a number i can assign to amine from bs"). */
async function attachToPerson(c: Q, uid: string, targetId: string, people: string[], cards: string[], role: "customer" | "vendor" | "both") {
  const target = (await c.query<{ id: string; company_id: string; phones: string[]; other_emails: string[]; email: string | null }>(
    `SELECT id::text, company_id::text, coalesce(phones, '{}') AS phones, coalesce(other_emails, '{}') AS other_emails, email
       FROM perfume.contact_people WHERE id = $1::uuid AND archived_at IS NULL`, [targetId])).rows[0];
  if (!target) throw new Error("person_not_found");
  let attached = 0;
  for (const id of cards) {
    const pc = (await c.query<{ phones: string[]; emails: string[] }>(
      `SELECT coalesce(phones, '{}') AS phones, coalesce(emails, '{}') AS emails FROM perfume.phone_contacts WHERE id = $1::uuid AND archived_at IS NULL`, [id])).rows[0];
    if (!pc) continue;
    const phones = [...new Set([...target.phones, ...pc.phones])].slice(0, 20);
    const mails = pc.emails.map((e) => e.toLowerCase().trim()).filter((e) => e && e !== target.email);
    await updatePerson(c, uid, target.id, { phones, other_emails: [...new Set([...target.other_emails, ...mails])] });
    target.phones = phones;
    await markPhoneContactAssigned(c, uid, id, target.id, target.company_id);
    attached += 1;
  }
  for (const pid of people) {
    if (pid === target.id) continue;
    // L.170: the person row may sit on another (lead) company — move it to the target's company first; a merge needs one company
    // (live 12-12: perfumehut21@gmail.com → Atik Shah at Perfume Hut answered 500 "different_companies").
    const on = (await c.query<{ company_id: string }>(`SELECT company_id::text FROM perfume.contact_people WHERE id = $1::uuid`, [pid])).rows[0];
    if (on && on.company_id !== target.company_id) await assignPeopleToCompany(c, uid, [pid], target.company_id);
    await mergePeoplePair(c, uid, target.id, pid); attached += 1;
  }
  await approveCompanies(c, uid, [target.company_id], await keptRole(c, target.company_id, role));
  return { action: "approve", to: "person", person_id: target.id, company_id: target.company_id, attached };
}

/** L.176 (live 12-12: a vendor contact filed into Prestige Fragrances turned the "both" company into "vendor"): sorting a contact into an
 *  APPROVED company never narrows its role — an approved customer that gets a vendor contact (or the reverse) becomes "both". */
export function mergedRole(current: string | null | undefined, approved: boolean, picked: "customer" | "vendor" | "both"): "customer" | "vendor" | "both" {
  if (!approved || !current) return picked;
  if (current === "both" || (current !== picked && (current === "customer" || current === "vendor"))) return "both";
  return picked;
}
async function keptRole(c: Q, companyId: string, picked: "customer" | "vendor" | "both") {
  const r = (await c.query<{ role: string | null; approved: boolean }>(
    `SELECT role, approved_at IS NOT NULL AS approved FROM perfume.contact_companies WHERE id = $1::uuid`, [companyId])).rows[0];
  return mergedRole(r?.role, !!r?.approved, picked);
}

export async function applySort(c: Q, uid: string, b: SortApply) {
  const r = await applySortCore(c, uid, b);
  if (b.action === "approve" && b.customer_type) {
    const out = r as { company_id?: string; companies?: string[] };
    const ids = [...new Set([...(out.companies ?? []), ...(out.company_id ? [out.company_id] : [])])];
    for (const id of ids) await setCompanyRole(c, uid, id, { customer_type: b.customer_type });
    return { ...r, customer_type: b.customer_type };
  }
  return r;
}

async function applySortCore(c: Q, uid: string, b: SortApply) {
  const people = b.items.filter((i) => i.kind === "person").map((i) => i.id);
  const cards = b.items.filter((i) => i.kind === "phone_card").map((i) => i.id);
  if (b.action === "not_relevant") {
    const reason = b.reason || "Sort contacts: not relevant";
    let archived = 0; const kept: unknown[] = [];
    if (cards.length) archived += (await archivePhoneContacts(c, uid, cards, reason)).deleted;
    // A person alone on a lead record: the record goes to Deleted (restorable). A person among others: only that person is removed.
    const rows = people.length ? (await c.query<{ id: string; company_id: string; others: number; approved: boolean }>(
      `SELECT p.id::text, p.company_id::text, (co.approved_at IS NOT NULL) AS approved,
              (SELECT count(*)::int FROM perfume.contact_people x WHERE x.company_id = p.company_id AND x.archived_at IS NULL AND x.id <> p.id) AS others
         FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
        WHERE p.id = ANY($1::uuid[]) AND p.archived_at IS NULL`, [people])).rows : [];
    const wholeCompanies = [...new Set(rows.filter((r) => r.others === 0 && !r.approved).map((r) => r.company_id))];
    if (wholeCompanies.length) {
      const d = await deleteContacts(c, uid, wholeCompanies) as { deleted?: number; kept?: unknown[] };
      archived += d.deleted ?? 0; if (d.kept?.length) kept.push(...d.kept);
    }
    for (const r of rows.filter((x) => x.others > 0 || x.approved)) { await removePerson(c, uid, r.id, reason); archived += 1; }
    return { action: "not_relevant", archived, kept };
  }
  const as: AssignAs = { title_id: b.title_id ?? null };
  if (b.person_id) return attachToPerson(c, uid, b.person_id, people, cards, b.role);
  let companyId = b.company_id ?? null;
  if (b.new_company) companyId = await newCompany(c, uid, b.new_company, b.role, false);
  if (b.individual) {
    // Each person is their own customer: no invented company. A record already named after them is kept and marked.
    const out: string[] = [];
    for (const it of b.items) {
      if (it.kind === "person") {
        const p = (await c.query<{ company_id: string; name: string | null; company: string; email: string | null; others: number }>(
          `SELECT p.company_id::text, p.name, co.name AS company, p.email,
                  (SELECT count(*)::int FROM perfume.contact_people x WHERE x.company_id = p.company_id AND x.archived_at IS NULL AND x.id <> p.id) AS others
             FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id WHERE p.id = $1::uuid`, [it.id])).rows[0];
        if (!p) continue;
        if (p.others === 0) {
          // The record is this one person: keep it, name it after the person when it is only an email, mark it individual.
          const name = p.name?.trim() || null;
          if (name && p.company.includes("@")) await c.query(`UPDATE perfume.contact_companies SET name = $2, updated_at = now() WHERE id = $1::uuid`, [p.company_id, name]);
          await c.query(`UPDATE perfume.contact_companies SET is_individual = true, updated_at = now() WHERE id = $1::uuid`, [p.company_id]);
          out.push(p.company_id);
        } else {
          const id = await newCompany(c, uid, p.name?.trim() || p.email || "Individual", b.role, true);
          await assignPeopleToCompany(c, uid, [it.id], id, [], as); out.push(id);
        }
      } else {
        const pc = (await c.query<{ name: string | null; phones: string[] }>(`SELECT name, phones FROM perfume.phone_contacts WHERE id = $1::uuid`, [it.id])).rows[0];
        if (!pc) continue;
        const id = await newCompany(c, uid, pc.name?.trim() || pc.phones?.[0] || "Individual", b.role, true);
        await assignPhoneContacts(c, uid, [it.id], id, as); out.push(id);
      }
    }
    if (out.length) await approveCompanies(c, uid, [...new Set(out)], b.role);
    for (const id of new Set(out)) await logEvent(c, uid, { entity: "company", entity_id: id, company_id: id, action: "sorted_individual", detail: { role: b.role } });
    return { action: "approve", to: "individual", companies: [...new Set(out)] };
  }
  if (!companyId) throw new Error("company_not_found");
  if (b.person_name) {
    // A new contact person at that company, by name; every picked number / email goes onto that person.
    const np = await addPerson(c, uid, companyId, { name: b.person_name, title_id: b.title_id ?? null });
    return { ...(await attachToPerson(c, uid, np.person.id as string, people, cards, b.role)), created_person: b.person_name };
  }
  if (people.length || cards.length) await assignPeopleToCompany(c, uid, people, companyId, cards, as);
  await approveCompanies(c, uid, [companyId], await keptRole(c, companyId, b.role));
  return { action: "approve", to: "company", company_id: companyId, placed: people.length + cards.length };
}
