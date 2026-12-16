/**
 * L.91 (owner 12-10 07:28 CT): "You are not doing your job and searching lists and translating. Vetiver by guerlain,
 * hugo boss gris = boss bottled no 6 edt, light bl capri is light blue capri, aqua di gio is man clean 100ml."
 *
 * What a perfume buyer knows without looking it up, written down once:
 *  1. NICKNAMES — how Omni (once filed as Sonia), Esperanza and the other vendors write a product, put back into its real words before the line
 *     is read ("LIGHT BL" = LIGHT BLUE, "BOSS GRIS" = BOSS BOTTLED, "THANKS YOUR N" = THANK YOU NEXT, typing slips).
 *  2. FAMOUS PRODUCTS — the house a well-known product name belongs to when the line prints no house at all
 *     ("VETIVER" = GUERLAIN, "ROMANCE" = RALPH LAUREN, "TOY STORY" = DISNEY). Used only when no house was read; like the
 *     L.83 product → house reading it finds the item and the Review offers, and never creates a new item by itself.
 *  3. SISTER HOUSES — one maker filed under two names on the desk (FRENCH AVENUE is a FRAGRANCE WORLD line).
 * Every entry is a fact about a real product; each one was checked against the item master (the house holds that product).
 */

/** Whole-word replacements, longest first; applied to the upper-cased description before it is read. */
export const NICKNAMES: ReadonlyArray<[RegExp, string]> = [
  // Hugo Boss — owner 12-10: "boss gris = boss bottled no 6 edt" (gris = the grey bottle).
  [/\bBOOS\b/g, "BOSS"],
  [/\bTPMIC\b/g, "TONIC"],
  [/\bBOSS\s+GRIS\b/g, "BOSS BOTTLED"],
  [/\bGRIS\s+BOSS\b/g, "BOSS BOTTLED"],
  // Dolce & Gabbana — owner 12-10: "light bl capri is light blue capri".
  [/\bLIGHT\s+BL\b/g, "LIGHT BLUE"],
  [/\bLIGHT\s+BLUE\s+CAPRI\b/g, "LIGHT BLUE LOVE IN CAPRI"],
  // Ariana Grande — Omni (filed as Sonia): "ARIANA THANKS YOUR N", "BODY THANKS YOUR NEX", "ARIANA THANKS 2.0".
  // "THANKS 2.0" is the product THANK U, NEXT 2.0 — never a 2.0 oz bottle.
  [/\b(?:THANK\s+YOU\s+NEXT|THANKS?)\s+2\.0\b/g, "THANK YOU NEXT 2 0"],
  [/\bTHANKS?\s+YOUR?\s+N(?:E(?:XT?)?)?\b/g, "THANK YOU NEXT"],
  [/\bTHANKS\b(?!\s+YOU)/g, "THANK YOU NEXT"],
  // Giorgio Armani — "AQUA DI GIO".
  [/\bAQUA\s+DI\s+GIO\b/g, "ACQUA DI GIO"],
  // Typing slips measured on the owner-approved lines (12-09 review).
  [/\bHHALLOWEEN\b/g, "HALLOWEEN"],
  [/\bMILLESTONE\b/g, "MILESTONE"],
  [/\bEXTRADOCE\b/g, "EXTRADOSE"],
  [/\bBADE\s+NOBLE\b/g, "BADEE AL OUD NOBLE"],
  [/\bNARCISP\b/g, "NARCISO"],
  [/\bDELICIUS\b/g, "DELICIOUS"],
  [/\bF\.?\s*AVENUE\b/g, "FRENCH AVENUE"],
  // Owner 12-10 11:26 CT: "placers is pleasures by lauder" (Omni, then filed as Sonia, writes it in Spanish: PLACERES H. = Pleasures for Men).
  [/\bPLACERES?\b/g, "PLEASURES"],
  // Owner 12-10: "Paradiso inferno … is benneton" — vendors flip the words or drop PARADISO.
  [/\bINFERNO\s+PARADISO\b/g, "PARADISO INFERNO"],
  [/\b(?<!PARADISO\s)INFERNO\s+(BLUE|PINK)\b/g, "PARADISO INFERNO $1"],
  // Rabanne: Invictus VICTORY Elixir (2023, Parfum Intense, UPC 33496686145xx) is NOT Invictus Elixir (2026, Parfum Elixir,
  // UPC 334966866xxxx). Measured 12-10: HK writes it "INVICTUS V. ELIXIR", Esperanza "INV VICTORY ELIXIR", Paris "VIC.ELIX.".
  [/\bINV\.?\s+VICTORY\b/g, "INVICTUS VICTORY"],
  [/\bINVICTUS\s+V\.?\s+ELIXIR\b/g, "INVICTUS VICTORY ELIXIR"],
  [/\bVIC\.\s*ELIX\.?/g, "VICTORY ELIXIR"],
  [/\bELXIR\b/g, "ELIXIR"],
  [/\bPOCKER\s+FACE\b/g, "POKER FACE"],
  // Owner 12-10 12:09 CT: "It is Elizabeth Taylor." — WHITE DIAMOND (singular) is the same fragrance as WHITE DIAMONDS.
  [/\bWHITE\s+DIAMOND\b(?!S)/g, "WHITE DIAMONDS"],
  // Perfumes Plus writes "BLK ORCHID" for Tom Ford Black Orchid.
  [/\bBLK\.?\s+ORCHID\b/g, "BLACK ORCHID"],
  // Kaloo "MINI PATPO(UF)" is the product name of a 100 ml eau de senteur — never a mini (HK on-hand 12-07, 5 lines).
  [/\bC?\.?\s*MINI\s+(PATPO(?:UF)?)\b/g, "$1"],
  // L.108 (12-10, HK on-hand GWP lines): "_" joins words ("8.4OZ_LOTION"); "W/O POUCH" means no pouch; HK spellings of accessories.
  [/_/g, " "],
  // L.109: letter O typed for zero in a size ("CHLOE LOVE EDP 5OML", HK on-hand 12-07).
  [/(\d)OO(?=\s*ML\b)/g, "$100"],
  [/(\d)O(?=\s*ML\b)/g, "$10"],
  // L.110: Bvlgari prints AQVA for AQUA; a tester mark left unclosed at the end of the line ("100ML(WT").
  [/\bAQVA\b/g, "AQUA"],
  // L.113: MOD writes unboxed as "U/B"; read whole, its letters left a name of "B" and a gender of U (41 items).
  [/\bU\s*\/\s*B\b/g, " UNBOX "],
  [/\bM-\s*BENZ\b/g, "MERCEDES BENZ"],
  [/\(([WMBU]?T)\s*$/g, "($1)"],
  [/\b(?:W\/O|WITHOUT)\s+POUCH\b/g, " "],
  [/\bBELTAG\b/g, "BELT BAG"],
  // L.118 (owner 12-10 15:36 CT "finish reading hk"): HK inventory writes a house code, then EST (estuche = gift set) or TST
  // (tester), then "+ 2 PZAS" (pieces), a season "XMAS H|M" (Hombre = men, Mujer = women) and shelf codes "A4 / A5 V1".
  // Measured on the 11-19 list: 28 lines read no brand, no size and names like "MUG EST NOVA … XMAS M A5".
  // House codes are read only in front of EST / TST, so "BE DELICIOUS", "MON PARIS" or "MUG" elsewhere are untouched.
  [/^(\s*[A-Z&]{2,6})\s+EST\s+(.*)$/, "$1 HKSET $2 SET"],
  [/^\s*AZZ\s+(?=(?:HKSET|TST)\b)/, "AZZARO "],
  [/^\s*BE\s+(?=(?:HKSET|TST)\b)/, "BILLIE EILISH "],
  [/^\s*CACH\s+(?=(?:HKSET|TST)\b)/, "CACHAREL "],
  [/^\s*FRR\s+(?=(?:HKSET|TST)\b)/, "FERRIONI "],
  [/^\s*JCH\s+(?=(?:HKSET|TST)\b)/, "JIMMY CHOO "],
  [/^\s*KS\s+(?=(?:HKSET|TST)\b)/, "KATE SPADE "],
  [/^\s*MOS\s+(?=(?:HKSET|TST)\b)/, "MOSCHINO "],
  [/^\s*MUG\s+(?=(?:HKSET|TST)\b)/, "MUGLER "],
  [/^\s*ATL\s+(?=(?:HKSET|TST)\b)/, "VERSACE ATELIER "],
  [/^\s*MON\s+(?=(?:HKSET|TST)\b)/, "MONCLER "],
  [/^\s*BW\s+(?=(?:HKSET|TST)\b)/, "BETTER WORLD "],
  [/^\s*LAC\s+(?=(?:HKSET|TST)\b)/, "LACOSTE "],
  [/^\s*MK\s+(?=(?:HKSET|TST)\b)/, "MICHAEL KORS "],
  [/^\s*TH\s+(?=(?:HKSET|TST)\b)/, "TOMMY HILFIGER "],
  [/^\s*D&G\s+(?=(?:HKSET|TST)\b)/, "DOLCE & GABBANA "],
  [/\bHKSET\s+/, ""],
  [/\+\s*\d+\s*(?:PZAS?|PZS|PIEZAS?)\b/g, " "],
  [/\bXMAS\s+H\b/g, " (M) "],
  [/\bXMAS\s+M\b/g, " (W) "],
  [/\bXMAS\b/g, " "],
  [/(?:\s+[AV][1-9])+\s*(?=SET$|$)/, " "],
  // L.162 (owner 12-12 17:58 CT): "hugo woman is usually the hugo red woman and the boss woman is usually the boss white woman
  // boss blanco". Only when nothing but size / concentration / tester marks follow, so "HUGO WOMAN EXTREME", "BOSS WOMAN 2024"
  // or "HUGO WOMAN RED" keep their own names.
  // L.164: Sushmaa writes Fragrance Couture as "FC MEN - CAPTIVATED" / "FC WOMEN - EMPIRE": the gender is a column, not the name.
  [/^(\s*)FC\s+MEN\s*-\s*/, "$1FC (M) "],
  [/^(\s*)FC\s+WOMEN\s*-\s*/, "$1FC (W) "],
  [/^(\s*(?:H\.?\s*B\.?\s+)?)HUGO\s+(?:WOMAN|WOMEN|FEMME)\b(?=\s*(?:\((?!RED|ROJ)|EDT|EDP|EAU|\d|SP\b|TESTER|TST|$))/, "$1HUGO WOMAN RED "],
  [/^(\s*(?:H\.?\s*B\.?\s+)?)HUGO\s*\(W\)/, "$1HUGO WOMAN RED (W)"],
  [/^(\s*(?:L-)?(?:H\.?\s*B\.?\s+)?)BOSS\s+(?:WOMAN|WOMEN)\s*\((?:WHITE|BLANCO|BLANCA)\)/, "$1BOSS WOMAN WHITE "],
  [/^(\s*(?:L-)?(?:H\.?\s*B\.?\s+)?)BOSS\s+(?:WOMAN|WOMEN)\b(?=\s*(?:\((?!WHITE|BLANC)|EDT|EDP|EAU|\d|SP\b|TESTER|TST|$))/, "$1BOSS WOMAN WHITE "],
];

export function applyNicknames(upper: string): string {
  let s = upper;
  for (const [re, to] of NICKNAMES) s = s.replace(re, to);
  return s;
}

/** Well-known product → its house. Phrase must appear as whole words; longest phrase wins. */
export const FAMOUS_PRODUCTS: Readonly<Record<string, string>> = {
  "VETIVER": "GUERLAIN",
  "ROMANCE": "RALPH LAUREN",
  "LIGHT BLUE": "DOLCE & GABBANA",
  "XS": "PACO RABANNE",
  "AETHER": "FRENCH AVENUE",
  "LIQUID BRUN": "FRENCH AVENUE",
  "HALLOWEEN": "JESUS DEL POZO",
  "TOY STORY": "DISNEY",
  "THANK YOU NEXT": "ARIANA GRANDE",
  "SWEET LIKE CANDY": "ARIANA GRANDE",
  "SWEET CANDY": "ARIANA GRANDE",
  "ROME EXTRADOSE": "BHARARA",
  "ROME PARADOX": "BHARARA",
  "ROME": "BHARARA",
  "URBAN ELIXIR": "ARMAF",
  "MILESTONE": "ARMAF",
  "CLUB NUIT": "ARMAF",
  "YARA": "LATTAFA",
  "BADEE AL OUD": "LATTAFA",
  "ACQUA DI GIO": "GIORGIO ARMANI",
  "BOSS BOTTLED": "HUGO BOSS",
  "360": "PERRY ELLIS",
};

const FAMOUS = Object.keys(FAMOUS_PRODUCTS).sort((a, b) => b.split(" ").length - a.split(" ").length || b.length - a.length);

/** The house of a famous product the text names, or "" — only a house the desk carries (`known`). */
export function famousHouse(upper: string, known: (house: string) => boolean, minWords = 1): string {
  const t = ` ${upper.replace(/[^A-Z0-9&]+/g, " ").trim()} `;
  for (const p of FAMOUS) if (p.split(" ").length >= minWords && t.includes(` ${p} `) && known(FAMOUS_PRODUCTS[p]!)) return FAMOUS_PRODUCTS[p]!;
  return "";
}

/** Houses that are one maker on the desk (FRENCH AVENUE lines are filed under FRAGRANCE WORLD too). */
export const SISTER_HOUSES: Readonly<Record<string, readonly string[]>> = {
  "FRENCH AVENUE": ["FRAGRANCE WORLD"],
  // L.119 (12-10, owner's current lists): MARVEL is a DISNEY house (Captain America / Spiderman testers); EL GANSO and
  // JESUS DEL POZO come from the same Spanish licensee (Fun&Free filed under El Ganso).
  "DISNEY": ["MARVEL"],
  "MARVEL": ["DISNEY"],
  "EL GANSO": ["JESUS DEL POZO"],
  "JESUS DEL POZO": ["EL GANSO"],
  "FRAGRANCE WORLD": ["FRENCH AVENUE"],
  // Sterling Parfums is the maker of ARMAF; the desk files ARMAF lines under both names (measured 12-10: 300+ lines).
  "ARMAF": ["STERLING"],
  "STERLING": ["ARMAF", "FLAVIA"],
  // VICTORINOX is SWISS ARMY's own name.
  "SWISS ARMY": ["VICTORINOX"],
  "VICTORINOX": ["SWISS ARMY"],
  // L.113 (12-10, every current vendor line tested — 1,083 house mismatches, the top ones are a maker and its own sub-line):
  // Maison Alhambra = Lattafa's line; Zimaya = Afnan's; Le Chameau = Emper's; Flavia = Sterling's; Curve = Liz Claiborne's;
  // Tubbees = Grandeur Elite's (fragrancenet / arabicparfums list Tubbees under Grandeur).
  "LATTAFA": ["MAISON ALHAMBRA", "ALHAMBRA"],
  "MAISON ALHAMBRA": ["LATTAFA", "ALHAMBRA"],
  "ALHAMBRA": ["LATTAFA", "MAISON ALHAMBRA"],
  "AFNAN": ["ZIMAYA"],
  "ZIMAYA": ["AFNAN"],
  "EMPER": ["LE CHAMEAU"],
  "LE CHAMEAU": ["EMPER"],
  "FLAVIA": ["STERLING"],
  "LIZ CLAIBORNE": ["CURVE"],
  "CURVE": ["LIZ CLAIBORNE"],
  "GRANDEUR": ["TUBBEES"],
  "TUBBEES": ["GRANDEUR"],
};
