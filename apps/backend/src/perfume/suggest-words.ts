/**
 * SUGGESTION READING — how Review finds the owner's item when the vendor's words are short, misspelled or abbreviated.
 * Owner 12-09-2026 20:28 CT "I need to trust the engines", 22:03 CT "those [362] find the correct solution".
 * Measured 12-09 22:20 CT (gold replay, 2,717 owner-approved lines): 362 lines went to Review WITHOUT the owner's item —
 * 114 a set / body product compared as another kind, 79 brand not read (Omni, then filed as Sonia: "MSH", "D.G", "BAHARARA", "MT BLANC"),
 * 70 name too far ("BIR" = BORN IN ROMA, "MELANC", brand-only lines), 64 one house spelled two ways (LATTAFA PRIDE),
 * 17 ranked below the top 5, 16 the same bottle at 100 / 105 / 110 ml.
 * Everything here only OFFERS items in Review. Nothing here links a line by itself, and a score found through a
 * guessed brand is capped below the 95 % bulk-confirm line.
 */

const SET_WORD = /^(?:\d+\s*(?:PC|PCS|PZ|PZS|PIECES?|X)|SET|SETS|GIFT|CANISTER|DUO|TRIO|TRAVEL|COFFRET|KIT|MINIS?|PZ|PC|PCS)$/;
const GENERIC = new Set(["EDT", "EDP", "EDC", "PARFUM", "PERFUME", "PERFUM", "PERF", "COLOGNE", "SPRAY", "SPR", "SP", "MEN", "WOMEN",
  "MAN", "WOMAN", "HOMME", "FEMME", "POUR", "FOR", "HIM", "HER", "THE", "DE", "LA", "LE", "OZ", "ML", "EAU", "TOILETTE", "NEW",
  "BY", "AND", "WITH", "VAPO", "VAPORISATEUR", "NATURAL", "TESTER", "TST", "H", "D", "M", "W", "U", "L", "MUJER", "HOMBRE", "DAMA",
  "CABALLERO", "UNISEX", "BOX", "BOXED", "NO", "CAP"]);
/** Names that ARE the house's own signature bottle ("CALVIN KLEIN · MAN", "TOUS · TOUS", "PARIS HILTON · PARIS HILTON"). */
const SIGNATURE_NAMES = new Set(["", "MAN", "MEN", "WOMAN", "WOMEN", "HOMME", "FEMME", "POUR HOMME", "POUR FEMME", "HIM", "HER",
  "FOR HIM", "FOR HER", "CLASSIC", "ORIGINAL", "PH", "PF"]);

/** Upper-case words; a word glued to a number is two words ("PERRY ELLIS18" → PERRY ELLIS 18); "&" dropped. */
export function rawWords(s: string): string[] {
  return String(s ?? "").toUpperCase().replace(/[^A-Z0-9. ]+/g, " ").replace(/([A-Z])(\d)/g, "$1 $2").replace(/(\d)([A-Z])/g, "$1 $2")
    .split(/\s+/).map((w) => w.replace(/^\.+|\.+$/g, "")).filter(Boolean);
}
/** Spanish words Omni (once filed as Sonia) / Clasica print for an English bottle name (owner's vendors write "MB LEYENDA H.",
 *  "HB HUGO ROJO D.", "PRIMCESS BLANCANIEVES", "LA VIDA ES BELLA", "5TA AVENIDA", "AIRES DEL TIEMPO"). */
export const SPANISH: Record<string, string[]> = {
  LEYENDA: ["LEGEND"], ROJO: ["RED"], ROJA: ["RED"], NEGRO: ["BLACK"], NEGRA: ["BLACK"], BLANCO: ["WHITE"], BLANCA: ["WHITE"],
  AZUL: ["BLUE"], ROSA: ["ROSE"], ORO: ["GOLD"], DORADO: ["GOLD"], PLATA: ["SILVER"], VERDE: ["GREEN"], NOCHE: ["NIGHT"],
  BLANCANIEVES: ["SNOW", "WHITE"], PRINCESA: ["PRINCESS"], AVENIDA: ["AVENUE"], "5TA": ["5TH"], VIDA: ["VIE"], ES: ["EST"],
  BELLA: ["BELLE"], AIRES: ["AIR"], AIRE: ["AIR"], TIEMPO: ["TEMPS"], DEL: ["DU"], AMOR: ["LOVE"], MUJER: [], HOMBRE: [],
  ESTRELLA: ["STAR"], SIRENITA: ["LITTLE", "MERMAID"], CENICIENTA: ["CINDERELLA"], BELLA_DURMIENTE: ["SLEEPING", "BEAUTY"],
};

const NUMBER_NAMES: Record<string, string> = { ONE: "1", UNO: "1", TWO: "2", DOS: "2", THREE: "3", TRES: "3" };

/** The words that say WHICH fragrance: no type / gender / size / set-count words, no bare numbers of a size. */
export function nameTokens(s: string): string[] {
  const out: string[] = [];
  const raw = rawWords(s);
  for (let i = 0; i < raw.length; i++) {
    const w0 = raw[i]!;
    if (/^\d+\.\d+$/.test(w0)) continue;                       // "3.4", "6.7" — a size
    if (/^\d+$/.test(w0) && /^(?:PC|PCS|PZ|PZS|PZAS|PIEZAS|PIECES?|X|OZ|ML)$/.test(raw[i + 1] ?? "")) { i++; continue; } // "2PC", "4PZAS", "5X", "3OZ"
    if (/^(?:PZAS|PIEZAS)$/.test(w0)) continue;
    for (const w of w0.split(".").filter(Boolean)) {
      if (GENERIC.has(w) || SET_WORD.test(w)) continue;
      if (/^\d{6,}$/.test(w)) continue;                            // a barcode printed inside a name ("BOSS 6 737052351100")
      if (Object.hasOwn(SPANISH, w)) { out.push(...SPANISH[w]!); continue; }
      if (Object.hasOwn(NUMBER_NAMES, w)) { out.push(NUMBER_NAMES[w]!); continue; } // "ONE MILLION" = 1 MILLION
      const cut = w.length >= 4 ? Object.keys(SPANISH).find((k) => k.length > w.length && k.startsWith(w) && SPANISH[k]!.length) : undefined;
      if (cut) { out.push(...SPANISH[cut]!); continue; }   // "LEYEN" (cut off) = LEYENDA = LEGEND
      if (/^\d+(?:OZ|ML)$/.test(w)) continue;                     // "100ML"
      if (/^\d+(?:PC|PCS|PZ|PZS|PZAS)$/.test(w)) continue;          // "3PZ", "4PCS" written together (Omni, once filed as Sonia)
      if (/^(?:30|50|60|75|80|90|100|105|110|120|125|150|200|236)$/.test(w)) continue; // a bottle size printed bare
      out.push(w);
    }
  }
  return out;
}

/** Damerau-Levenshtein distance, stopped early above `max`. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v; rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length]![b.length]!;
}
const slips = (n: number) => (n >= 7 ? 2 : n >= 5 ? 1 : 0);
/** `t` is a short form of `w`: same word, one typing slip, a cut-off ("MELANC" → MELANCHOLIA, "HIL" → HILTON), or its
 *  letters in order from the same first letter ("GDE" → GRANDE, "RDZ" → RODRIGUEZ, "GLD" → GOLD). */
export function shortFormOf(t: string, w: string): boolean {
  if (!t || !w) return false;
  if (t === w) return true;
  if (/^\d/.test(t) || /^\d/.test(w)) return t === w;
  if (t.length >= 3 && w.startsWith(t)) return true;
  if (Math.min(t.length, w.length) >= 5 && editDistance(t, w, 2) <= slips(Math.min(t.length, w.length))) return true;
  // An abbreviation drops vowels: its 2nd letter is a consonant and it keeps at most one vowel ("GDE", "RDZ", "GLD",
  // "MSH") — so a word like "TOY" is never read as TOMMY.
  if (t.length >= 3 && t[0] === w[0] && t.length / w.length >= 0.3 && t.length < w.length && !/[AEIOU]/.test(t[1]!) && (t.slice(1).match(/[AEIOU]/g) ?? []).length <= 1) {
    let i = 0; for (const ch of w) if (ch === t[i]) i++;
    if (i === t.length) return true;
  }
  return false;
}

/** How alike the line's name words are to the item's name words: each line word may cover one item word (a short form)
 *  or several (initials: "BIR" = BORN IN ROMA). Dice over words — 1 = same words, 0 = none shared. */
export function wordScore(line: string[], item: string[]): number {
  if (!line.length || !item.length) return 0;
  // An exact word counts 1; a short form or initials 0.8 — so only identical words can ever reach 100 %.
  const used = new Map<number, number>(); let lineHit = 0;
  for (const t of line) {
    let w = 0;
    for (let j = 0; j < item.length && !w; j++) if (!used.has(j) && t === item[j]) { used.set(j, 1); w = 1; }
    for (let j = 0; j < item.length && !w; j++) if (!used.has(j) && shortFormOf(t, item[j]!)) { used.set(j, 0.8); w = 0.8; }
    if (!w && t.length >= 2 && t.length <= 4 && /^[A-Z]+$/.test(t)) {
      for (let j = 0; j + t.length <= item.length && !w; j++) {
        if ([...t].every((ch, k) => item[j + k]![0] === ch && !used.has(j + k))) { for (let k = 0; k < t.length; k++) used.set(j + k, 0.8); w = 0.8; }
      }
    }
    lineHit += w;
  }
  let usedSum = 0; for (const v of used.values()) usedSum += v;
  return (lineHit + usedSum) / (line.length + item.length);
}

/** One house written two ways: the same, one inside the other word for word (LATTAFA / LATTAFA PRIDE, ALHAMBRA / MAISON
 *  ALHAMBRA, GIORGIO / GIORGIO ARMANI), cut off ("JENNIFER LOP"), or one typing slip ("MOSHINO", "PACO RABANE"). */
export function sameHouse(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const A = rawWords(a).filter((w) => w !== "&"), B = rawWords(b).filter((w) => w !== "&");
  const [s, l] = A.length <= B.length ? [A, B] : [B, A];
  if (s.join("").length >= 5 && s.every((w) => l.includes(w))) return true;
  // Word for word, the first word the same and each other word cut off at 3+ letters ("JENNIFER LOP" = JENNIFER LOPEZ).
  // A one-letter cut ("NARCISO R") is never enough — owner 2026-11-14 test: NARCISO RDZ is not offered NARCISO R.
  if (A.length === B.length && A.length >= 2 && A[0] === B[0] && A.every((w, i) => w === B[i] || (Math.min(w.length, B[i]!.length) >= 3 && (w.startsWith(B[i]!) || B[i]!.startsWith(w))))) return true;
  const ca = A.join(""), cb = B.join("");
  return Math.min(ca.length, cb.length) >= 6 && editDistance(ca, cb, 2) <= slips(Math.min(ca.length, cb.length));
}

/** The houses a brand-less line most likely names, read from its words: a typing slip ("BAHARARA", "LATAFFA",
 *  "BURBERRRY"), a short form ("MT BLANC", "PARIS HIL", "ARIANA GDE", "FERR"), or initials ("D.G" = DOLCE & GABBANA).
 *  Returns each house with the line words it used. A one-word guess needs a word of 4+ letters. */
export function guessHouses(lineText: string, houses: Iterable<string>): { house: string; used: string[] }[] {
  const toks = rawWords(lineText).filter((t) => !GENERIC.has(t) && !SET_WORD.test(t));
  const flat = toks.flatMap((t) => (t.includes(".") ? [t.replace(/\./g, "")] : [t]));
  const out: { house: string; used: string[] }[] = [];
  for (const h of houses) {
    const hw = rawWords(h).filter((w) => w !== "&");
    if (!hw.length || hw.join("").length < 3) continue;
    let best: string[] | null = null;
    for (let i = 0; i < flat.length && !best; i++) {
      const t = flat[i]!;
      // initials: "DG" (from D.G) = DOLCE & GABBANA
      if (hw.length >= 2 && t.length === hw.length && toks[i]!.includes(".") && [...t].every((c, k) => hw[k]![0] === c)) { best = [toks[i]!]; break; }
      // word by word from here (each house word matched by a short form or, after the first, by its initial)
      const used: string[] = []; let j = i, ok = true;
      for (let k = 0; k < hw.length; k++) {
        const tk = flat[j];
        if (!tk) { ok = k > 0 && hw.length - k <= 1 && hw.slice(0, k).join("").length >= 4; break; }
        if (shortFormOf(tk, hw[k]!) || (k > 0 && tk.length <= 2 && hw[k]![0] === tk[0])) { used.push(toks[j]!); j++; }
        else { ok = k > 0 && hw.slice(0, k).join("").length >= 4; break; }
      }
      const usedLen = used.join("").replace(/\./g, "").length;
      if (ok && used.length && (usedLen >= 4 || (usedLen === 3 && hw.length === 1 && hw[0]!.length >= 6 && !hw[0]!.startsWith(used[0]!)))) best = used;
      // two words written as one ("MTBLANC") or one written as two ("MT BLANC" = MONTBLANC)
      if (!best && hw.length === 1 && flat[i + 1]) {
        const two = t + flat[i + 1]!;
        if (two.length >= 6 && editDistance(two, hw[0]!, 2) <= 2) best = [toks[i]!, toks[i + 1]!];
      }
    }
    if (best) out.push({ house: h, used: best });
  }
  return out;
}

/** Omni (the list filed as "Sonia" until ROUND 179.4) writes the gender as a last mark: "D." = dama (Women), "H." = hombre (Men) — owner rule M8. */
export function omniGender(text: string): "M" | "W" | "" {
  const w = rawWords(text);
  if (w.includes("D") && !w.includes("H")) return "W";
  if (w.includes("H") && !w.includes("D")) return "M";
  return "";
}

export const isSignatureName = (stripped: string): boolean => SIGNATURE_NAMES.has(stripped.trim());

/** The kind of product, as Review compares it: a set is a set whatever it holds (body lotion, gel, a mini), a body
 *  product is a body product, a tester is a tester, a refill a refill. Exact sub-kind still ranks first. */
export function offerKind(flags: readonly string[], conc = ""): string {
  if (flags.includes("TESTER") || flags.includes("UNBOXED")) return "TESTER"; // owner M5: unboxed = tester
  if (flags.includes("REFILL")) return "REFILL";
  if (flags.includes("SET")) return "SET";
  if (flags.includes("MINI")) return "MINI";
  if (flags.includes("BODY") || conc === "MIST") return "BODY";
  if (flags.includes("OIL")) return "OIL";
  if (flags.includes("VARIOUS")) return "VARIOUS";
  return "";
}

/** The same bottle for Review (owner M2: 100 ≈ 105 ≈ 120 is one bottle; never 60, 50, 30 or a mini; 3.0 oz = 90 is
 *  its own bottle): equal, or inside one of these groups. A set's printed size is often a piece's size, so a set is never
 *  dropped by size — it ranks by it. */
const SAME_BOTTLE: number[][] = [[100, 105, 106, 110, 118, 120], [80, 85], [236, 240], [125, 130], [200, 207]];
export function sizeOfferable(line: number | null, item: number | null, lineIsSet: boolean): boolean {
  if (line == null || item == null || lineIsSet) return true;
  if (Math.abs(line - item) <= 0.5) return true;
  return SAME_BOTTLE.some((g) => g.some((x) => Math.abs(x - line) <= 0.5) && g.some((x) => Math.abs(x - item) <= 0.5));
}
