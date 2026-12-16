/**
 * PERFUME-DESK — item identity from a vendor's free-text line.
 *
 * Every vendor writes the same bottle differently:
 *   "212 SEXY 3.4 EDP L  (100028) - Spain - 15pcs ByBox"     (Miami Trading Zone)
 *   "212 SEXY(W)EDP SP 3.4oz(NEW PACK)(ONLY USA)"             (Perfume Center of America)
 *   "CH 212 SEXY 3.4 EDP WOMAN" / "212 SEXY W 100ML" / "212 SEXY MUJER 3.3"
 * This module turns each into the same identity key: name words + bottle size + type + gender + flags.
 *
 * Owner rule (2026-11-12): an item is identified CORRECTLY or not at all. An exact key match links
 * automatically; anything less is a suggestion the owner confirms once, then it is remembered.
 * So the key is strict: "212 SEXY M" never equals "212 M", "360 RED" never equals "360".
 *
 * Pure functions only — no DB, no I/O — so every rule is unit-tested (normalize.test.ts).
 */

import { houseFromProduct, type ProductHouseIndex } from "./product-house.js";
import { applyNicknames, famousHouse } from "./product-knowledge.js";

export type Gender = "M" | "W" | "U" | "";
export type Conc = "EDT" | "EDP" | "PARFUM" | "EXTRAIT" | "EDC" | "MIST" | "";

export type Identity = {
  brand: string;            // canonical brand, "" when the line names none we know
  nameWords: string[];      // the words that name the fragrance, brand/size/type/gender removed, in order
  sizeMl: number | null;    // standard bottle size in ml (3.3 oz, 3.4 oz, 100 ml → 100)
  conc: Conc;
  gender: Gender;
  flags: string[];          // TESTER, SET, MINI, REFILL, DAMAGED, UNBOXED — sorted
  key: string;              // strict identity key used for automatic links
  nameText: string;         // nameWords joined — what fuzzy suggestions compare
  /** A "+" set's other pieces, normalized ("34SG34BL"); "" for a single bottle. Part of the identity: two sets
   *  with the same main bottle and different contents are different products (audit 2026-11-12, Moonlight). */
  contents?: string;
  /** "product" when the house was read from the product name only (no house printed) — never enough to create an item. */
  brandFrom?: "product";
};

/* ---------------- brands ---------------- */

/** Short forms vendors use for a brand. Extended at runtime by perfume.brand_aliases rows. */
export const BUILTIN_BRAND_ALIASES: Record<string, string> = {
  // L.164 (owner 12-12 17:58 CT "any and all items that have issues"): measured 12-12, 1,075 items had no house; the vendors'
  // short forms of known houses ("FC WOMEN - RED LOVE", "KENNETH C MANKIND", "BETSEY J", "S.DALI CRAZY RED") were the largest group.
  "FC": "FRAGRANCE COUTURE", "KENNETH C": "KENNETH COLE", "KENNETH C.": "KENNETH COLE", "BETSEY J": "BETSEY JOHNSON",
  "S.DALI": "SALVADOR DALI",
  // L.165: vendor house codes measured on the items with no house (each confirmed by the item master's own barcode prefix).
  // Owner 12-13 13:04 Cancun: "the house does not matter … what is important is that we have the correct brand" —
  // G RECH / KOSMOS / MARC JOSEPH are the BRAND on the bottle (retailers: Marc Joseph Tender Mood, ecosmetics / eBay),
  // never folded into the distributor house (was MORABITO / VIDA BEST / DELROBA).
  "SECRET PLUS": "SECRET PLUS", "AAZ": "ARD AL ZAAFARAN", "G RECH": "GEORGES RECH", "J.": "J-DOT", "KOSMOS": "KOSMOS", "MARC JOSEPH": "MARC JOSEPH",
  "PERRIS": "PERRIS MONTE CARLO", "MDM": "FRAGRANCE COUTURE", "MKORS": "MICHAEL KORS", "C.HERRERA": "CAROLINA HERRERA",
  "ROYAL COPEN": "ROYAL COPENHAGEN", "YDS": "YVES DE SISTELLE", "CAVALI": "ROBERTO CAVALLI", "OMAN LUXURY": "OMANLUXURY",
  // ESPERANZA short forms measured live 11-15 (each checked against the item master's own brand spelling).
  "MAISON A": "MAISON ALHAMBRA",
  "MAISON A.": "MAISON ALHAMBRA",
  "AHMED": "AHMED AL MAGHRIBI",
  "B.SPEARS": "BRITNEY SPEARS",
  "B SPEARS": "BRITNEY SPEARS",
  "GLORIA VANDERVILT": "GLORIA VANDERBILT",
  "HERRERA": "CAROLINA HERRERA",
  "JEAN PAUL G": "JEAN PAUL GAULTIER",
  "JEAN PAUL G.": "JEAN PAUL GAULTIER",
  "CH": "CAROLINA HERRERA",
  "C.H": "CAROLINA HERRERA",
  "C HERRERA": "CAROLINA HERRERA",
  "AB": "ANTONIO BANDERAS",
  "A.BANDERAS": "ANTONIO BANDERAS",
  "ANTONIO BANDERA'S": "ANTONIO BANDERAS",
  "GA": "GIORGIO ARMANI",
  "ARMANI": "GIORGIO ARMANI",
  "EMPORIO ARMANI": "GIORGIO ARMANI",
  "A.GRANDE": "ARIANA GRANDE",
  "AG": "ARIANA GRANDE",
  "B.S": "BRITNEY SPEARS",
  "CK": "CALVIN KLEIN",
  "ADP": "ACQUA DI PARMA",
  "AL HAMBRA": "ALHAMBRA",
  "D&G": "DOLCE & GABBANA",
  "DG": "DOLCE & GABBANA",
  "DOLCE AND GABBANA": "DOLCE & GABBANA",
  "JPG": "JEAN PAUL GAULTIER",
  "J.P.GAULTIER": "JEAN PAUL GAULTIER",
  "YSL": "YVES SAINT LAURENT",
  "MJ": "MARC JACOBS",
  "MARK JACOBS": "MARC JACOBS",
  // Owner 2026-11-16 11:59 CT ("all those 360 items are perry ellis, 212 carolina herrera, 5th avenue elizabeth arden,
  // armani giorgio armani, art is usually cartier, ch carolina herrera, dkny, frozen is disney, hugo hugo boss … common
  // names, abbreviations"). Each short form below was read off the 11-16 lines that named no brand (MOD, ESPERANZA,
  // PPW, CLASSIC, POTW, FRENCH, MINA DE ORO, UNITED B2B), mapped to the item master's own spelling.
  "CART": "CARTIER", "AREDEN": "ELIZABETH ARDEN", "ARDEN": "ELIZABETH ARDEN", "EA": "ELIZABETH ARDEN",
  "ELZBTH ARD": "ELIZABETH ARDEN", "ELZBTH ARDEN": "ELIZABETH ARDEN", "ELIZABETH A": "ELIZABETH ARDEN",
  "ELZBTH TAYLOR": "ELIZABETH TAYLOR", "ELZBTH TYLR": "ELIZABETH TAYLOR", "E.TAYLOR": "ELIZABETH TAYLOR",
  "DK": "DONNA KARAN",
  "P.H": "PARIS HILTON", "PARIS HILTION": "PARIS HILTON", "P.E": "PERRY ELLIS", "PERRY": "PERRY ELLIS",
  "K.C": "KENNETH COLE", "KC": "KENNETH COLE", "KENNETH K": "KENNETH COLE",
  "MK": "MICHAEL KORS", "M KORS": "MICHAEL KORS", "M.KORS": "MICHAEL KORS",
  "V.SECRET": "VICTORIAS SECRET", "V SECRET": "VICTORIAS SECRET",
  "VW": "VERA WANG", "VERAWANG": "VERA WANG", "V&R": "VIKTOR & ROLF", "V & R": "VIKTOR & ROLF",
  "BS": "BRITNEY SPEARS", "JS": "JESSICA SIMPSON", "J.S": "JESSICA SIMPSON", "JESSICA S": "JESSICA SIMPSON",
  "JB": "JUSTIN BIEBER", "J.B": "JUSTIN BIEBER", "JLO": "JENNIFER LOPEZ", "J.LO": "JENNIFER LOPEZ",
  "J.P.G": "JEAN PAUL GAULTIER", "GIV": "GIVENCHY", "SAL F": "SALVATORE FERRAGAMO", "SAL FERRAGAMO": "SALVATORE FERRAGAMO",
  "SAL": "SALVATORE FERRAGAMO", "MB": "MONTBLANC", "MARC J": "MARC JACOBS", "MARC JACOB": "MARC JACOBS",
  "BR": "BANANA REPUBLIC", "ARI G": "ARIANA GRANDE", "ARI": "ARIANA GRANDE", "BILL BL": "BILL BLASS", "BVGL": "BVLGARI",
  "CLINQUE": "CLINIQUE", "CHRIS LACROIX": "CHRISTIAN LACROIX", "CHRISTIAN LACRIOX": "CHRISTIAN LACROIX",
  "ROB CAVALLI": "ROBERTO CAVALLI", "ROBERTO CAVALI": "ROBERTO CAVALLI",
  "LAG": "KARL LAGERFELD", "LOLITA LMPCKA": "LOLITA LEMPICKA", "JESS MC": "JESSICA MCCLINTOCK", "JESSICA MC": "JESSICA MCCLINTOCK",
  "SJ": "SEAN JOHN", "SEAN JEAN": "SEAN JOHN", "SJP": "SARAH JESSICA PARKER", "SARAH J P": "SARAH JESSICA PARKER",
  "SARAH J": "SARAH JESSICA PARKER", "VC": "VINCE CAMUTO", "KP": "KATY PERRY", "RIH": "RIHANNA", "RL": "RALPH LAUREN",
  "MQUEEN": "ALEXANDER MCQUEEN", "TOMMY B": "TOMMY BAHAMA", "TOMMY BAH": "TOMMY BAHAMA", "TOMMY BH": "TOMMY BAHAMA",
  "TOMMY BAHAMA": "TOMMY BAHAMA", "PIERRE C": "PIERRE CARDIN", "PORSHE DESIGN": "PORSCHE", "PORSCHE DESIGN": "PORSCHE",
  "MERCEDES": "MERCEDES BENZ", "A.E": "AMERICAN EAGLE", "MARK ECKO": "MARC ECKO", "ECKO": "MARC ECKO",
  "HARAMAIN": "AL HARAMAIN", "LATTFA": "LATTAFA", "LECHAMEAU": "LE CHAMEAU", "ASDAFF": "ASDAAF",
  "OSCAR": "OSCAR DE LA RENTA", "OSCAR DE LA RENTE": "OSCAR DE LA RENTA", "DALI": "SALVADOR DALI", "VICKY TEIL": "VICKY TIEL",
  "MC": "MARIAH CAREY", "MARIAH CAREY": "MARIAH CAREY", "ISAACMIZRAHI": "ISAAC MIZRAHI", "NY&C": "NEW YORK & COMPANY",
  "NY & CO": "NEW YORK & COMPANY", "BROOK BROTHERS": "BROOKS BROTHERS", "B. BROTHER": "BROOKS BROTHERS", "LAPIDUS": "TED LAPIDUS",
  "CASEWELL MASSEY": "CASWELL MASSEY", "ICEBURG": "ICEBERG", "URBAN OUTF": "URBAN OUTFITTERS", "SPAZIO KRIZIA": "KRIZIA",
  "B&B": "BATH & BODY WORKS", "B&BW": "BATH & BODY WORKS", "B&B WORKS": "BATH & BODY WORKS", "BATH & BODY WORKS": "BATH & BODY WORKS",
  "R.M": "RON MARONE", "RM": "RON MARONE", "RON MARONE": "RON MARONE", "RONMARONE": "RON MARONE",
  "NY YANKEES": "NEW YORK YANKEES", "YANKEES": "NEW YORK YANKEES", "NEW YORK YANKEES": "NEW YORK YANKEES",
  "KIM K": "KIM KARDASHIAN", "GWEN STEFANI": "GWEN STEFANI", "HARAJUKU": "GWEN STEFANI", "HARAJUKU LOVERS": "GWEN STEFANI",
  "PENGUIN": "ORIGINAL PENGUIN", "MAISON A. JEAN": "MAISON ALHAMBRA", "MAIOSN A": "MAISON ALHAMBRA",
  // Houses no other vendor carried yet: each spelling is the brand itself, so a line that names it reads its brand.
  "KISA": "KISA", "TOCCA": "TOCCA", "AVON": "AVON", "NEST": "NEST", "AMWAY": "AMWAY", "US ARMY": "US ARMY",
  "FERRARI": "FERRARI", "LAMBORGHINI": "LAMBORGHINI", "CARRERA": "CARRERA", "PITBULL": "PITBULL", "MAUBOUSSIN": "MAUBOUSSIN",
  "JENNI RIVERA": "JENNI RIVERA", "JOCKEY": "JOCKEY", "DOCKERS": "DOCKERS", "GAP": "GAP", "KANON": "KANON",
  "LUNICHE": "LUNICHE", "PATEK MAISON": "PATEK MAISON", "REEM ACRA": "REEM ACRA", "ROBERT GRAHAM": "ROBERT GRAHAM",
  "ADAM LEVINE": "ADAM LEVINE", "ALAN FLUSSER": "ALAN FLUSSER", "SWAROVSKI": "SWAROVSKI", "TAHARI": "TAHARI",
  "HELMUT LANG": "HELMUT LANG", "HEIDI KLUM": "HEIDI KLUM", "ANN TAYLOR": "ANN TAYLOR", "LANCASTER": "LANCASTER",
  "MOLINARD": "MOLINARD", "NORELL": "NORELL", "VICTOR MANUELLE": "VICTOR MANUELLE", "ROCAWEAR": "ROCAWEAR", "FUBU": "FUBU",
  "SONIA RYKIEL": "SONIA RYKIEL", "SORELLE FONTANA": "SORELLE FONTANA", "MARIELLA BURANI": "MARIELLA BURANI",
  "ORIGINS": "ORIGINS", "PUPA": "PUPA", "CADILLAC": "CADILLAC", "BALENCIAGA": "BALENCIAGA", "MARIA SHARAPOVA": "MARIA SHARAPOVA",
  "PETER THOMAS ROTH": "PETER THOMAS ROTH", "PETER THOMAS": "PETER THOMAS ROTH", "ISAAC MIZRAHI": "ISAAC MIZRAHI",
  "SPIEGEL": "SPIEGEL", "TED LAPIDUS": "TED LAPIDUS", "COMMODITY": "COMMODITY", "COMM": "COMMODITY", "FRESH": "FRESH",
  "KRIZIA": "KRIZIA", "ICEBERG": "ICEBERG", "CASWELL MASSEY": "CASWELL MASSEY", "MAXIM'S": "MAXIMS DE PARIS",
  "INES DE": "INES DE LA FRESSANGE", "ESTEBAN": "ESTEBAN", "BROOKS BROTHERS": "BROOKS BROTHERS", "AMERICAN EAGLE": "AMERICAN EAGLE",
  "TEXAS RANGERS": "TEXAS RANGERS", "ALEXANDER MCQUEEN": "ALEXANDER MCQUEEN", "CHRISTIAN LACROIX": "CHRISTIAN LACROIX",
  "KIM KARDASHIAN": "KIM KARDASHIAN", "ORIGINAL PENGUIN": "ORIGINAL PENGUIN", "NEW YORK & COMPANY": "NEW YORK & COMPANY",
  "URBAN OUTFITTERS": "URBAN OUTFITTERS",
  "PH": "PARIS HILTON",
  "PE": "PERRY ELLIS",
  "PACO R": "PACO RABANNE",
  "JC": "JUICY COUTURE",
  "TOMFORD": "TOM FORD",
  "HUGO B": "HUGO BOSS",
  // Owner 2026-11-14 17:34 CT: "SALVATORE FERRAGAMO, FERRAGAMO, OR SF AS BRAND IS THE SAME FERRAGAMO".
  "S.F": "SALVATORE FERRAGAMO",
  "S.FERRAGAMO": "SALVATORE FERRAGAMO",
  "S FERRAGAMO": "SALVATORE FERRAGAMO",
  "SF": "SALVATORE FERRAGAMO",
  "FERRAGAMO": "SALVATORE FERRAGAMO",
  "SALVATORRE FERRAGAMO": "SALVATORE FERRAGAMO", // the one item filed misspelled (measured live 11-14)
  "CHRISTIAN DIOR": "DIOR",
  "CRISTIAN DIOR": "DIOR",
  "DIOR COSMETICA": "DIOR",
  "PACO": "PACO RABANNE",
  "RABANNE": "PACO RABANNE",
  "BVLGARI": "BVLGARI",
  "BULGARI": "BVLGARI",
  "BVLGAR": "BVLGARI",
  "MONT BLANC": "MONTBLANC",
  "JEAN PAUL GAUTIER": "JEAN PAUL GAULTIER",
  "RALPH LAURENT": "RALPH LAUREN",
  "VICTORIA SECRET": "VICTORIAS SECRET",
  "ABERCROMBIE": "ABERCROMBIE & FITCH",
  "ABERCROMBIE AND FITCH": "ABERCROMBIE & FITCH",
  "A&F": "ABERCROMBIE & FITCH",
  "PACO RABANNE": "PACO RABANNE",
  "RABANNE PACO": "PACO RABANNE",
  "TOMMY": "TOMMY HILFIGER",
  "HUGO": "HUGO BOSS",
  "BOSS": "HUGO BOSS",
  "CR7": "CRISTIANO RONALDO",
  "THIERRY MUGLER": "MUGLER",
  "ESTEE": "ESTEE LAUDER",
  "ELIZABETH ARDEN": "ELIZABETH ARDEN",
  "E.ARDEN": "ELIZABETH ARDEN",
  "LANCOME": "LANCOME",
  "GIVENCHY": "GIVENCHY",
  "HERMES": "HERMES",
  "STEPHANE HL": "STEPHANE HUMBERT LUCAS",
  "STEPHANE HUMBER LUCAS 777": "STEPHANE HUMBERT LUCAS",
  // Brand spelled two or more ways in the live item master (measured 2026-11-12: 678 brands, pairs below).
  // The spelling with more items, or the house's full name, is canonical.
  "CALVIN": "CALVIN KLEIN",
  "DOLCE&GABBANA": "DOLCE & GABBANA",
  "STERLING PARFUMS": "STERLING", "STERLING PERFUMES": "STERLING",
  "NEW BRAND PERFUMES": "NEW BRAND",
  "AFNAN PERFUMES": "AFNAN",
  "KHALIS PERFUMES": "KHALIS", "KHALIS PERFUME": "KHALIS", "KHALIS PREFUME": "KHALIS", "KHALIS PERFUMEA": "KHALIS",
  "DONNA KARAN NEW YORK": "DONNA KARAN",
  "MEMO PARIS": "MEMO",
  "MAISON FRANCIS KURKDJIAN PARIS": "MAISON FRANCIS KURKDJIAN",
  "NARCISO": "NARCISO RODRIGUEZ", "NARCISO R": "NARCISO RODRIGUEZ", "NARCISO RDZ": "NARCISO RODRIGUEZ",
  "ROJA": "ROJA PARFUMS", "ROJA DOVE": "ROJA PARFUMS",
  "FLAVIA PARFUM": "FLAVIA",
  "JUICYCOUTURE": "JUICY COUTURE",
  "VIKTOR&ROLF": "VIKTOR & ROLF",
  "INITIO": "INITIO PARFUMS PRIVES",
  "DUMONT PARIS": "DUMONT",
  "TIFFANY & CO": "TIFFANY",
  "JOVOY": "JOVOY PARIS",
  "SEZAN PERFUMES": "SEZAN",
  "NASMA PERFUMES": "NASMA",
  "GIORGIO ARMAMI": "GIORGIO ARMANI",
  "GIORGIO B.H": "GIORGIO BEVERLY HILLS",
  "REEF": "REEF PERFUMES",
  "BDK": "BDK PARFUMS",
  "ESSENTIAL": "ESSENTIAL PARFUMS",
  "BOADICEA THE VICTORIOUS": "BOADICEA",
  "NINNA RICCI": "NINA RICCI",
  // Owner 2026-11-14 18:23 CT, on the ESPERANZA list: "jessica s is fancy, choo is jimmy choo, jlo is jennifer lopez,
  // jovan jovan, juicy c is juicy couture … hb is hugo boss … halloween is j del pozo" + his BRAND column corrections.
  "JESSICA SIMPSON": "JESSICA SIMPSON", "JESSICA SIMPSONS": "JESSICA SIMPSON",
  "CHOO": "JIMMY CHOO", "JIMMY CHOO": "JIMMY CHOO",
  "J LO": "JENNIFER LOPEZ", "JENNIFER LOPEZ": "JENNIFER LOPEZ",
  "JOVAN": "JOVAN", "JUICY": "JUICY COUTURE",
  "HB": "HUGO BOSS",
  // Omni's short forms (filed as "Sonia" until ROUND 179.4; owner-approved review 12-09): MSH I LOVE LOVE = MOSCHINO, M.B. SPIRIT = MONTBLANC.
  "MSH": "MOSCHINO", "M.B.": "MONTBLANC", "M.B": "MONTBLANC",
  // L.97 (12-10, my-lists per-line test): more HK brand codes on TIO lists, each read against the items it carries.
  "MOROO": "MOROCCANOIL",
  "CLAIR": "CLARINS",
  "LORIS": "AZZARO",
  "UNGAR": "EMANUEL UNGARO",
  "ROBET": "ROBERTO CAVALLI",
  "JEANB": "JEAN CHARLES BROSSEAU",
  "JDL": "JESUS DEL POZO",
  "MARIC": "MARIAH CAREY",
  "NYY": "NEW YORK YANKEES",
  "HUMME": "HUMMER",
  "ROCHA": "ROCHAS",
  "BOND": "BOND NO.9",
  "CRABT": "CRABTREE & EVELYN",
  "KAL00": "KALOO",
  "EMPOR": "GIORGIO ARMANI",
  "VAN C": "VAN CLEEF & ARPELS",
  "AL HARMAIN": "AL HARAMAIN",
  "GALE": "GALE HAYMAN",
  "SAMBA": "PERFUMERS WORKSHOP",
  "ANNA": "ANNA SUI",
  "ANTON": "ANTONIO BANDERAS",
  "CANAL": "CANALI",
  "ELIZT": "ELIZABETH TAYLOR",
  "ENRIQ": "ENRIQUE IGLESIAS",
  "JSIMP": "JESSICA SIMPSON",
  "KLAGE": "KARL LAGERFELD",
  "TED L": "TED LAPIDUS",
  // L.103 (owner 12-10, HK brand column measured on the 12-07 on-hand): CHRIS = Christian Dior, DAVID = Davidoff, ALFRE = Alfred Dunhill, ELGANSO = El Ganso.
  "CHRIS": "DIOR", "DAVID": "DAVIDOFF", "ALFRE": "DUNHILL", "ELGANSO": "EL GANSO", "EL GANSO": "EL GANSO", "T LAPIDUS": "TED LAPIDUS", "T. LAPIDUS": "TED LAPIDUS", "M BENZ": "MERCEDES BENZ",
  "BALEN": "BALENCIAGA",
  "CB": "CLEAN",
  "CELIN": "CELINE DION",
  "JIL S": "JIL SANDER",
  "LALIQ": "LALIQUE",
  "LIZ C": "LIZ CLAIBORNE",
  "MAXMA": "MAX MARA",
  "MBENZ": "MERCEDES BENZ",
  "PALOM": "PALOMA PICASSO",
  "PHATF": "PHAT FARM",
  "POLIC": "POLICE",
  "RASASA": "RASASI",
  "STELL": "STELLA MCCARTNEY",
  "T.BAH": "TOMMY BAHAMA",
  "FERRA": "FERRARI",
  // L.95 (12-10): the HK inventory files a house under its 5-letter code (CHANE, CLINI, TOMFO …). Each code below names one
  // house only; checked against the item master (owner 12-10 08:41 CT: every item on my lists tested one by one).
  "ALFRS": "ALFRED SUNG",
  "ANIMA": "ANIMALE",
  "BANAN": "BANANA REPUBLIC",
  "BENNE": "BENETTON",
  "BEVER": "BEVERLY HILLS",
  "BEYON": "BEYONCE",
  "BOUCH": "BOUCHERON",
  "BRITN": "BRITNEY SPEARS",
  "C KLEIN": "CALVIN KLEIN",
  "C. HERRERA": "CAROLINA HERRERA",
  "CARTI": "CARTIER",
  "CHANE": "CHANEL",
  "CHOPA": "CHOPARD",
  "CLINI": "CLINIQUE",
  "DIESE": "DIESEL",
  "DISNE": "DISNEY",
  "DUNHI": "DUNHILL",
  "ESCAD": "ESCADA",
  "GUERL": "GUERLAIN",
  "GWEN": "GWEN STEFANI",
  "HALST": "HALSTON",
  "HERME": "HERMES",
  "HILAR": "HILARY DUFF",
  "JUSTI": "JUSTIN BIEBER",
  "KATYP": "KATY PERRY",
  "LANVI": "LANVIN",
  "LEMPI": "LOLITA LEMPICKA",
  "LOLIT": "LOLITA LEMPICKA",
  "MARVE": "MARVEL",
  "N ROD": "NARCISO RODRIGUEZ",
  "N RODR": "NARCISO RODRIGUEZ",
  "N.ROD": "NARCISO RODRIGUEZ",
  "NICKI": "NICKI MINAJ",
  "ONEDI": "ONE DIRECTION",
  "PORSC": "PORSCHE",
  "RIHAN": "RIHANNA",
  "S ARMY": "SWISS ARMY",
  "S DALI": "SALVADOR DALI",
  "S. FERRAGAMO": "SALVATORE FERRAGAMO",
  "SARAH": "SARAH JESSICA PARKER",
  "SHAKI": "SHAKIRA",
  "TAYLO": "TAYLOR SWIFT",
  "TOMFO": "TOM FORD",
  "TRUSS": "TRUSSARDI",
  "VERA": "VERA WANG",
  "VIKTO": "VIKTOR & ROLF",
  "V&ROLF": "VIKTOR & ROLF", "VIKTOR AND ROLF": "VIKTOR & ROLF",
  "MICHEAL KORS": "MICHAEL KORS", "MICHAEL KORRS": "MICHAEL KORS",
  "P HILTON": "PARIS HILTON", "PARIS H": "PARIS HILTON",
  "PR": "PACO RABANNE",
  "SABRINA CARPENTER": "SABRINA CARPENTER", "SOFIA VERGARA": "SOFIA VERGARA", "SOFIA": "SOFIA VERGARA",
  "VALENTINP": "VALENTINO", "UNGARO": "EMANUEL UNGARO", "UNAGRO": "EMANUEL UNGARO",
  "RALPH": "RALPH LAUREN", "RALPH L": "RALPH LAUREN",
  "ORIENTICA": "ORIENTICA", "SHAKIRA": "SHAKIRA", "VERA WANG": "VERA WANG", "STETSON": "STETSON", "VICKY TIEL": "VICKY TIEL",
  "OSCAR DE LA RENTA": "OSCAR DE LA RENTA", 
  "J DEL POZO": "JESUS DEL POZO", "J. DEL POZO": "JESUS DEL POZO", "JESUS DEL POZO": "JESUS DEL POZO",
  "UNITED COLORS OF BENETTON": "BENETTON", "BENETTON": "BENETTON", "BENNETON": "BENETTON",
  "NINA": "NINA RICCI", "DONNA": "DONNA KARAN",
  // Owner 2026-11-14 19:11 CT: "donna, dkny, donna karan are the same one."
  "DKNY": "DONNA KARAN", "D.K.N.Y": "DONNA KARAN", "DONNA KARAN NY": "DONNA KARAN",
  // Measured live 11-14 6:45 PM CT on the 209 ESPERANZA lines still without a brand, and on misspelled item brands.
  // Owner 2026-11-14 18:48 CT, his own offer list's brand column: "GIORA it is giorgio armani … hol is hollister, issey is
  // issey miyake, jdel is j del pozo, montb is mont blanc, mosch is moschino, nauti is nautica, narciso rd is narciso
  // rodriguez, nin is nina ricci, salvf is ferragamo, their is thierry mugler, clean mine as well" — every short brand
  // on his list (measured live 18:49: 69 distinct values) mapped to the brand his vendors use.
  "GIORA": "GIORGIO ARMANI", "GIORG": "GIORGIO ARMANI", "HOL": "HOLLISTER", "ISSEY": "ISSEY MIYAKE", "ISSSEY": "ISSEY MIYAKE",
  "JDEL": "JESUS DEL POZO", "J DEL": "JESUS DEL POZO", "MONTB": "MONTBLANC", "MOSCH": "MOSCHINO", "MOSH": "MOSCHINO",
  "NAUTI": "NAUTICA", "NARCISO RD": "NARCISO RODRIGUEZ", "NIN": "NINA RICCI", "SALVF": "SALVATORE FERRAGAMO",
  "THEIR": "MUGLER", "THIER": "MUGLER", "ARIANAG": "ARIANA GRANDE", "BVLGA": "BVLGARI", "CACHA": "CACHAREL", "CALVI": "CALVIN KLEIN",
  "CAROH": "CAROLINA HERRERA", "DOLCE": "DOLCE & GABBANA", "ELIZA": "ELIZABETH ARDEN", "JEAN": "JEAN PAUL GAULTIER", "JIMMY": "JIMMY CHOO",
  "LACOS": "LACOSTE", "LANCO": "LANCOME", "M-BENZ": "MERCEDES BENZ", "MARCJ": "MARC JACOBS", "M JACOBS": "MARC JACOBS", "MICHK": "MICHAEL KORS",
  "PARIH": "PARIS HILTON", "SABRINA": "SABRINA CARPENTER", "SMADDEN": "STEVE MADDEN", "SWISS": "SWISS ARMY", "VICTORINOX SWISS ARMY": "SWISS ARMY",
  "TOMMY HILFIGHER": "TOMMY HILFIGER", "TORY": "TORY BURCH", "VALEN": "VALENTINO", "VERSA": "VERSACE", "VICKYT": "VICKY TIEL",
  "VICTS": "VICTORIAS SECRET", "HUGO BOSS": "HUGO BOSS", "VS": "VICTORIAS SECRET",
  // Owner 18:51 CT: "m malul is michael malul".
  "M.MALUL": "MICHAEL MALUL", "M MALUL": "MICHAEL MALUL", "MALUL": "MICHAEL MALUL", "MICHAEL MALUL": "MICHAEL MALUL",
  "BURBE": "BURBERRY", "BEILISH": "BILLIE EILISH", "SALVATORE FERREGAMO": "SALVATORE FERRAGAMO", "CHRISTIAN AUDIGIER": "ED HARDY",
  "G.ARMANI": "GIORGIO ARMANI", "G ARMANI": "GIORGIO ARMANI", "H.B": "HUGO BOSS", "J.CHOO": "JIMMY CHOO", "J CHOO": "JIMMY CHOO",
  "JIMMI CHOO": "JIMMY CHOO", "JINNY CHOO": "JIMMY CHOO", "MER-BENZ": "MERCEDES BENZ", "MER BENZ": "MERCEDES BENZ", "MERCEDES-BENZ": "MERCEDES BENZ",
  "BENETON": "BENETTON", "TOOMY": "TOMMY HILFIGER", "BVLGARY": "BVLGARI", "CAROLINA H": "CAROLINA HERRERA", "A.GRAND": "ARIANA GRANDE",
  "A. GRANDE": "ARIANA GRANDE", "A GRANDE": "ARIANA GRANDE", "ARIANA G": "ARIANA GRANDE", "CRISTIANO R": "CRISTIANO RONALDO",
  "CRITIANO RONALDO": "CRISTIANO RONALDO", "B. S": "BRITNEY SPEARS", "LOLITA LEMPICK": "LOLITA LEMPICKA",
};

export function canonicalBrand(raw: string, extra: Record<string, string> = {}): string {
  // Apostrophes and trailing dots are spelling noise: VICTORIA'S = VICTORIAS, FABERGE CO. = FABERGE CO.
  // L.122 (owner 12-11 20:37 CT "items should not exist twice"): a vendor column that prints "- CAROLINA HERRERA" made a
  // second CAROLINA HERRERA house (56 items measured with a brand starting in a dash or symbol). Leading / trailing symbols
  // are never part of a house name.
  const s = cleanSpaces(stripAccents(String(raw ?? "")).toUpperCase().replace(/[`’']/g, "").replace(/\.$/, "")).replace(/^[^A-Z0-9]+/, "").replace(/[^A-Z0-9.)]+$/, "");
  if (!s) return "";
  return extra[s] ?? BUILTIN_BRAND_ALIASES[s] ?? s;
}

/* ---------------- words ---------------- */

/** L.161: a house's short forms that are separate product lines, never the house abbreviation (owner 12-12 16:59 CT: "CH by Carolina
 *  Herrera and the other is the Herrera man — make sure not to confuse"). "CH MEN" = CH Men; "HERRERA MEN" = Herrera for Men. */
// L.163: Tommy, DKNY, Ferragamo, Perry are products too (owner 12-12 17:58 CT "any and all items that have issues").
export const PRODUCT_LINE_SHORTS: Record<string, readonly string[]> = { "CAROLINA HERRERA": ["CH", "HERRERA"], "HUGO BOSS": ["HUGO", "BOSS"], "TOMMY HILFIGER": ["TOMMY"], "DONNA KARAN": ["DKNY"], "SALVATORE FERRAGAMO": ["FERRAGAMO", "SAL F"], "PERRY ELLIS": ["PERRY"] };
const GENDER_WORDS: Record<string, Gender> = {
  W: "W", L: "W", WOMAN: "W", WOMEN: "W", WOMENS: "W", LADY: "W", LADIES: "W", MUJER: "W", MUJERES: "W",
  DAMA: "W", DAMAS: "W", SENORA: "W", SENORAS: "W", FEMENINO: "W", FEMENINA: "W", FEM: "W", WMN: "W", WM: "W", WOM: "W",
  M: "M", MAN: "M", MEN: "M", MENS: "M", HOMBRE: "M", HOMBRES: "M", CABALLERO: "M", CABALLEROS: "M",
  SENOR: "M", MASCULINO: "M", VARON: "M", MASC: "M",
  U: "U", UNISEX: "U", UNISEXO: "U",
  // HER / HIM are NOT gender words: "BURBERRY HER", "GUCCI GUILTY POUR HIM" are fragrance names.
};

/**
 * Owner 2026-11-12: "detect her / hers as woman and his / him as men … in BURBERRY BRIT HER it is recommending for
 * him". These words stay IN the name (they name the fragrance) but tell the gender when nothing else does.
 */
const NAME_GENDER_HINT: Record<string, Gender> = { HER: "W", HERS: "W", ELLE: "W", SHE: "W", HIM: "M", HIS: "M", LUI: "M", HE: "M" };
/** Gender a name implies by its own words (HER, HIM, POUR FEMME …), or "" when it names none. */
export function genderHintOf(text: string): Gender {
  let g: Gender = "";
  for (const w of String(text ?? "").toUpperCase().split(/[^A-Z]+/)) {
    if (NAME_GENDER_HINT[w]) g = NAME_GENDER_HINT[w];
    else if (w === "FEMME") g = "W";
    else if (w === "HOMME") g = "M";
    else if (w === "UNISEX" || w === "UNISEXO") g = "U";
  }
  return g;
}

/**
 * Name words vendors spell more than one way — each maps to ONE spelling for the identity key, so
 * "CK ONE" = "CK 1", "CK B" = "CK BE" = "CK BEE", "ONE MILLION" = "1 MILLION". Display keeps the vendor's words.
 */
export const SAME_NAME_WORD: Record<string, string> = {
  ONE: "1", TWO: "2", THREE: "3", FOUR: "4", FIVE: "5", SIX: "6", SEVEN: "7", EIGHT: "8", NINE: "9", TEN: "10",
  ELEVEN: "11", TWELVE: "12", TWENTY: "20", HUNDRED: "100",
  FIRST: "1ST", SECOND: "2ND", THIRD: "3RD",
  B: "BE", BEE: "BE",
};

/** Variant/color words that stay in the name when they appear inside parentheses (E10 2026-12-10).
 * ORANGE only: items like "REY REYES ORANGE" have the color in the DB item name. BLACK/BLUE/etc.
 * in parens are colorway descriptions not in the item master — keeping them causes key mismatches. */
const VARIANT_IN_PAREN = new Set(["ORANGE"]);
/** Type/unit words that open a SET component list in parens — not a name ("(EDP 75ML + BL…)").
 * Any paren that opens with one of these is stripped; any other uppercase word is kept as a component name. */
const PAREN_COMPONENT_SKIP = new Set(["EDP", "EDT", "PARFUM", "COLOGNE", "EAU", "SPR", "SPRAY", "BL", "GEL", "PC", "PCS", "FOR", "SET"]);

/** Words that never help name a fragrance. POUR/HOMME/FEMME are kept as gender, not name. */
const NOISE = new Set([
  "SP", "SPR", "SPRAY", "VAPO", "VAPORISATEUR", "NATURAL", "NAT", "FOR", "THE", "BY", "DE", "DI", "LA", "LE",
  "EAU", "TOILETTE", "COLOGNE", "PARFUM", "PERFUME", "FRAGRANCE", "NEW", "PACK", "USA", "LI",
  "BOX", "BOXED", "BYBOX", "PCS", "PC", "OZ", "ML", "FL", "&", "AND", "Y", "EN", "POUR", "HOMME", "TST", "TSTR",
  "SPL", "VIAL", "CAP", "NO", "TESTER", "TESTERS", "ONLY",
  // L.113 (12-10, every vendor line tested): the UNBOX word already makes the line a tester (owner M5); left in the name it filed
  // 273 items as "BEBE UNBOX", "273 UNBOX" — 126 of them as regular bottles. It is a flag, never a name word.
  "UNBOX", "UNBOXED", "UNB", "UB", "TES",
]);
/** NOISE words that ARE part of a name when they lead it (e.g. "LA BOMBA", "LE MALE", "EAU SO FRESH"). */
const KEEP_WHEN_FIRST = new Set(["LA", "LE", "EAU", "THE", "Y"]);

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}
function cleanSpaces(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/* ---------------- size ---------------- */

/** Ounce sizes on vendor lists → the bottle's real ml. 3.3 and 3.4 are both the 100 ml bottle. */
const OZ_TO_ML: Array<[number, number]> = [
  // L.114 (12-10, HAZ vials "PARFUMS DE MARLY … 0.05OZ … VIALS" read 1 ml against 1.5 ml items, 20 lines): sample sizes.
  [0.04, 1.2], [0.05, 1.5], [0.06, 2], [0.08, 2.5], [0.1, 3],
  [0.17, 5], [0.25, 7.5], [0.33, 10], [0.5, 15], [0.68, 20], [1.0, 30], [1.3, 40], [1.35, 40], [1.6, 50], [1.7, 50],
  [2.0, 60], [2.5, 75], [2.6, 80], [2.7, 80], [3.0, 90], [3.04, 90], [3.1, 90], [3.3, 100], [3.4, 100], [3.5, 100],
  [3.6, 110], [3.7, 110], [4.0, 120], [4.05, 120], [4.2, 125], [5.0, 150], [5.1, 150], [6.0, 180], [6.7, 200],
  [6.8, 200], [8.0, 236], [8.4, 250], [10.0, 300], [16.9, 500],
];
const STD_ML = [5, 7.5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 65, 70, 75, 80, 85, 90, 100, 110, 118, 120, 125, 150,
  160, 180, 200, 236, 250, 300, 500];

export function ozToMl(oz: number): number {
  // The closest printed ounce wins (L.114: 0.05 oz sat within 0.011 of 0.04 and read 1.2 ml).
  let best: [number, number] | null = null;
  for (const e of OZ_TO_ML) if (Math.abs(e[0] - oz) < 0.011 && (!best || Math.abs(e[0] - oz) < Math.abs(best[0] - oz))) best = e;
  if (best) return best[1];
  return snapMl(oz * 29.5735);
}
export function exactMl(ml: number): number {
  return Math.round(ml * 10) / 10;
}
export function snapMl(ml: number): number {
  let best = ml, d = Infinity;
  for (const v of STD_ML) { const dd = Math.abs(v - ml); if (dd < d) { d = dd; best = v; } }
  return d <= Math.max(2, ml * 0.04) ? best : Math.round(ml);
}

/** Finds the bottle size in a line. Returns the ml and the text span to remove from the name. */
export function parseSize(text: string): { ml: number | null; spans: RegExp[] } {
  const s = text.toUpperCase();
  let m = s.match(/(\d+(?:\.\d+)?)\s*ML\b/);
  // A size written in ML is the size, exactly as written (4 ML mini, 1.2 ML vial). Only ounce sizes are converted
  // and snapped to the bottle they mean.
  if (m) return { ml: exactMl(parseFloat(m[1])), spans: [/(\d+(?:\.\d+)?)\s*ML\b/] };
  m = s.match(/(\d*\.?\d+)\s*(?:FL\.?\s*)?OZ\b/);
  if (m) return { ml: ozToMl(parseFloat(m[1])), spans: [/(\d*\.?\d+)\s*(?:FL\.?\s*)?OZ\b/] };
  // E7 (2026-12-10): a decimal immediately before BODY MIST is the bottle size; "2.0 8.0 BODY MIST" → 8.0oz=236ml.
  m = s.match(/(?:^|[\sA-Z])(\d{1,2}\.\d{1,2})(?=\s+BODY\s*MIST\b)/);
  if (m) return { ml: ozToMl(parseFloat(m[1])), spans: [/(\d{1,2}\.\d{1,2})(?=\s+BODY\s*MIST\b)/] };
  // A bare decimal ("212 3.4 EDT L", "SEXY MUJER 3.3") is an ounce size. Whole numbers are names (212, 360, 1881).
  // L.114: "12.12" is Lacoste's product name (L.12.12), never 12.12 oz ("LACOSTE L 12.12 NOIR MEN 3.3 EDT" read 358 ml).
  // Other large decimals stay sizes: "BHARARA KING M 34.0" is the 1-litre bottle (owner-approved gold line).
  // L.116 (12-10, every vendor line): "THANK U NEXT 2.0 3.4 EDP", "CLOUD 2.0 INTENSE 3.4", "COSMIC 2.0 3.3" — a "N.0" printed
  // before another decimal is the product's version; the later decimal is the bottle (5 vendors' 3.4 oz read as 60 ml).
  const bare = [...s.matchAll(/(?:^|[\sA-Z])(\d{1,2}\.\d{1,2})(?=\s|$|[A-Z(])/g)].filter((mm) => mm[1] !== "12.12");
  if (bare.length > 1 && /^\d\.0$/.test(bare[0]![1]!)) bare.shift();
  for (const mm of bare) {
    const v = parseFloat(mm[1]!);
    const lit = mm[1]!.replace(".", "\\.");
    return { ml: ozToMl(v), spans: [new RegExp(`(?<![\\d.])${lit}(?=\\s|$|[A-Z(])`)] };
  }
  return { ml: null, spans: [] };
}

/* ---------------- type ---------------- */

function parseConc(s: string): { conc: Conc; remove: RegExp[] } {
  const rules: Array<[RegExp, Conc]> = [
    [/\bEXTRAIT( DE PARFUM)?\b/, "EXTRAIT"],
    [/\bEAU DE PARFUM\b|\bEAU DE PERFUME\b|\bEDP\b|\bE\.D\.P\b/, "EDP"],
    [/\bEAU DE TOILETTE\b|\bEDT\b|\bE\.D\.T\b/, "EDT"],
    [/\bEAU DE COLOGNE\b|\bEDC\b/, "EDC"],
    [/\bBODY MIST\b|\bHAIR MIST\b|\bMIST\b/, "MIST"],
    [/\bPARFUM\b|\bPERFUME\b/, "PARFUM"],
  ];
  // L.105 (12-10, measured): "LE PARFUM" names the product (YSL Libre Le Parfum, Armani My Way Le Parfum, Chloé Le Parfum, YSL Y Le Parfum).
  // Vendors still print "EDP" after it ("YSL LIBRE LE PARFUM 3.0 EDP W"); the trailing EDP read it as the plain EDP and put the Le Parfum
  // barcode on the EDP item. Le Parfum wins.
  // Scoped to the houses whose Le Parfum is a parfum (barcode-proven 12-10: YSL Libre / Y, Armani My Way). JPG Le Beau Le Parfum is an
  // EDP Intense and Lolita Lempicka / Nina Ricci "Le Parfum" are EDPs — their printed type stays.
  if (/\bLE PARFUM\b/.test(s) && /\b(?:YSL|YVES SAINT LAURENT|ARMANI|GIORGIO ARMANI|EMPORIO ARMANI)\b/.test(s))
    return { conc: "PARFUM", remove: [/\bLE PARFUM\b/, /\bEAU DE PARFUM\b|\bEDP\b|\bE\.D\.P\b/] };
  for (const [re, c] of rules) if (re.test(s)) return { conc: c, remove: [re] };
  return { conc: "", remove: [] };
}

/** Owner 2026-11-14: "if one shows 100ml and another 105 or 120, its ok, but if one description has 100ml, it should
 *  not suggest the 60ml or 30ml." Two known sizes are the same bottle only within 25% of the larger one
 *  (100 ↔ 105 / 120 yes; 100 ↔ 75 / 60 / 30 no). An unknown size never blocks. */
export function sizesFar(a: number | null | undefined, b: number | null | undefined): boolean {
  if (a == null || b == null || a <= 0 || b <= 0) return false;
  return Math.abs(a - b) / Math.max(a, b) > 0.25;
}

/* ---------------- flags ---------------- */

const FLAG_RULES: Array<[RegExp, string]> = [
  // E-READ fix 1 (2026-12-10): UNBOX / UB / U/B → TESTER (owner M5: unboxed = tester).
  [/\bTESTERS?\b|\bTSTR?\b|\(T\)|\bUNBOX\w*\b|\bUNB\b|\bU\/B\b|\bUB\b|\bTES$/, "TESTER"],
  [/\bLOTION\b|\bSHOWER GEL\b|\bBATH\b|\bDEO(DORANT)?\b|\bAFTER ?SHAVE\b|\bBALM\b|\bBODY SPRAY\b|\bBODY CREAM\b|\bHAIR\b|\bSOAP\b|\bSHAMPOO\b|\bLIPSTICK\b|\bLIP GLOSS\b|\bMASCARA\b|\bEYELINER\b|\bFOUNDATION\b|\bMAKE[ -]?UP\b(?!\s*(?:POUCH|BAG|CASE)\b)|\bNAIL POLISH\b|\bSKIN ?CARE\b|\bSERUM\b|\bSCRUB\b/, "BODY"],
  // L.93 (12-10): GOOD GIRL BLUSH EDP,
  // ANGEL BLUSH EDP, J ICE CREAM EDP, MONTALE POWDER FLOWERS EDP are perfumes (measured: 117 items filed as body products).
  // BLUSH alone is a perfume name in this trade (GOOD GIRL BLUSH, MOD BLUSH, CORAL BLUSH — 92 items), never a cosmetic;
  // CREAM / POWDER are a body piece inside a set ("+3.3oz HYDRATING CREAM") or on a line that names no fragrance type.
  [/^(?!.*\b(?:EDP|EDT|EDC|PARFUM|EXTRAIT|EAU DE|COLOGNE)\b).*(?:\bCREAM\b|\bPOWDER\b)|\+.*\b(?:CREAM|POWDER)\b/, "BODY"],
  // Not a fragrance and not a cosmetic: blotters, bags, backpacks and other store/gift items ("various").
  [/\bBLOTTERS?\b|\bBAGS?\b|\bBACKPACKS?\b|\bPOUCH(ES)?\b|\bTOTES?\b|\bKEY ?CHAINS?\b|\bUMBRELLAS?\b|\bWALLETS?\b|\bDISPLAYS?\b|\bPOSTERS?\b|\bMIRRORS?\b|\bCANDLES?\b|\bTOWELS?\b|\bCASES?\b|\bGIFT BOX(ES)?\b|\bSTRIPS?\b|\bDOPP KIT\b|\bSHAKER\b|\bHAIR ?CLIPS?\b|\bREUSABLE BOTTLE\b/, "VARIOUS"],
  [/\bCONCENTRATED\b|\bPERFUME OIL\b|\bATTAR\b/, "OIL"],
  // A set is also a CANISTER, a TRIO, a COFFRET, "4X25ML" or any "<n>PCS" (owner 2026-11-14 18:23 CT: "you did not
  // extract some sets correctly" — 360 CORAL W CANISTER, 360 W TRIO, MARVEL 4X25ML COFFRET, GUESS 3PCS ET).
  [/\b\d+\s*PCS?\b\s*SET\b|\bGIFT SET\b|\bSET\b|\b[2-9]\s*PCS?\b|\bDUO\s*(?:KIT|SET|\+)|\bPURSE SPRAY\s*\+|\+\s*SG\s*\d|\bCANISTERS?\b|\bTRIO\b|\bCOF+R?FRETS?\b|\bCOFFRETS?\b|\b\d+\s*X\s*\d+(?:\.\d+)?\s*ML\b/, "SET"],
  [/\bMINI\b|\bMINIATURE\b/, "MINI"],
  // E-READ fix 2 (2026-12-10): REFIL (vendor cut-off) → REFILL flag; \bREFILL?\b catches both spellings.
  [/\bREFILL?\b|\bRECARGA\b/, "REFILL"],
  [/\bBOX DAMAGE\b|\bDAMAGED?\b|\bDMG\b/, "DAMAGED"],
  // E-READ fix 1 cont.: NO BOX / SIN CAJA also map to TESTER per owner M5. UNBOXED/UNBOX are covered by the TESTER rule above.
  // B7: PROBADOR (Spanish: tester/prober) = TESTER.
  [/\bNO BOX\b|\bSIN CAJA\b|\bPROBADOR\b/, "TESTER"],
];
// "REFILLABLE" is the bottle design, not a refill — it stays out of REFILL on purpose (\bREFILL\b).

/* ---------------- main ---------------- */

export type IdentityInput = {
  description: string;
  brand?: string | null;
  size?: string | null;      // a separate size column, when the list has one
  gender?: string | null;    // a separate gender column ("Men", "Women")
  type?: string | null;      // a separate type column
  /** The list's section header the line sits under ("WOMEN", "MEN", "SETS MEN", "TESTERS WOMEN").
   *  Its gender / SET / TESTER / MINI apply when the line itself does not say. */
  section?: string | null;
  brandAliases?: Record<string, string>;
  /** Fragrance-name → brand cross-reference (nameBrandIndex) for lines that name no brand. Defaults to the one the
   *  desk loaded from every vendor's items (setNameBrands). */
  nameBrands?: Record<string, string>;
};

/**
 * Owner 2026-11-14 18:23 CT, on the ESPERANZA list: a fragrance name can BE the brand's signature — the line names no
 * brand, the name tells it ("212" Carolina Herrera, "360" Perry Ellis, "POLO" Ralph Lauren, "SPIDERMAN" Marvel,
 * "HALLOWEEN" J. del Pozo, "FANCY" Jessica Simpson, "HOT" / "COLD" Benetton). These words stay in the name; they only
 * give the brand when nothing else does. Each line is the owner's own correction.
 */
export const NAME_BRAND_HINTS: Record<string, string> = {
  "PARADISO INFERNO": "BENETTON", "LAPIDUS": "TED LAPIDUS", "PARADIGME": "PRADA", "HISTORIA DE AMOR": "AUBUSSON", "HISTORIA D AMOUR": "AUBUSSON", "INVICTUS": "PACO RABANNE",
  "212": "CAROLINA HERRERA", "360": "PERRY ELLIS", "360RED": "PERRY ELLIS", "PORTFOLIO": "PERRY ELLIS",
  "POLO": "RALPH LAUREN", "RALPH CLUB": "RALPH LAUREN", "RALPHS CLUB": "RALPH LAUREN",
  "SUNFLOWERS": "ELIZABETH ARDEN", "WHITE DIAMONDS": "ELIZABETH TAYLOR", "WHITE TEA": "ELIZABETH ARDEN", "RED DOOR": "ELIZABETH ARDEN",
  "PRINCESS": "DISNEY", "FROZEN": "DISNEY", "MICKEY": "DISNEY", "MINNIE": "DISNEY",
  "SPIDERMAN": "MARVEL", "SPIDER MAN": "MARVEL", "IRON MAN": "MARVEL", "CAPTAIN AMERICA": "MARVEL", "DEADPOOL": "MARVEL",
  "AVENGERS": "MARVEL", "HULK": "MARVEL", "THOR": "MARVEL", "BLACK PANTHER": "MARVEL", "MARVEL": "MARVEL",
  "STALLION": "EMPER", "UNFORGIVABLE": "SEAN JOHN", "UNTOLD": "ARMAF", "YOUTH DEW": "ESTEE LAUDER", "Z 14": "HALSTON",
  "SUNG": "ALFRED SUNG", "VIVA LA JUICY": "JUICY COUTURE", "VOLUPTE": "OSCAR DE LA RENTA", "MR BURBERRY": "BURBERRY",
  "MY BURBERRY": "BURBERRY", "PASHA": "CARTIER", "FANCY": "JESSICA SIMPSON", "HOT": "BENETTON", "COLD": "BENETTON",
  "HALLOWEEN": "JESUS DEL POZO", "HALOWEEN": "JESUS DEL POZO", "ACQUA DI GIO": "GIORGIO ARMANI", "ACQUA DI GIOIA": "GIORGIO ARMANI",
  "CURIOUS": "BRITNEY SPEARS", "CURIOS": "BRITNEY SPEARS", "FANTASY": "BRITNEY SPEARS", "DRAKKAR": "GUY LAROCHE", "ANGEL": "MUGLER",
  "ALIEN": "MUGLER", "GREY FLANNEL": "GEOFFREY BEENE", "AMAZING": "BILL BLASS",
  // Owner 18:48 CT: "those without brands, signorina, uomo, are ferragamo".
  "SIGNORINA": "SALVATORE FERRAGAMO", "SIGORINA": "SALVATORE FERRAGAMO", "UOMO": "SALVATORE FERRAGAMO",
  // Owner 2026-11-16 11:59 CT: signature names that tell the house when the line names none.
  "5TH AVENUE": "ELIZABETH ARDEN", "FIFTH AVENUE": "ELIZABETH ARDEN", "GREEN TEA": "ELIZABETH ARDEN", "ARDEN BEAUTY": "ELIZABETH ARDEN",
  "WHITE DIAMOND": "ELIZABETH ARDEN", "W DIAMONDS": "ELIZABETH ARDEN", "SPARKLING WHITE DIAMONDS": "ELIZABETH ARDEN",
  "DIAMONDS & RUBIES": "ELIZABETH TAYLOR", "DIAMONDS & SAPHIRES": "ELIZABETH TAYLOR", "DIAMONDS&RUBIES": "ELIZABETH TAYLOR",
  "DIAMONDS&ESMERALD": "ELIZABETH TAYLOR", "PASSION": "ELIZABETH TAYLOR",
  "222": "CAROLINA HERRERA", "CAROLINA": "CAROLINA HERRERA", "CH CH": "CAROLINA HERRERA", "GOOD GIRL": "CAROLINA HERRERA",
  "STITCH": "DISNEY", "TSUM TSUM": "DISNEY", "PRINCESS ARIEL": "DISNEY", "WINNIE POOH": "DISNEY", "CARS": "DISNEY", "CAR JACKSON": "DISNEY",
  "CARS JACKSON": "DISNEY", "SPONGE": "NICKELODEON", "SPONGEBOB": "NICKELODEON",
  "COOL WATER": "DAVIDOFF", "ANAIS ANAIS": "CACHAREL", "NOA": "CACHAREL", "AMOR AMOR": "CACHAREL",
  "MISS DIOR": "DIOR", "JADORE": "DIOR", "J'ADORE": "DIOR", "TERRE D HERMES": "HERMES", "TERRE D": "HERMES",
  "OBSESSION": "CALVIN KLEIN", "ESCAPE": "CALVIN KLEIN", "ETERNITY": "CALVIN KLEIN", "EUPHORIA": "CALVIN KLEIN",
  "HAPPY": "CLINIQUE", "PLEASURES": "ESTEE LAUDER", "PLEASURE BLOOM": "ESTEE LAUDER", "PLEASURE INTENSE": "ESTEE LAUDER",
  "BEAUTIFUL": "ESTEE LAUDER", "INTUITION": "ESTEE LAUDER", "TRESOR": "LANCOME", "LA VIE EST BELLE": "LANCOME", "MAGNIFIQUE": "LANCOME",
  "LIGHT BLUE": "DOLCE & GABBANA", "FLOWER BOMB": "VIKTOR & ROLF", "FLOWERBOMB": "VIKTOR & ROLF", "SPICEBOMB": "VIKTOR & ROLF",
  "CHARLIE": "REVLON", "CABOTINE": "GRES", "QUORUM": "ANTONIO PUIG", "TABOO": "DANA", "ORGANZA": "GIVENCHY", "AMARIGE": "GIVENCHY",
  "SHI": "ALFRED SUNG", "BORA BORA": "LIZ CLAIBORNE", "SPARK": "LIZ CLAIBORNE", "CURVE": "LIZ CLAIBORNE",
  "9PM": "AFNAN", "9AM": "AFNAN", "SUPREMACY": "AFNAN", "HAWAS": "RASASI", "BARAKKAT": "FRAGRANCE WORLD",
  "ROME EXTRADOSE": "BHARARA", "ROME POUR HOMME": "BHARARA", "ROME PARADOXE": "BHARARA", "GAME OF SPADE": "JO MILANO",
  "GAME OF SPADES": "JO MILANO", "ENCORE": "LUNICHE", "AZIZA": "LUNICHE", "AUTOGRAPH": "LUNICHE", "FUSTAQ": "LUNICHE",
  "TUFAAH": "LUNICHE", "LUMINOUS": "PATEK MAISON", "PRISME": "PATEK MAISON", "MERAKAI": "PATEK MAISON",
  "AURA SWAROVSKI": "SWAROVSKI", "UNBREAKABLE LOVE": "KHLOE & LAMAR", "UNBREAKABLE BOND": "KHLOE & LAMAR",
  "MINAJESTY": "NICKI MINAJ", "CHOCO MUSK": "AL REHAB", "INSURRECTION": "REYANE TRADITION", "TERRITOIRE": "BOUCHERON",
  "SOMEDAY": "JUSTIN BIEBER", "FANCY LOVE": "JESSICA SIMPSON", "GIRLFRIEND": "JUSTIN BIEBER", "WONDERSTRUCK": "TAYLOR SWIFT",
  "HILLARY WITH LOVE": "HILARY DUFF", "WITHLOVE": "HILARY DUFF", "TOUCH FRED HAY": "FRED HAYMAN", "DECLARATION": "CARTIER",
  "STRONGER WITH YOU": "GIORGIO ARMANI", "CODE": "GIORGIO ARMANI", "ARMANI CODE": "GIORGIO ARMANI",
  "SAUVAGE": "DIOR", "ALLURE": "CHANEL", "COCO": "CHANEL", "BLEU DE CHANEL": "CHANEL",
  // E-READ fix 4 (2026-12-10): "I WANT CHOO" is a Jimmy Choo fragrance (not JUICY COUTURE via nameBrands).
  "I WANT CHOO": "JIMMY CHOO",
};
let DESK_NAME_BRANDS: Record<string, string> = {};
/** The desk's cross-reference, loaded from every vendor's items (PCA, MTZ, JIZAN, NANDANSONS …). */
export function setNameBrands(m: Record<string, string>): void { DESK_NAME_BRANDS = m; identityGeneration += 1; }
/** Product phrase → house learned from the item master (product-house.ts), for lines that print the product, not the house. */
let DESK_PRODUCT_HOUSES: ProductHouseIndex | null = null;
export function setProductHouses(x: ProductHouseIndex | null): void { DESK_PRODUCT_HOUSES = x; identityGeneration += 1; }
/** The house a text names through its product (no house printed), from the desk's learned product phrases. */
export function productHouseOf(text: string): string {
  const up = applyNicknames(stripAccents(text).toUpperCase());
  return famousHouse(up, (h) => !DESK_BRANDS.length || DESK_BRANDS.includes(h)) || houseFromProduct(up, DESK_PRODUCT_HOUSES);
}
/** Bumped whenever identify()'s shared brand tables change, so a cache of identify() answers knows to start over. */
let identityGeneration = 0;
export function identifyGeneration(): number { return identityGeneration; }
const GENERIC_NAME_WORDS = new Set(["BLUE", "BLACK", "WHITE", "RED", "GOLD", "PINK", "ROSE", "NOIR", "LOVE", "SEXY", "SPORT", "INTENSE",
  "NIGHT", "OUD", "MUSK", "AMBER", "PURE", "CLASSIC", "ORIGINAL", "FRESH", "LIGHT", "DARK", "HOMME", "FEMME", "MAN", "MEN", "WOMAN",
  "WOMEN", "GIRL", "BOY", "BODY", "MIST", "SET", "MINI", "TESTER", "EDT", "EDP", "PARFUM", "COLOGNE", "SPRAY", "NEW", "THE", "DE", "LA",
  "LE", "EAU", "POUR", "FOR", "MY", "MR", "MISS", "ONE", "1", "2", "3", "4", "5", "COLLECTION", "EDITION", "ELIXIR", "ABSOLU", "EXTREME",
  "ROYAL", "PRIVE", "SILVER", "GREEN", "PURPLE", "ORANGE", "VELVET", "SECRET", "DREAM", "GOOD", "BAD", "WILD", "CHERRY", "VANILLA", "COCONUT"]);
/**
 * Cross-reference every brand from every vendor's lists (owner 18:25 CT: "you should have used a cross reference to
 * check all brands from all lists from pca, mtz, etc"): the first 1–3 words of each item's fragrance name, kept only
 * when ONE brand owns them across the whole item master. A single word must be 3+ characters and not a generic word.
 */
export function nameBrandIndex(items: ReadonlyArray<{ brand: string; name: string }>, aliases: Record<string, string> = {}): Record<string, string> {
  const canon = items.map((it) => ({ brand: canonicalBrand(it.brand, aliases), name: it.name }));
  const count = new Map<string, number>();
  for (const c of canon) if (c.brand) count.set(c.brand, (count.get(c.brand) ?? 0) + 1);
  // A name that starts with ANY brand's first word ("BURBERRY HER" filed under a misspelled "BURBE", "GUESS UOMO"
  // filed under "SALVATORE FERREGAMO" — measured live 11-14) never teaches a brand: the line's own brand reads it.
  const brandFirst = new Set<string>([...count.keys(), ...Object.keys(BUILTIN_BRAND_ALIASES), ...Object.values(BUILTIN_BRAND_ALIASES)]
    .map((b) => b.toUpperCase().replace(/[^A-Z0-9&]+/g, " ").trim().split(" ")[0]!).filter((w) => w.length >= 3));
  const seen = new Map<string, Map<string, number>>();
  for (const c of canon) {
    if (!c.brand || (count.get(c.brand) ?? 0) < 3) continue; // a brand on 1–2 items is too thin to teach anything
    const bw = new Set(c.brand.split(" "));
    const w = String(c.name ?? "").toUpperCase().replace(/'/g, "").replace(/[^A-Z0-9&]+/g, " ").trim().split(" ").filter((x) => x && !bw.has(x));
    if (!w.length || brandFirst.has(w[0]!)) continue;
    for (let n = 1; n <= Math.min(3, w.length); n++) {
      const ph = w.slice(0, n).join(" ");
      if (n === 1 && (ph.length < 3 || GENERIC_NAME_WORDS.has(ph))) continue;
      const m = seen.get(ph) ?? new Map<string, number>();
      m.set(c.brand, (m.get(c.brand) ?? 0) + 1); seen.set(ph, m);
    }
  }
  const out: Record<string, string> = {};
  for (const [ph, m] of seen) {
    // One brand owns the phrase — or so dominates it that the others are a different product line sharing a
    // word ("DAISY": MARC JACOBS 47 items, DISNEY "Daisy Duck" 2 — measured live 11-15): 5+ items and at least
    // ten times every other brand together.
    const ranked = [...m].sort((a, b) => b[1] - a[1]);
    const rest = ranked.slice(1).reduce((t, [, k]) => t + k, 0);
    if (m.size !== 1 && !(ranked[0]![1] >= 5 && ranked[0]![1] >= 10 * rest)) continue;
    const [b, n] = ranked[0]!;
    if (!ph.includes(" ") && n < 2) continue; // one word must be seen on 2+ items of that brand
    out[ph] = b;
  }
  return out;
}
let DESK_BRANDS: string[] = [];
/** Every brand the item master carries on 5+ items — read wherever it sits in a line that names no other brand. */
export function setDeskBrands(b: string[]): void { DESK_BRANDS = b; identityGeneration += 1; }
function brandFromName(words: readonly string[], idx: Record<string, string>): string {
  for (let n = Math.min(3, words.length); n >= 1; n--) {
    const ph = words.slice(0, n).join(" ");
    const hit = NAME_BRAND_HINTS[ph] ?? idx[ph];
    if (hit) return hit;
  }
  return "";
}

/**
 * Department codes vendors put in a column instead of a header. Read from the real Perfume Center of
 * America list of 2026-11-10 (each code checked against its lines): SM/SW are sets, MTST/WTST testers,
 * MMI/WMI minis, MDED/WDED deodorant & body spray, WB/L lotion, MA/S aftershave, MS/G WS/G shower gel,
 * XM/XW box-damage, OIL concentrated oil. Codes not listed here are read as words, never guessed.
 */
const DEPT_CODES: Record<string, { gender: Gender; flags: string[] }> = {
  M: { gender: "M", flags: [] }, W: { gender: "W", flags: [] }, U: { gender: "U", flags: [] }, UNI: { gender: "U", flags: [] },
  SM: { gender: "M", flags: ["SET"] }, SW: { gender: "W", flags: ["SET"] },
  MTST: { gender: "M", flags: ["TESTER"] }, WTST: { gender: "W", flags: ["TESTER"] },
  MMI: { gender: "M", flags: ["MINI"] }, WMI: { gender: "W", flags: ["MINI"] },
  MDED: { gender: "M", flags: ["BODY"] }, WDED: { gender: "W", flags: ["BODY"] },
  "WB/L": { gender: "W", flags: ["BODY"] }, "MA/S": { gender: "M", flags: ["BODY"] },
  "MS/G": { gender: "M", flags: ["BODY"] }, "WS/G": { gender: "W", flags: ["BODY"] },
  XM: { gender: "M", flags: ["DAMAGED"] }, XW: { gender: "W", flags: ["DAMAGED"] },
  OIL: { gender: "", flags: ["OIL"] },
};

/** Reads a section header: "SETS WOMEN" → { gender: "W", flags: ["SET"] }. */
export function readSection(section: string | null | undefined): { gender: Gender; flags: string[] } {
  const s = stripAccents(String(section ?? "")).toUpperCase().trim();
  if (!s) return { gender: "", flags: [] };
  if (DEPT_CODES[s]) return { gender: DEPT_CODES[s].gender, flags: [...DEPT_CODES[s].flags] };
  let gender: Gender = "";
  for (const w of s.split(/[^A-Z]+/)) if (GENDER_WORDS[w] && w.length > 1) gender = GENDER_WORDS[w];
  const flags: string[] = [];
  // L.99 (12-10): HK's "GIFT WITH PURCHASE" section is the free-gift aisle (bags, pouches, purse sprays) — not a set; it filed
  // 268 single gifts as SET (my-lists line test). "GIFT SET" / "GIFT" alone still mean a set.
  if (/\bSETS?\b|\bGIFT\b(?!\s+WITH\s+PURCHASE)|\bESTUCHES?\b/.test(s)) flags.push("SET");
  if (/\bTESTERS?\b/.test(s)) flags.push("TESTER");
  if (/\bMINIS?\b|\bMINIATURES?\b/.test(s)) flags.push("MINI");
  // L.108: HK's "TREATMENTS" and "BODY PRODUCTS" aisles are skin care / body — never a perfume bottle.
  if (/\bTREATMENTS?\b|\bBODY\b|\bSKIN ?CARE\b/.test(s)) flags.push("BODY");
  return { gender, flags };
}

const spellingsCache = new WeakMap<Record<string, string>, { list: string[][]; has: Set<string>; desk: string[]; n: number; multiByCanon: Map<string, string[][]> }>();
const EMPTY_ALIASES: Record<string, string> = {};
/** Every brand spelling (built-in aliases, the desk's aliases, their brands, the item master's brands), longest first. */
function spellingsFor(aliases: Record<string, string>): { list: string[][]; has: Set<string>; multiByCanon: Map<string, string[][]> } {
  const key = aliases ?? EMPTY_ALIASES;
  const hit = spellingsCache.get(key);
  // The match index adds item brands to its alias object as it loads — a changed size rebuilds the list.
  const n = Object.keys(key).length;
  if (hit && hit.desk === DESK_BRANDS && hit.n === n) return hit;
  const known = [...Object.keys({ ...BUILTIN_BRAND_ALIASES, ...key }), ...DESK_BRANDS];
  const values = Object.values({ ...BUILTIN_BRAND_ALIASES, ...key });
  const all = [...new Set([...known, ...values])];
  const list = all.map((x) => x.split(" ")).sort((a, b) => b.length - a.length);
  // Speed (measured 11-16: 10 of 14 s of a cold List-analysis build): every line with a brand asked canonicalBrand of
  // every multi-word spelling (~800) to find that brand's own spellings. Read once per alias set, in list order.
  const multiByCanon = new Map<string, string[][]>();
  for (const sp of list) {
    if (sp.length < 2) continue;
    const c = canonicalBrand(sp.join(" "), key);
    (multiByCanon.get(c) ?? multiByCanon.set(c, []).get(c)!).push(sp);
  }
  const entry = { list, has: new Set(all), desk: DESK_BRANDS, n, multiByCanon };
  spellingsCache.set(key, entry);
  return entry;
}

/** Fragrance lines vendors write in the brand column → the house that owns them. */
const LINE_HOUSE: Record<string, string> = { HALLOWEEN: "JESUS DEL POZO" };
/** The pieces a set lists before its fragrance: sizes, types and the extra items (gel, lotion, aftershave, mini…). */
const SET_PIECE_WORD_RE = new RegExp(
  "^(?:EDT|EDP|EDC|PARFUM|COLOGNE|SPRAY|SHOWER\\s*GEL|HAIR\\s*&?\\s*BODY\\s*WASH|H\\/BW|BODY\\s*WASH|BODY\\s*LOTION|BODY\\s*SPRAY|BODY\\s*MIST|" +
  "B\\/\\s*LOTION|BLOTION|S\\/\\s*GEL|SGEL|SG|GEL|BL|LOTION|AFTER\\s*SHAVE\\s*(?:BLAM|BALM)?|A\\/\\s*SHAVE|AFTERSHAVE|AFTER\\s*S\\/?|" +
  "DEO(?:DORANT)?(?:\\s*(?:SPRAY|STICK))?|FRAGRANCE\\s*MIST|MIST|TRAVEL\\s*SPRAY|MINI|POUCH|BAG|LIPSTICK)(?![A-Z])", "");
const SET_PIECE_SIZE_RE = /^\d*\.?\d+\s*(?:FL\.?\s*)?(?:OZ|ML)?/;
function stripSetPieces(t: string): string {
  let x = String(t).toUpperCase();
  for (let i = 0; i < 40; i++) {
    x = x.replace(/^[\s+]+/, "");
    const m = x.match(SET_PIECE_SIZE_RE) ?? x.match(SET_PIECE_WORD_RE);
    if (!m || !m[0]) break;
    x = x.slice(m[0].length);
  }
  return x.trim();
}
function setTailName(seg: string): string { return stripSetPieces(seg); }

/** L.122 (owner 12-11 20:37 CT): the barcode a vendor printed INSIDE the description ("- CAROLINA HERRERA 212 HEROES FOREVER
 *  YOUNG 8411061023655"). Measured live: 332 items carried a UPC in their name, 275 of them a UPC already on another item — each
 *  a duplicate of that item, because the line's UPC column was empty and the digits never reached the UPC step. A digit run is a
 *  barcode only when it passes the GS1 check digit (12/13/14 digits, or 11 with its dropped leading 0). */
export function embeddedUpcsOf(description: string | null | undefined): string[] {
  const out: string[] = [];
  for (const m of String(description ?? "").matchAll(/(?<![\d.])\d{11,14}(?![\d.])/g)) {
    const u = normalizeUpc(m[0]);
    if (u && (m[0].length >= 12 || m[0].length === 11) && !out.includes(u)) out.push(u);
  }
  return out;
}

export function identify(input: IdentityInput): Identity {
  const aliases = input.brandAliases ?? EMPTY_ALIASES;
  // L.91: vendor nicknames and slips put back into the product's real words first ("LIGHT BL" = LIGHT BLUE).
  let s = applyNicknames(stripAccents(String(input.description ?? "")).toUpperCase());
  // L.122: a barcode printed in the description is the UPC (matching reads it), never a name word.
  for (const u of embeddedUpcsOf(s)) s = s.replace(new RegExp(`(?<![\\d.])0*${u}(?![\\d.])`, "g"), " ");

  // Classic Wholesale's distribution mark is never part of a name.
  s = s.replace(/\*\s*APPROVED RETAILERS?\s*(?:ONLY)?\s*\*?/g, " ");
  // "NAME by HOUSE" (Classic Wholesale, Gift Express, Al Hussein): the house as printed, read before sizes and types
  // leave the text so it stops where the bottle's size / type / marks begin. Used below only when no known brand is found.
  const byM = s.match(/\sBY\s+([A-Z][A-Z&'.\- ]{1,40}?)\s*(?=\d|\.\d|\(|\*|\b(?:EDP|EDT|EDC|PARFUM|EXTRAIT|COLOGNE|SPR|SPRAY|EAU|FOR)\b|$)/);
  const byHouse = byM && /[A-Z]{3}/.test(byM[1]) && !/^(?:ME|YOU|HER|HIM|NIGHT|DAY|THE SEA)$/.test(byM[1].trim()) ? byM[1].trim() : "";
  // Vendor-internal tails: MTZ "(100028) - Spain - 15pcs ByBox", PCA "(NEW PACK)(ONLY USA)(LI FREE)".
  s = s.replace(/\(\s*\d{4,}\s*\).*$/, " ");
  // Oni Essence prints the bottle size INSIDE parentheses: "ANNICK GOUTAL Songes Wom EDT (100ml)",
  // "VERSACE Pour Homme EDT (100ml+SG 100ml)". Parentheses are dropped below, so the size never read (measured
  // 11-16: 537 of Oni's 1,023 priced lines unlinked). The leading size is moved out in front of the parenthesis.
  s = s.replace(/\(\s*(\d+(?:\.\d+)?\s*(?:ML|OZ)\b)\s*/g, " $1 (");
  // Perfumes Plus: "L- SARAH.J PARKER COVET 3.4 EDP SPR - 13827" — a leading "L-/W-/M-/U-" is the gender and the
  // trailing " - 13827" is the vendor's item number, never part of the name.
  let leadGender: Gender = "";
  // Prefix codes: L-, M-, W-, U- (gender), MS-/LS- (set), MT-/LT- (tester) — with or without a space after the dash.
  let leadFlag = "";
  // Perfumes Plus also writes K- / KS- (kids, kids set), LMS- / MMS- (mini set), LMINI- / MMINI- (mini), MOIL- (oil) — 11-16.
  let ppLine = false;
  s = s.replace(/^\s*(L|W|M|U|K)(MS|MINI|OIL|S|T)?\s*-\s*/, (_m, g: string, f?: string) => {
    ppLine = true;
    leadGender = GENDER_WORDS[g] ?? "";
    leadFlag = f === "S" ? "SET" : f === "T" ? "TESTER" : f === "MS" ? "MINI SET" : f === "MINI" ? "MINI" : f === "OIL" ? "OIL" : "";
    return " ";
  });
  // L.165 (owner 12-13 00:17 CT "find the brand for those items"): after the Perfumes Plus code, "SP" is the house Secret Plus
  // ("L-SP LOVELY LOLITA 3.4 EDP SPR"; its barcodes 819929… are Secret Plus per upcitemdb). Measured: 49 Secret Plus items had no
  // house and 22 carried a famous house guessed from the copied name (717 VIP → Carolina Herrera).
  if (ppLine) s = s.replace(/^\s*SP\s+/, " SECRET PLUS ");
  // Euro Perfumes marks a tester with a leading "TT" ("TT-M Benz MAN Fresh edt 100 ml vapo", "TT ATKINSONS 44 Gerrard
  // Street EDC 100ML vapo"): measured 11-26 22:40Z, 9 Euro tester lines sat in Review against their own TESTER item
  // because the line read as a plain bottle.
  if (!leadFlag) s = s.replace(/^\s*TT(?:\s*-\s*|\s+)/, () => { leadFlag = "TESTER"; return " "; });
  // "WITH CAP" / "W/ CAP" / "NO CAP" says how a tester is packed, never the name (Sanya "TESTER VERSACE DYLAN BLUE 100 ML
  // EDT SP(M) WITH CAP" read the name "DYLAN BLUE WITH" — measured 11-26 23:20Z). "WITH" alone stays: STRONGER WITH YOU.
  s = s.replace(/\b(?:WITH(?:OUT)?|W\/O?|NO)\s*CAPS?\b/g, " ");
  s = s.replace(/\s+-\s*\d{3,8}\s*$/, " ");
  // L.94 (12-10): Perfumes Plus marks a tester with a lone T after the spray / size and packs it as "T CAP BOX", "TBX",
  // "TCBX", "3.4T", "3.4sT" ("L-MK SEXY AMBER 3.4 EDP SPR T - 28878"). Read as TESTER; CAP / BOX / BX are packing, not
  // the name (measured: 60 Perfumes Plus tester lines in Review, items named "BLANC T 35975", "OBSESSION T BX").
  if (ppLine) {
    s = s.replace(/-\s*\d{3,8}\s*$/, " ").replace(/\bT\s*C?\s*(?:BX|B0X|BOX|CAP)\b|\bTC?B[O0]?X\b/g, " TESTER ")
      .replace(/(\d(?:\.\d+)?)\s*S?T\b/g, "$1 TESTER ")
      .replace(/\b(?:SPR|SP|S)\s+T\b/g, " SPR TESTER ")
      .replace(/\bTESTER\s+C\b/g, " TESTER ")
      .replace(/\b(?:CAP|BOX|B0X|BX|BOXED|SLEEVE|UNBOX)\b|&/g, " ").replace(/\b(?:SPR|SP|S)\s+(?=TESTER\b)/g, " SPR ");
  }
  // A leading MINI / MINIATURE / VIAL / SAMPLE describes the bottle, not the name: it is a MINI flag, and the brand
  // that follows it is read as the brand ("MINI MARC JACOBS DAISY WILD 4ML", "VIAL MARC JACOBS PERFECT 1.2ML").
  let leadMini = false;
  s = s.replace(/^\s*(?:MINIATURES?|MINIS?|VIALS?|SAMPLES?)\b\s*/, () => { leadMini = true; return " "; });
  // A line that OPENS with what kind of product it is ("TESTER CH GOOD GIRL…", "SET LATTAFA 3PC…", "ROLL ON DKNY GOLD",
  // "BODY MIST WOMEN GUESS BELLA VITA", "KIDS SET WINX…", "DEO STICK BOSS BOTTLED") hides the brand behind it: measured
  // 11-16, hundreds of MOD / MINA DE ORO / UNITED B2B lines read no brand. Those words move to the END of the line, where
  // the flags still read them and the brand leads.
  const leadKinds: string[] = [];
  for (let k = 0; k < 4; k++) {
    const m = s.match(/^\s*(GIFT SET|MINI SET|SET|TESTERS?|TST|KIDS?|ROLL\s?ON|ROLL|ALL OVER BODY SPRAY|ALL OVER SPRAY|BODY MIST|BODY SPRAY|DEOD?\.?\s*STICK|DEO|AFTER SHAVE|DUO|B\/LOTION|B\/L|B\/S|B\/SPRAY|S\/GEL)(?=[\s:\-]|$)[\s:\-]*/);
    if (!m) break;
    leadKinds.push(m[1]); s = s.slice(m[0].length);
    // "BODY MIST WOMEN GUESS …": a gender word right after the kind word is the gender, not the name.
    const g = s.match(/^\s*(WOMEN|WOMAN|MEN|MAN)\b\s*/);
    if (g) { leadKinds.push(g[1]); s = s.slice(g[0].length); }
  }
  if (leadKinds.length) s = `${s} ${leadKinds.join(" ")}`;
  // JIZAN: "AMOUAGE GUIDANCE (U) EDP 100 ml OM" — a 2-letter origin code after the bottle size is the country, not the name.
  s = s.replace(new RegExp(`(\\d\\s*(?:ML|OZ)\\b[^A-Z0-9]*(?:\\([A-Z]\\)\\s*)?)\\b(?:${Object.keys(ISO2_COUNTRY).join("|")})\\s*$`), "$1 ");
  // Competitor lists glue the size to its neighbours ("3.4OZEDT", "BLACK2.7OZ", "3PCSET"): split them so the
  // size, the type and the SET flag are each read (La Esperanza, audit 2026-11-12).
  // E8 (2026-12-10): "3.4 ozTESTER" → "3.4 OZ TESTER" so the size and TESTER flag each parse.
  s = s.replace(/(OZ|ML)(TESTER)\b/g, "$1 $2");
  // E4 (2026-12-10): "PERRY ELLIS18" → "PERRY ELLIS 18"; letters+digits split at the boundary so the number stays in the name.
  // 3+ letter prefix only: "CR7" (2-char) stays together as a product code; "ELLIS18" (5-char) splits.
  s = s.replace(/([A-Z]{3,})(\d+)\b/g, "$1 $2");
  s = s.replace(/(\d)(OZ|ML)(?=[A-Z])/g, "$1$2 ").replace(/([A-Z])(?=\d+(?:\.\d+)?\s*(?:OZ|ML)\b)/g, "$1 ")
    .replace(/(\d)\s*(PCS?)\s*(SET)\b/g, "$1$2 $3").replace(/(\d)(PCS?)(SET)\b/g, "$1$2 $3");
  // "STRONGER W YOU" / "W/YOU" means WITH YOU, not women.
  s = s.replace(/\bW\/?\s*(?=YOU\b)/g, "WITH ");
  // "TESTER W/CAP", "W/BOX", "W/AIRBAG": W/ is "with" — never Women (measured live 11-14, JIZAN / PPW lines).
  s = s.replace(/\bW\/(?=\s*[A-Z])/g, " ");
  // Brand abbreviations glued to the next word ("JESSICA S.FANCY", "SABRINA C. CHERRY", "RALPH L. ROMANCE",
  // "JUICY C GLISTENING") — spelled out so the brand reads (owner 2026-11-14 18:23 CT, ESPERANZA list).
  s = s.replace(/\bJESSICA S\.\s*/g, "JESSICA SIMPSON ").replace(/\bSABRINA C\.\s*/g, "SABRINA CARPENTER ")
    .replace(/\bRALPH L\.?\s+/g, "RALPH LAUREN ").replace(/^\s*JUICY C\s+/, "JUICY COUTURE ");
  // Vendor shorthand for a body mist ("HEIRESS BMIST 236", "THANK YOU NEXT B.M 236", "B/MIST") and the Spanish
  // spelling "CAPITAN AMERICA" (ESPERANZA list, measured live 11-15) — spelled out so type and name read.
  // E7 (2026-12-10): "8.0B. M" — B immediately after a decimal (no word boundary) must also read as BODY MIST.
  s = s.replace(/(\d\.\d+)(B\s*[./]\s*M\b\.?)/g, "$1 BODY MIST ");
  s = s.replace(/\bB\s*[./]\s*MIST\b|\bBMIST\b|\bB\.\s*M\b\.?|\bB\/M\b/g, " BODY MIST ").replace(/\bCAPITAN\b/g, "CAPTAIN");
  // Flags are read before parentheses are dropped, because PCA writes them as (T), (BOX DAMAGE ONLY).
  const flags = new Set<string>();
  for (const [re, f] of FLAG_RULES) if (re.test(s)) flags.add(f);
  // E-READ fix 3 (2026-12-10): a "+" inside parentheses signals a multi-piece SET when no explicit SET word exists
  // ("CHLOE SIGNATURE (EDP 75ML + BL 100ML + …)" has pieces in parens but no literal SET keyword).
  // Guard: skip for MINI — a MINI collection's paren lists included flavors, not SET composition.
  if (!flags.has("MINI") && /\([^)]*\+[^)]*\)/.test(s)) flags.add("SET");
  // "GUESS SEDUCTIVE NOIR W 4PCS / BAG": a set that comes in a bag is a SET, not a bag.
  if (flags.has("SET") && flags.has("VARIOUS") && /\b\d\s*PCS?\b/.test(s)) flags.delete("VARIOUS");
  // A set names its main bottle first; the extra pieces follow a "+" ("100% PASSION 3.4 EDT M + 6.7 H/BW + 15ML").
  // The item is the main bottle's name/size/type — the pieces after the first "+ <size>" are not the name.
  const plus = s.search(/\+\s*\d/);
  // L.96 (12-10, my-lists line test): HK writes a set as "<bottle size>+<piece>+<piece>" with no size after the "+"
  // ("B PULSE EDP100ML+SG+BM+BDYMST", "BUNITED EDT100ML+DEO", "EMP 10ML EDT+ETM 10ML EDT+CKF") — a sized bottle joined
  // by "+" to another piece is a SET. The name is left as read (the items were filed under it).
  if (plus < 0 && /\d\s*(?:ML|OZ)\s*(?:EDP|EDT|EDC|PARFUM)?\s*\+\s*[A-Z]/.test(s)) flags.add("SET");
  // L.107 (12-10, measured on the offer list): "JPG CL EDT50+Body Lotion 75", "MGFH EDP90+Body Lotion 100" — type + size with no ML, then "+".
  if (plus < 0 && /\b(?:EDP|EDT|EDC|PARFUM)\s*\d{2,3}\s*\+\s*[A-Z]/.test(s)) flags.add("SET");
  let contents = "";
  if (plus > 0) {
    flags.add("SET");
    contents = s.slice(plus).replace(/\([^)]*\)?/g, " ").replace(/\s-\s.*$/, "").toUpperCase().replace(/[^A-Z0-9+]/g, "").replace(/^\++|\++$/g, "");
    const head = s.slice(0, plus);
    // La Esperanza writes the pieces FIRST and the fragrance LAST: "3.4EDP+3.4 SHOWER GEL A.GRANDE SWEET LIKE CANDY
    // W 3PC SET", "100ML+10ML DOLCE & GABBANA QUEEN W 3PC SET EDP" (measured live 11-15: 185 lines read no brand).
    // When the part before the first "+ <size>" is only a size / type / piece, the name is what follows the last piece.
    if (!stripSetPieces(head)) {
      const segs = s.slice(plus).split("+");
      const tail = setTailName(segs[segs.length - 1] ?? "");
      // Keep the main bottle's size and type from the head; its piece words (BL, GEL, MINI…) are not the name.
      const headSizeType = head.replace(/\+/g, " ").replace(/\b(?:BL|SGEL|SG|GEL|LOTION|BLOTION|MINI|POUCH|BAG|LIPSTICK)\b/g, " ");
      s = tail ? `${headSizeType} ${tail}` : head;
    } else {
      s = head;
    }
  }

  // Gender from a dedicated column, then (M)/(W)/(U) markers.
  let gender: Gender = "";
  const gcol = cleanSpaces(stripAccents(String(input.gender ?? "")).toUpperCase());
  // A gender column can carry flags too: Nandansons "Item Type" = M, W, W-TSTR, M-SET.
  const gtok = gcol.split(/[^A-Z]+/).filter(Boolean);
  if (gcol) gender = GENDER_WORDS[gcol] ?? GENDER_WORDS[gtok[0] ?? ""] ?? "";
  if (gtok.some((t) => t === "TSTR" || t === "TST" || t === "TESTER")) flags.add("TESTER");
  if (gtok.includes("SET")) flags.add("SET");
  if (!gender && leadGender) gender = leadGender;
  if (leadFlag) for (const f of leadFlag.split(" ")) flags.add(f);
  if (leadMini) flags.add("MINI");
  // "( M )" with spaces is the same mark as "(M)" (measured 12-10: "GUESS MARCIANO ( M ) 3PC SET" read no gender → women's set).
  const paren = s.match(/\(\s*(M|W|U|L)[*.]?\s*\)/);
  if (!gender && paren) gender = GENDER_WORDS[paren[1]];
  // HK / TIO item master (owner 2026-11-20 21:58 CT, costs missing on 212 VIP, CK ONE, OBSESSION): "(MT)", "(WT)", "(UT)"
  // = men's / women's / unisex TESTER. Read as plain gender before, so "OBSESSION MEN EDT 125ML (MT)" ($0.01 tester)
  // was linked to the regular bottle and its $0 cost became the bottle's last cost.
  const parenT = s.match(/\(\s*(M|W|U|L)\s*T\s*\)/);
  if (parenT) { flags.add("TESTER"); if (!gender) gender = GENDER_WORDS[parenT[1]]; }
  // E-READ fix 5 (2026-12-10): for SET lines, a single-word component name immediately before a size number in a paren
  // names the main fragrance ("MONT BLANC 2PC SET (LEGEND 3.4oz + SPIRIT…)" → inject "LEGEND").
  // Narrow pattern: single word + space + digit (not multi-word flavor lists like "(NIGHT SKY + RED SKY +…)").
  if (flags.has("SET")) {
    s = s.replace(/\(([A-Z][A-Z0-9]*)\s+(?=\d)/g, (_, name: string) => {
      return !PAREN_COMPONENT_SKIP.has(name) ? ` ${name} ` : " ";
    });
  }
  // E10 (2026-12-10): variant/color words in parens stay in the name (ORANGE, GOLD, INTENSE…).
  s = s.replace(/\(([^)]*)\)/g, (_, inner: string) => {
    const vs = inner.split(/[^A-Z]+/).filter((w: string) => VARIANT_IN_PAREN.has(w));
    return vs.length ? ` ${vs.join(" ")} ` : " ";
  });
  // A description the vendor cut off inside a parenthesis ("…3PC SET(3.3oz EDT SP, 3.3 Body Cream, 3") leaves an
  // unclosed "(…" — its contents are never the name (audit 2026-11-12, PCA Carven).
  s = s.replace(/\([^)]*$/, " ");

  // Size: own column first, else in the text.
  const sizeFromCol = input.size ? parseSize(String(input.size)).ml : null;
  const ps = parseSize(s);
  const sizeMl = sizeFromCol ?? ps.ml;
  for (const re of ps.spans) s = s.replace(re, " ");

  // Type.
  const tcol = input.type ? parseConc(stripAccents(String(input.type)).toUpperCase()).conc : "";
  const pc = parseConc(s);
  const conc: Conc = tcol || pc.conc;
  for (const re of pc.remove) s = s.replace(re, " ");

  // Punctuation → spaces, but keep "&" and "'" inside brand words, and dots inside abbreviations like A.GRANDE.
  // E-READ fix 6 (2026-12-10): preserve the dot ONLY when it follows a gender letter (W/M/L/U) and the char
  // after the dot is optional-space + uppercase letter — an abbreviation sequence like "STAR W. H." where
  // "W." means WALKER not Women. All other dots are stripped as before. "W." at end-of-string → dot stripped
  // → bare "W" at end → gender-safe via existing "lone gender letter at last position" check.
  s = s.replace(/[^A-Z0-9&'.% ]+/g, " ").replace(/(?<!\d)%/g, " ")
    .replace(/(?<![A-Z])\.|\.(?![A-Z0-9])/g, (m: string, offset: number, str: string) => {
      const prev = offset > 0 ? str[offset - 1] : "";
      if ("WMLU".includes(prev) && /^\s+[A-Z]/.test(str.slice(offset + 1))) return m;
      return " ";
    });
  // "VICTORIA'S SECRET" = "VICTORIAS SECRET": an apostrophe never separates two spellings of one word.
  let words = cleanSpaces(s.replace(/'/g, "")).split(" ").filter(Boolean);

  // Brand: the brand column, else the longest known brand or alias the line starts with.
  let brand = canonicalBrand(input.brand ?? "", aliases);
  // Remove the brand's words wherever they lead the line, in any of its spellings. The sorted spelling list is built
  // once per alias set (measured 11-15 02:04Z: rebuilding and sorting ~800 spellings on every line of a 20,000-line
  // rematch kept the API busy past its health check and the instance was restarted).
  const base = spellingsFor(aliases);
  const spellings = brand && !base.has.has(brand) ? [brand.split(" "), ...base.list].sort((a, b) => b.length - a.length) : base.list;
  for (const sp of spellings) {
    if (sp.length && sp.every((w, i) => words[i] === w)) {
      const canon = canonicalBrand(sp.join(" "), aliases);
      if (!brand || brand === canon) {
        brand = canon;
        const after = words.slice(sp.length);
        // A single-word alias ("PACO" for "PACO RABANNE", "CK" for "CALVIN KLEIN") must stay in
        // the name when it IS the whole product name or is immediately followed by "BY" ("PACO BY
        // PACO"). Stripping it here and later removing "BY <alias>" via byHouse leaves nameWords=[]
        // — matching any other brandless item of the same size/conc/gender (e.g. POUR HOMME).
        const isShortAlias = sp.length < canon.split(" ").length;
        // L.161 (owner 12-12 16:59 CT: "ch by Carolina Herrera and the other is the Herrera man — make sure not to confuse"):
        // the short form also stays when nothing but gender / filler words follow it. Measured: "CH MEN" and "HERRERA MEN" both
        // read as name "MEN" (HK filed CH Men and Herrera for Men on one item); "CH NEW" and "HERRERA FOR MEN" read as no name.
        // Scoped to houses whose short forms ARE separate product lines (PRODUCT_LINE_SHORTS): measured 12-12, the general rule changed
        // 195 of 55,558 current lines and split "D&G POUR HOMME" into "D G" / "DG" — narrowed so only the owner's case changes.
        const onlyFiller = (PRODUCT_LINE_SHORTS[canon] ?? []).includes(sp.join(" ")) && after.length > 0
          // L.162: "BOSS FEMME" is the product Femme by Boss — FEMME is its name, never filler, for Hugo Boss.
          && after.every((w) => NOISE.has(w) || GENDER_WORDS[w] != null || w === "HOMME" || (w === "FEMME" && canon !== "HUGO BOSS"));
        if (!(isShortAlias && (after.length === 0 || after[0] === "BY" || onlyFiller))) words = after;
      }
      break;
    }
  }
  // No brand leads the line: a multi-word brand INSIDE it ("W/DEO 2.6oz DOLCE & GABBANA "K" M 2PC SET") is its brand,
  // else the fragrance name's own words tell it (NAME_BRAND_HINTS, then the cross-reference of every vendor's items).
  if (!brand) {
    const inside = spellings.filter((sp) => sp.length >= 2).find((sp) => words.some((_, i) => sp.every((w, j) => words[i + j] === w)));
    if (inside) brand = canonicalBrand(inside.join(" "), aliases);
  }
  // One-word brand of the item master anywhere in the line ("3.4oz EDT+3oz GEL+MINI AZZARO CHROME M 3PC SET").
  if (!brand) {
    const one = DESK_BRANDS.find((b) => !b.includes(" ") && b.length >= 4 && words.includes(b));
    if (one) brand = canonicalBrand(one, aliases);
  }
  if (!brand) {
    brand = canonicalBrand(brandFromName(words, input.nameBrands ?? DESK_NAME_BRANDS), aliases);
    // L.91: a famous product of 2+ words outranks a first-word guess ("TOY STORY" is DISNEY, not MOSCHINO's TOY).
    if (brand) {
      const fam = famousHouse(applyNicknames(stripAccents(String(input.description ?? "")).toUpperCase()), (h) => !DESK_BRANDS.length || DESK_BRANDS.includes(h), 2);
      if (fam && fam !== brand) brand = canonicalBrand(fam, aliases);
    }
  }
  // Owner 12-10 05:43 CT: "Red jeans Versace one million Paco man … Our clients wrote in Spanish and English." The line
  // prints the product, not the house ("RED JEANS D.", "ONE MILLION H.", "LA VIDA ES BELLA"): the house that owns that
  // product in the item master (one house only; Spanish = English; one typing slip forgiven).
  let brandFrom: "product" | undefined;
  if (!brand) {
    // L.91: a famous product names its house ("VETIVER" = GUERLAIN) — before the item-master phrase index, which cannot
    // tell a product many houses use. Only a house the desk carries.
    const known = (h: string) => !DESK_BRANDS.length || DESK_BRANDS.includes(h);
    brand = canonicalBrand(famousHouse(applyNicknames(stripAccents(String(input.description ?? "")).toUpperCase()), known)
      || houseFromProduct(String(input.description ?? ""), DESK_PRODUCT_HOUSES), aliases);
    if (brand) brandFrom = "product";
  }
  // "ENCORE I by LUNICHE 2.7 EDP SPR (M)": no known brand, so the house printed after BY is the brand and leaves the
  // name (measured 11-16: 105 Classic lines read no brand and could not become an item).
  if (byHouse) {
    // Also when the house IS known ("ENCORE I by LUNICHE"): "BY LUNICHE" is never part of the name.
    const hw = cleanSpaces(byHouse.replace(/[^A-Z0-9&' ]+/g, " ").replace(/'/g, "")).split(" ").filter(Boolean);
    const at = words.findIndex((w, i) => w === "BY" && hw.every((h, j) => words[i + 1 + j] === h));
    const house = canonicalBrand(hw.join(" "), aliases);
    if (at >= 0 && (!brand || brand === house)) { brand = house; words = [...words.slice(0, at), ...words.slice(at + 1 + hw.length)]; }
  }
  // A fragrance LINE some vendors write as the brand ("HALLOWEEN BLOSSOM", brand column "HALLOWEEN") belongs to its
  // house, and the line word stays in the name — the item master files it JESUS DEL POZO · HALLOWEEN BLOSSOM
  // (owner 11-14: "halloween is j del pozo"; 13 ESPERANZA lines unmatched under brand HALLOWEEN, measured 11-15).
  const lineHouse = LINE_HOUSE[brand];
  if (lineHouse) {
    const lw = brand.split(" ");
    if (!lw.every((w, i) => words[i] === w)) words = [...lw, ...words];
    brand = canonicalBrand(lineHouse, aliases);
  }
  // A dash after a brand prefix ("GA-AQUA DE GIO") leaves the brand glued on; handled by punctuation step above.
  // Some vendors put the brand INSIDE the line (PCA: "DAISY EAU SO FRESH MARC JACOBS(W)EDT SP 4.2oz"). A brand of two
  // or more words is never part of a fragrance name, so its phrase leaves the name wherever it sits. A one-word brand
  // stays where it is not leading: "MISS DIOR", "BOSS BOTTLED" name the fragrance with the brand word in them.
  if (brand) {
    // The brand's own multi-word spellings, in the spelling list's order (longest first; the line's own brand column
    // spelling, when it is not a known spelling, sits first among spellings of its length).
    const known = base.multiByCanon.get(brand) ?? [];
    let own = known;
    if (spellings !== base.list) {
      const extra = brand.split(" ");
      const take = extra.length >= 2 && canonicalBrand(extra.join(" "), aliases) === brand;
      own = take ? [...known.filter((sp) => sp.length > extra.length), extra, ...known.filter((sp) => sp.length <= extra.length)] : known;
    }
    for (const sp of own) {
      for (let i = 1; i + sp.length <= words.length; i++) {
        if (sp.every((w, j) => words[i + j] === w) && words.length > sp.length) { words.splice(i, sp.length); i--; }
      }
    }
  }

  // Gender words (W, L, WOMAN, LADIES, MUJER, DAMA, M, MEN, MAN, HOMBRE, CABALLERO, POUR HOMME …).
  // The FIRST name word is never read as gender: it names the fragrance ("MAN IN BLACK", "LADY MILLION").
  // Every later gender word leaves the name; the last one wins (vendors put it after the name).
  // A dedicated gender column, when the list has one, outranks the text.
  // RC4 (2026-12-10): keptFull is for display only — it keeps multi-char gender words when preceded by
  // an article ("GOD IS A WOMAN" → nameText "GOD IS A WOMAN", key still strips WOMAN). kept is for the key.
  const kept: string[] = [];
  const keptFull: string[] = []; // display track: keeps "WOMAN" in "GOD IS A WOMAN"
  let textGender: Gender = "";
  const ARTICLE_WORDS = new Set(["A", "AN", "THE"]);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (kept.length > 0 && (w === "HOMME" || w === "FEMME")) { textGender = w === "HOMME" ? "M" : "W"; continue; }
    const g = GENDER_WORDS[w];
    if (g && kept.length > 0) {
      textGender = g;
      // Keep multi-char gender words in display when preceded by an article: "GOD IS A WOMAN"
      if (w.length > 1 && keptFull.length > 0 && ARTICLE_WORDS.has(keptFull[keptFull.length - 1])) {
        keptFull.push(w);
      }
      continue;
    }
    // A lone gender letter with nothing after it is the gender, never a name ("4711 3.4 EDC U": brand-only item).
    if (g && w.length === 1 && i === words.length - 1) { textGender = g; continue; }
    kept.push(w);
    keptFull.push(w);
  }
  if (!gender) gender = textGender;
  // HER / HIM / HIS / HERS inside the name (kept as name words) give the gender when nothing else did.
  if (!gender) gender = genderHintOf(kept.join(" "));
  const sec = readSection(input.section);
  if (!gender) gender = sec.gender;
  // L.108b: the BODY / TREATMENTS aisle marks skin care, but a fragrance on that aisle (an "AROMATICS ELIXIR PERFUM
  // SPRAY" tester among Clinique treatments, a VS travel EDP) stays a fragrance — the line's own type wins.
  for (const f of sec.flags) if (!(f === "BODY" && ((conc && conc !== "MIST") || /\bPERFUM/i.test(String(input.description ?? ""))))) flags.add(f);

  // COLOGNE names the fragrance when the line already gives its own type ("ETERNITY COLOGNE (M) EDT" ≠ "ETERNITY EDT",
  // audit 2026-11-12); only on a line with no other type is it the type itself.
  const noise = (w: string) => NOISE.has(w) && !(w === "COLOGNE" && conc !== "" && conc !== "EDC");
  const keyWords = kept.filter((w, i) => !(noise(w) && !(i === 0 && KEEP_WHEN_FIRST.has(w))) && w !== ".");
  // What the owner sees keeps a name's own EAU ("DAISY EAU SO FRESH", "CHANCE EAU TENDRE"); the concentration
  // phrases (EAU DE PARFUM / TOILETTE / COLOGNE) were already removed above. The KEY still drops it, so a vendor
  // that writes "DAISY SO FRESH" is the same bottle.
  // RC4: use keptFull for display so "GOD IS A WOMAN" shows WOMAN; kept is still used for the key.
  const shownWords = keptFull.filter((w, i) => (w === "EAU" || !(noise(w) && !(i === 0 && KEEP_WHEN_FIRST.has(w)))) && w !== ".");
  // Same word, different spelling (owner 2026-11-12: "ck b might also be ck bee, and ck one might also show up
  // as ck 1"). The KEY uses the one spelling; what the owner sees keeps the vendor's own words.
  // The item master files some names with the house trailing or glued ("IDOLE LANCOME", "ED HARDY LOVE&LUCK",
  // "FRENCH PANACHE S" — S = spray); vendors write "LANCOME IDOLE", "LOVE LUCK" (measured live 11-15: score-1 review
  // lines held only by "name differs"). The KEY drops a trailing one-word house, a trailing lone S, and splits X&Y.
  let kw = keyWords.flatMap((w) => (/^[A-Z0-9]+&[A-Z0-9]+$/.test(w) ? w.split("&") : [w]));
  if (kw.length >= 2 && kw[kw.length - 1] === "S") kw = kw.slice(0, -1);
  if (brand && !brand.includes(" ") && kw.length >= 2 && kw[kw.length - 1] === brand && kw.slice(0, -1).some((w) => !GENERIC_NAME_WORDS.has(w))) kw = kw.slice(0, -1);
  // L.122: the house printed again at the start of the name ("DIESEL DIESEL BRAVE", "CAROLINA HERRERA CAROLINA HERRERA BAD BOY
  // ELIXIR") is the house, not the fragrance — dropped while a name remains ("SALVATORE FERRAGAMO · SALVATORE FERRAGAMO" keeps it).
  let shown = shownWords;
  if (brand) {
    const bw = brand.split(" ");
    const lead = (a: string[]) => a.length > bw.length && bw.every((w, i) => a[i] === w);
    while (lead(kw)) kw = kw.slice(bw.length);
    while (lead(shown)) shown = shown.slice(bw.length);
  }
  const nameWords = kw.map((w) => SAME_NAME_WORD[w] ?? w);
  // L.98c: a gift object (postcard, bracelet, scarf, water bottle …) is VARIOUS only when the line names no bottle size
  // and no type — "BOUCHERON JAIPUR BRACELET 100ML EDP" is a fragrance, "LADY MILLION BRACELET GWP" is a gift.
  if (GIFT_OBJECT.test(s) && sizeMl == null && !conc) flags.add("VARIOUS");
  if (sizeMl != null && sizeMl <= 15 && !flags.has("SET")) flags.add("MINI");

  const flagList = [...flags].sort();
  // A brand-only product ("4711 EAU DE COLOGNE") has no name words: it is shown and matched by its brand.
  const nameText = shown.length ? shown.join(" ") : brand;
  const key = [brand || "?", nameWords.join(" "), sizeMl ?? "?", conc || "?", gender || "?", flagList.join("+")].join("|");
  return { brand, nameWords, sizeMl, conc, gender, flags: flagList, key: contents ? `${key}|${contents}` : key, nameText, contents, ...(brandFrom && brand ? { brandFrom } : {}) };
}

/**
 * Brand-free key — for lists that name items without a brand (La Esperanza, Clásica): "212 SEXY W 3.4oz".
 * Two lines with the same loose key are the same bottle only if neither side names a DIFFERENT brand.
 */
const GIFT_OBJECT = /\bPOSTCARDS?\b|\bSTICKERS?\b|\bWATER BOTTLES?\b|\bBRACELETS?\b|\bHAIR (?:BRUSH|TIE|CLIP)S?\b|\bSCRUNCHIES?\b|\bHEADBANDS?\b|\bLANYARDS?\b|\bNOTEBOOKS?\b|\bSUNGLASSES\b|\bLUGGAGE (?:STRAP|TAG)S?\b|\bPICTURE FRAMES?\b|\bSCARF\b|\bSCARVES\b|\bBLANKETS?\b|\bMUGS?\b|\bKEY ?RINGS?\b/;

export function looseKey(id: Identity): string {
  const k = [id.nameWords.join(" "), id.sizeMl ?? "?", id.conc || "?", id.gender || "?", id.flags.join("+")].join("|");
  return id.contents ? `${k}|${id.contents}` : k;
}

/** Normalized UPC: digits only, leading zeros dropped, at least 8 digits; anything else is not a UPC. */
/** RC10: GS1 check-digit validation (EAN-8/13, UPC-A/GTIN-14). */
function gs1ValidCheckDigit(code: string): boolean {
  const n = code.length;
  let sum = 0;
  for (let i = 0; i < n - 1; i++) {
    sum += Number(code[i]) * ((n - 1 - i) % 2 === 0 ? 1 : 3);
  }
  return (10 - (sum % 10)) % 10 === Number(code[n - 1]);
}

export function normalizeUpc(v: unknown): string {
  let s = String(v ?? "").trim();
  s = s.replace(/\.0+$/, "");
  if (/^\d+(\.\d+)?e\+\d+$/i.test(s)) s = BigInt(Math.round(Number(s))).toString();
  // Strip the leading zeros FIRST, then check the length: a vendor code printed in the UPC column
  // (POTW "BODY000000015", B&S "TEST000020.W.3.4") has 9-10 digits but only "15"/"2034" once the zeros go, and
  // perfume.item_upcs only accepts ^[1-9][0-9]{7,13}$ — checking before the strip let it through and 500'd the
  // whole B&S import (11-16) on item_upcs_upc_check.
  const d = s.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length < 8 || d.length > 14) return "";
  // RC10: 11-digit (after leading-0 strip) = UPC-A with dropped leading 0 → restore for GS1 validation.
  // Validate GS1 check digit for standard lengths; 9/10-digit non-GS1 codes pass through unchanged.
  const full = d.length === 11 ? "0" + d : d;
  if ([8, 12, 13, 14].includes(full.length) && !gs1ValidCheckDigit(full)) return "";
  return d;
}

/* ---------------- vendor line ending ---------------- */

/** 2-letter origin codes vendors print after the bottle size (JIZAN "... 100 ml OM"). */
export const ISO2_COUNTRY: Record<string, string> = {
  OM: "Oman", US: "USA", FR: "France", AE: "United Arab Emirates", ES: "Spain", IT: "Italy", GB: "United Kingdom",
  UK: "United Kingdom", DE: "Germany", CN: "China", CH: "Switzerland", IN: "India", PL: "Poland", BR: "Brazil",
  NL: "Netherlands", JP: "Japan", KR: "South Korea", MX: "Mexico", CA: "Canada", TR: "Turkey", SA: "Saudi Arabia",
  BE: "Belgium", AT: "Austria", IE: "Ireland", MC: "Monaco", PT: "Portugal", GR: "Greece", BG: "Bulgaria", CZ: "Czechia",
};

const COUNTRY_FIX: Record<string, string> = {
  "UNITED ARAB EMIR": "United Arab Emirates", "UNITED ARAB EMIR.": "United Arab Emirates", UAE: "United Arab Emirates",
  USA: "USA", "U.S.A.": "USA", UK: "United Kingdom",
};

/**
 * The part a vendor prints after the product: MTZ "CK FREE 1.7 EDT M  (101079) - France - 24pcs ByBox",
 * "GIVENCHY HOMME 3.4 EDT M (101798) - France - France - 24pcs ByBox", "389 BOADICEA - United Kingdom - 6pcs ByBox".
 * → the vendor's own code, the country of origin, and pieces per box. Only read when the line really ends that way
 * (a " - " segment with "pcs"), so a fragrance name with a hyphen is never cut.
 */
export function vendorLineTail(description: string | null | undefined): { code: string | null; country: string | null; casePack: number | null } {
  const s = String(description ?? "").trim();
  const segs = s.split(/\s+-\s+/);
  const last = segs[segs.length - 1] ?? "";
  // The box count is ONLY a line that ENDS in the MTZ form "- 12pcs ByBox" (or "- 12pcs"). A "- 2 Pc 11.8oz Hand
  // Lotion" inside a description is the pieces of a set, never a box (PCA row 1481, audit 2026-11-12).
  const pcs = last.match(/^(\d+)\s*pcs?(?:\s*by\s*box)?\s*$/i);
  const code = segs[0]?.match(/\(\s*(\d{4,})\s*\)\s*$/)?.[1] ?? s.match(/\(\s*(\d{5,8})\s*\)/)?.[1] ?? null;
  if (segs.length < 2 || !pcs) {
    // JIZAN: origin code right after the size ("... 100 ml OM", "... 100 ml (D) OM").
    const iso = s.match(/\d\s*(?:ml|oz)\b[^A-Za-z0-9]*(?:\([A-Za-z]\)\s*)?\b([A-Z]{2})\s*$/i)?.[1]?.toUpperCase();
    const itemNo = s.match(/\s-\s*(\d{3,8})\s*$/)?.[1] ?? null;
    return { code: code ?? itemNo, country: iso && ISO2_COUNTRY[iso] ? ISO2_COUNTRY[iso] : null, casePack: null };
  }
  const raw = segs.slice(1, -1).map((x) => x.trim()).find((x) => /^[A-Za-z][A-Za-z .'&]*$/.test(x)) ?? null;
  const country = raw ? (COUNTRY_FIX[raw.toUpperCase()] ?? raw.replace(/\s+/g, " ")) : null;
  return { code, country, casePack: Number(pcs[1]) };
}

/**
 * The owner's category for an item (owner 2026-11-12): Women, Men, Unisex, Set Women, Set Men, Set Unisex,
 * Tester Women, Tester Men, Tester Unisex, Cosmetics (lotion, gel, deodorant, cream, makeup …), Various
 * (blotters, bags, backpacks …). Fragrance categories follow the gender; a missing gender says "Unknown".
 */
export function categoryOf(gender: string | null | undefined, flags: readonly string[] | string | null | undefined): string {
  const f = new Set(Array.isArray(flags) ? flags : String(flags ?? "").split(/[\s,+]+/).filter(Boolean));
  if (f.has("VARIOUS")) return "Various";
  if (f.has("BODY")) return "Cosmetics";
  const g = gender === "W" ? "Women" : gender === "M" ? "Men" : gender === "U" ? "Unisex" : "Unknown";
  if (f.has("SET")) return `Set ${g}`;
  if (f.has("TESTER")) return `Tester ${g}`;
  return g;
}

/** L.158: a GS1 barcode (8, 12, 13 or 14 digits, leading zeros may be dropped) whose last digit is its check digit.
 *  A barcode that fails it is a typo on a vendor's list and is never learned (12-15: a rematch re-learned 3 typo UPCs
 *  the Lead had removed on 12-13 — Chloe Nomade 3614223113447, Joop 3614206000059, Victorinox 761160127785). */
export function upcCheckDigitOk(upc: string): boolean {
  if (!/^[0-9]{7,14}$/.test(upc)) return false;
  const d = upc.padStart(14, "0");
  let sum = 0;
  for (let k = 0; k < 13; k++) sum += Number(d[k]) * (k % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(d[13]);
}
/** SQL twin of upcCheckDigitOk for a text column. */
export const SQL_UPC_CHECK_OK = (col: string) =>
  `(${col} ~ '^[0-9]{7,14}$' AND (10 - (SELECT sum(substr(lpad(${col}, 14, '0'), k, 1)::int * CASE WHEN k % 2 = 1 THEN 3 ELSE 1 END) FROM generate_series(1, 13) k) % 10) % 10 = right(${col}, 1)::int)`;
/** SQL: barcodes a person removed from an item ("UPC removed: it is not this product") — never learned again. */
export const SQL_UPC_NOT_REMOVED = (col: string) =>
  `NOT EXISTS (SELECT 1 FROM perfume.item_events e WHERE e.kind = 'edited' AND e.detail->>'field' = 'upc' AND e.detail->>'to' IS NULL
     AND ltrim(e.detail->>'from', '0') = ltrim(${col}, '0'))`;
