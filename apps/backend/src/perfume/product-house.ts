/**
 * PRODUCT → HOUSE. Owner 12-10-2026 05:43 CT: "Red jeans Versace one million Paco man . Your engine is not working . Our
 * clients wrote in Spanish and English." A line that prints the PRODUCT but not the house ("RED JEANS D.", "ONE MILLION H.",
 * "LA VIDA ES BELLA", "PRINCESA AURORA") is read as that product's house — learned from the item master itself: every
 * product phrase (1–4 words of an item name) and the house(s) that file it. A phrase names a house only when ONE house owns
 * it (or so dominates it that the rest are a different line sharing a word: 5+ items and 10× all others together).
 * Spanish and English read the same; one typing slip is forgiven in a 2+ word phrase ("BLUE JENS" = BLUE JEANS).
 */
import { editDistance, rawWords, SPANISH } from "./suggest-words.js";

/** Words that never tell a product apart: type, gender, size, set and packing words, and the small joining words
 *  (dropped on BOTH sides, so "AQUA DI GIOIA" = "ACQUA GIOIA", "AIRES DEL TIEMPO" = "L AIR DU TEMPS"). */
const DROP = new Set(["EDT", "EDP", "EDC", "PARFUM", "PERFUME", "PERFUM", "PERF", "COLOGNE", "SPRAY", "SPR", "SP", "EAU", "TOILETTE",
  "DE", "DI", "DU", "DEL", "DA", "OF", "THE", "LE", "LA", "L", "EL", "LOS", "LAS", "Y", "AND", "&", "BY", "POR", "FOR", "POUR", "PARA",
  "MEN", "WOMEN", "MAN", "WOMAN", "HOMME", "FEMME", "HIM", "HER", "H", "D", "M", "W", "U", "MUJER", "HOMBRE", "DAMA", "CABALLERO",
  "UNISEX", "TESTER", "TST", "T", "SET", "GIFT", "MINI", "MINIS", "PZ", "PZS", "PZAS", "PC", "PCS", "OZ", "ML", "NEW", "NUEVO",
  "BOX", "BOXED", "UNBOX", "UNBOXED", "UB", "CAJA", "SIN", "CAP", "VAPO", "NATURAL", "SPLASH", "S", "G", "B", "ROLL", "ON", "ROLLON",
  "SAMPLE", "VIAL", "TRAVEL", "BODY", "LOTION", "MIST", "SHOWER", "GEL", "CREAM", "DEO", "DEODORANT", "STICK", "SOAP", "BALM", "AFTER",
  "SHAVE", "POCKET", "REFILL", "REFIL", "INTENSE"]);
const NUMBER_WORD: Record<string, string> = { ONE: "1", UNO: "1", UN: "1", TWO: "2", DOS: "2", THREE: "3", TRES: "3", FOUR: "4", CUATRO: "4", FIVE: "5", CINCO: "5" };
const EXTRA: Record<string, string[]> = { AQUA: ["ACQUA"], AGUA: ["ACQUA"], ES: ["EST"], VIDA: ["VIE"], BELLA: ["BELLE"] };
/** One word alone is a house only when it is a real product word — never a colour, a note or a common word. */
const COMMON = new Set(["RED", "BLUE", "BLACK", "WHITE", "GOLD", "SILVER", "PINK", "ROSE", "ROUGE", "NOIR", "BLANC", "GREEN", "PURPLE",
  "OUD", "MUSK", "AMBER", "VANILLA", "LOVE", "NIGHT", "INTENSE", "SPORT", "FRESH", "CLASSIC", "ELIXIR", "ABSOLU", "EXTREME", "PRIVE",
  "COLLECTION", "EDITION", "LIMITED", "ORIGINAL", "SIGNATURE", "ROYAL", "LUXURY", "PRIVATE", "BODY", "LOTION", "MIST", "CREAM", "GEL",
  "SHOWER", "BLOOM", "FLOWER", "FLORAL", "SECRET", "DREAM", "MAGIC", "CRYSTAL", "DIAMOND", "STAR", "SUN", "SUMMER", "WINTER", "SPRING",
  "CITY", "PARIS", "LONDON", "DUBAI", "VETIVER", "ROMANCE", "PRINCESS", "QUEEN", "KING", "PRINCE", "LADY", "GIRL", "BOY", "MAN", "WILD",
  "SWEET", "CANDY", "SUGAR", "CHERRY", "COCONUT", "LEATHER", "WOOD", "WOODS", "TOBACCO", "SPICE", "ESSENCE", "ACQUA", "AQUA", "AIR"]);

/** The product words of a text, Spanish and English read the same. */
export function productWords(text: string): string[] {
  const out: string[] = [];
  // "5TA AVENIDA" / "5TH AVENUE": the number and its ordinal ending are one word (rawWords splits "5TH" into 5 + TH).
  const raw = rawWords(text).reduce<string[]>((a, w) => {
    if (/^(?:TH|TA|ST|ND|RD|O|A)$/.test(w) && a.length && /^\d+$/.test(a[a.length - 1]!)) a[a.length - 1] = `${a[a.length - 1]}TH`; else a.push(w);
    return a;
  }, []);
  for (let i = 0; i < raw.length; i++) {
    const w0 = raw[i]!;
    if (/^\d+$/.test(w0) && /^(?:ML|OZ|Z|PC|PCS|PZ|PZS|PZAS|X)$/.test(raw[i + 1] ?? "")) { i++; continue; } // "7ML", "4PZ"
    if (/^\d+\.\d+$/.test(w0)) continue;
    for (const w of w0.split(".").filter(Boolean)) {
      if (DROP.has(w) || /^\d+(?:OZ|ML|PC|PCS|PZ|PZAS)$/.test(w) || /^\d{6,}$/.test(w)) continue;
      if (/^(?:30|50|60|75|80|90|100|105|110|120|125|150|200|236)$/.test(w)) continue;
      if (Object.hasOwn(NUMBER_WORD, w)) { out.push(NUMBER_WORD[w]!); continue; }
      if (Object.hasOwn(EXTRA, w)) { out.push(...EXTRA[w]!); continue; }
      if (Object.hasOwn(SPANISH, w) && SPANISH[w]!.length) { out.push(...SPANISH[w]!.filter((x) => !DROP.has(x))); continue; }
      out.push(w);
    }
  }
  return out;
}

export type ProductHouseIndex = { phrases: Map<string, string>; byFirst: Map<string, string[]> };

/** Learn product phrase → house from the item master (items whose house is known). */
export function productHouseIndex(items: ReadonlyArray<{ brand: string; name: string }>, canonical: (b: string) => string): ProductHouseIndex {
  const seen = new Map<string, Map<string, number>>();
  for (const it of items) {
    const house = canonical(it.brand ?? "");
    if (!house) continue;
    const hw = new Set(productWords(house));
    const w = productWords(it.name ?? "").filter((x) => !hw.has(x));
    const done = new Set<string>();
    for (let n = 1; n <= Math.min(4, w.length); n++) for (let i = 0; i + n <= w.length; i++) {
      const ph = w.slice(i, i + n).join(" ");
      if (done.has(ph)) continue; done.add(ph);
      const m = seen.get(ph) ?? new Map<string, number>(); m.set(house, (m.get(house) ?? 0) + 1); seen.set(ph, m);
    }
  }
  const phrases = new Map<string, string>(); const byFirst = new Map<string, string[]>();
  for (const [ph, m] of seen) {
    const ranked = [...m].sort((a, b) => b[1] - a[1]);
    const rest = ranked.slice(1).reduce((t, [, k]) => t + k, 0);
    if (m.size !== 1 && !(ranked[0]![1] >= 5 && ranked[0]![1] >= 10 * rest)) continue;
    const words = ph.split(" ");
    if (words.length === 1 && (ph.length < 5 || COMMON.has(ph) || /^\d+$/.test(ph) || ranked[0]![1] < 2)) continue;
    if (words.every((x) => COMMON.has(x) || /^\d+$/.test(x))) continue;
    phrases.set(ph, ranked[0]![0]);
    const k = words[0]!.slice(0, 2); const l = byFirst.get(k) ?? []; l.push(ph); byFirst.set(k, l);
  }
  return { phrases, byFirst };
}

/** The house a line names through its product, or "" — the longest phrase wins; two houses at that length → "". */
export function houseFromProduct(text: string, idx: ProductHouseIndex | null): string {
  if (!idx || !idx.phrases.size) return "";
  const t = productWords(text);
  for (let n = Math.min(4, t.length); n >= 1; n--) {
    const found = new Set<string>();
    for (let i = 0; i + n <= t.length; i++) {
      const ph = t.slice(i, i + n).join(" ");
      const exact = idx.phrases.get(ph);
      if (exact) { found.add(exact); continue; }
      // one typing slip per word of 4+ letters, only in a phrase of 2+ words ("BLUE JENS", "EXCLAMACION" is one long word: 2 slips at 10+)
      const words = ph.split(" ");
      if (n === 1 && ph.length < 8) continue;
      for (const cand of idx.byFirst.get(words[0]!.slice(0, 2)) ?? []) {
        const cw = cand.split(" ");
        if (cw.length !== n) continue;
        if (cw.every((c, k) => c === words[k] || (c.length >= 4 && words[k]!.length >= 4 && editDistance(c, words[k]!, 2) <= (Math.min(c.length, words[k]!.length) >= 8 ? 2 : 1)))) found.add(idx.phrases.get(cand)!);
      }
    }
    if (found.size === 1) return [...found][0]!;
    if (found.size > 1) return "";
  }
  return "";
}
