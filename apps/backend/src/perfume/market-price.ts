/**
 * TIO market price engine — the ONE suggested price (owner 12-10-2026 10:52 CT: "the suggested price … is not based on real live
 * market data … design an engine that will give the perfect suggested price"). Pure function, cents in / cents out, no SQL.
 * Owner rules: 11-23 / 11-25 (Laredo match, testers, sales, 27%), 12-03 (credit ladder), 12-07 (HK Price 10 down), 11-27 (round up
 * $0.25 only what we calculate), vendor price never a regular's price. Owner decisions 12-10 11:05 CT: match the LOWEST of
 * Esperanza / Omni / Broadway; never raise (flag when Laredo is higher); never below average cost ($0-cost free goods: no floor).
 * Design: project doc claude/12-10-2026-LEAD-MARKET-PRICE-ENGINE-DESIGN.md. Mirror of tools/perfume-audit/market_engine.py.
 */
export type LaredoPrice = { store: string; cents: number | null; checkLink?: string };
export type MarketInputs = {
  avg_cost_cents: number | null;      // HK average cost (the floor); 0 / null = free goods
  my_list_cents: number | null;       // my offer list cash price (typed — never rounded)
  laredo: LaredoPrice[];              // Esperanza, Omni, Broadway current lists
  sales_low_cents: number | null;     // cheapest real sale (>= $1)
  sales_last_cents: number | null;    // last real sale (>= $1)
  price10_cents: number | null;       // HK Price 10
  vendor_low_cents: number | null;    // lowest current buy-vendor price (>= $1), EXW vendors at their landed price (L.120)
  is_tester: boolean;
  regular_list_cents?: number | null; // tester: its regular's my-list price
  tester_pct?: number | null;         // tester: % of regular (default 70; per-item override e.g. 75)
};
export type MarketRule = "M1" | "M1-L" | "M1-P10" | "M2" | "M3" | "M4" | "M5" | "M6" | "T1" | "T2" | "T3" | "T4" | "T5";
export type MarketSuggestion = {
  cash_cents: number | null; credit_cents: number | null; rule: MarketRule; reason: string;
  confidence: "A" | "B" | "C" | "—"; flags: string[];
};

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;
/** Up to the next $0.25 (only for prices this engine calculates). */
export const up25 = (cents: number) => Math.ceil(Math.round(cents * 1e6) / 1e6 / 25) * 25;
const pos = (c: number | null | undefined): number | null => (c != null && c > 0 ? c : null);

/** L.120 (owner 12-11-2026 11:45 CT): a vendor outside the US lists EXW (Dubai, Panama, Netherlands, Hong Kong …). Its offer is
 *  shown as listed, then 10% tariff, then the estimated landed price = offer × 1.10 + $1.00 freight per piece, up to the next
 *  $0.25. Every comparison (cheapest vendor, the engine's vendor low) uses the landed price; a US vendor's landed = its offer. */
export const EXW_TARIFF_PCT = 10;
export const EXW_FREIGHT_CENTS = 100;
export function exwTariffCents(offerCents: number): number { return Math.round((offerCents * EXW_TARIFF_PCT) / 100); }
export function landedCents(offerCents: number, exwCountry: string | null | undefined): number {
  if (!exwCountry) return offerCents;
  return up25(offerCents + exwTariffCents(offerCents) + EXW_FREIGHT_CENTS);
}
export const exwLabel = (exwCountry: string | null | undefined): string => (exwCountry ? `EXW ${exwCountry.toUpperCase()}` : "");

/** B7 (109.3): a list whose name contains "thru <date>", "until <date>", "valid to <date>" etc. expires on that date.
 *  Returns the parsed expiry Date, or null if none found. Year defaults to current year when omitted. */
const MONTH_NAMES: Record<string, number> = {
  jan:1, feb:2, mar:3, apr:4, may:5, jun:6, jul:7, aug:8, sep:9, oct:10, nov:11, dec:12,
  january:1, february:2, march:3, april:4, june:6, july:7, august:8, september:9, october:10, november:11, december:12,
};
const EXPIRY_RE = /(?:thru|through|until|valid\s+to|valid\s+thru|good\s+thru)\s+([A-Za-z]+\.?)\s+(\d{1,2})(?:\s+(\d{4}))?/i;
export function parseLabelExpiry(text: string, today: Date = new Date()): Date | null {
  const m = EXPIRY_RE.exec(text);
  if (!m) return null;
  const [, monthStr, dayStr, yearStr] = m;
  const month = MONTH_NAMES[(monthStr ?? "").toLowerCase().replace(/\./g, "")];
  if (!month) return null;
  const day = parseInt(dayStr ?? "0", 10);
  if (!day) return null;
  const year = yearStr ? parseInt(yearStr, 10) : today.getFullYear();
  return new Date(year, month - 1, day);
}
/** Returns true when the list/vendor name contains an expiry date that is before today. */
export function isListNameExpired(text: string, today: Date = new Date()): boolean {
  const expiry = parseLabelExpiry(text, today);
  if (!expiry) return false;
  return expiry < new Date(today.getFullYear(), today.getMonth(), today.getDate());
}

/** B1 (109.3): returns true when a competitor price is an outlier — below 50 % of the item's avg cost
 *  OR below 50 % of the median of the other Laredo prices (≥1 other present). */
export function isLaredoOutlier(price: number, avgCost: number | null, otherPrices: number[]): boolean {
  if (avgCost != null && avgCost > 0 && price < avgCost * 0.5) return true;
  const others = otherPrices.filter((p) => p > 0);
  if (others.length > 0) {
    const sorted = [...others].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
    if (median > 0 && price < median * 0.5) return true;
  }
  return false;
}

/** Credit = cash + $0.50 (< $20) / $0.75 ($20–$40) / $1.00 (>= $40); a price matched DOWN to Laredo keeps credit = cash (12-03). */
export function creditOf(cash: number, laredoLow: number | null, matchedDown: boolean): number {
  if (matchedDown || (laredoLow != null && cash >= laredoLow)) return cash;
  return cash + (cash < 2000 ? 50 : cash < 4000 ? 75 : 100);
}

/** L.139: the Laredo store a competitor vendor is ("La Esperanza Fragrances (Clasica / Versailles - Vikram)" → "Esperanza",
 *  "Broadway (wholesale competition)" → "Broadway", "Omni (wholesale competition)" → "Omni"); null for any other vendor. Exact-name
 *  lookups missed 2 of 3. ROUND 179.4 (owner 12-16 11:53 ET "SONIA IN THE LISTS IS OMNI"): the list once filed under "Sonia" is Omni's —
 *  "Sonia" is no Laredo store (a customer named Sonia is a person, never a store). */
// L.155: Omni is a Laredo store too (owner 12-12 14:04 CT); it prices as soon as its list is imported.
export const LAREDO_STORES = ["Esperanza", "Broadway", "Omni"] as const;
export function laredoStoreOf(vendorName: string | null | undefined): (typeof LAREDO_STORES)[number] | null {
  const n = (vendorName ?? "").toLowerCase();
  for (const s of LAREDO_STORES) if (new RegExp(`\\b${s.toLowerCase()}\\b`).test(n)) return s;
  return null;
}

export function suggestPrice(x: MarketInputs): MarketSuggestion {
  const flags: string[] = [];
  // B1: skip checkLink prices; they are not used for matching, only for display.
  for (const l of x.laredo) if (l.checkLink && pos(l.cents) != null) flags.push(l.checkLink);
  const lar = x.laredo.filter((l) => pos(l.cents) != null && !l.checkLink) as Array<{ store: string; cents: number }>;
  // tie → alphabetical store (same as the Excel engine)
  const low = lar.length ? lar.reduce((a, b) => (b.cents < a.cents || (b.cents === a.cents && b.store < a.store) ? b : a)) : null;
  const L = low?.cents ?? null;
  const floor = pos(x.avg_cost_cents);
  if (x.avg_cost_cents === 0) flags.push("FREE GOODS ($0 cost)");
  let cash: number | null = null; let rule: MarketRule = "M6"; let reason = ""; let confidence: MarketSuggestion["confidence"] = "C";
  let matchedDown = false;

  if (x.is_tester) {
    const sale = x.sales_last_cents != null && x.sales_last_cents >= 100 ? x.sales_last_cents : null;
    const pct = x.tester_pct ?? 70;
    if (sale != null) { cash = sale; rule = "T1"; reason = `Our sale price ${usd(sale)}`; confidence = "B"; }
    else if (pos(x.vendor_low_cents) != null) { cash = x.vendor_low_cents!; rule = "T2"; reason = `Lowest vendor list ${usd(cash)}`; confidence = "B"; }
    else if (pos(x.regular_list_cents) != null) { cash = up25((x.regular_list_cents! * pct) / 100); rule = "T3"; reason = `Regular ${usd(x.regular_list_cents!)} × ${pct}%`; confidence = "B"; }
    else if (pos(x.price10_cents) != null) { cash = x.price10_cents!; rule = "T5"; reason = `HK Price 10 ${usd(cash)}`; confidence = "B"; }
    if (L != null && (cash == null || L <= cash)) {
      const under = up25(L * 0.9);
      if (cash == null || under < cash) { cash = under; rule = "T4"; reason = `10% under ${low!.store} ${usd(L)}`; confidence = "A"; matchedDown = true; }
    }
    // L.140: a tester on my list with no market rule keeps my list — M6 is "No list, Laredo, sale, Price 10, vendor or cost".
    if (cash == null && pos(x.my_list_cents) != null) { cash = x.my_list_cents!; rule = "M1"; reason = `My list ${usd(cash)} (tester, no market data)`; confidence = "B"; }
    // L.137 never raise (design 12-10 guard; D3): a tester already on my list is never suggested above it.
    // Measured 12-12: 247 of 1,530 in-stock items were (e.g. Tous Your Powers tester list $15.05 → T5 $20.00).
    if (cash != null && pos(x.my_list_cents) != null && cash > x.my_list_cents!) {
      flags.push(`MY LIST LOWER — not raising (${rule} ${usd(cash)})`);
      reason = `My list ${usd(x.my_list_cents!)} — ${reason} is higher`;
      cash = x.my_list_cents!; matchedDown = false;
    }
  } else if (pos(x.my_list_cents) != null) {
    const P = x.my_list_cents!;
    const cands: Array<[number, MarketRule, string]> = [[P, "M1", `My list ${usd(P)}`]];
    if (L != null && L < P) cands.push([L, "M1-L", `Lowered to ${low!.store} ${usd(L)}`]);
    if (pos(x.price10_cents) != null && x.price10_cents! < P) cands.push([x.price10_cents!, "M1-P10", `Lowered to HK Price 10 ${usd(x.price10_cents!)}`]);
    [cash, rule, reason] = cands.reduce((a, b) => (b[0] < a[0] ? b : a));
    confidence = L != null ? "A" : "B"; matchedDown = rule !== "M1";
    if (L != null && L > P) flags.push(`LAREDO HIGHER (${low!.store} ${usd(L)}) — not raising`);
  } else if (L != null) { cash = L; rule = "M2"; reason = `Match ${low!.store} ${usd(L)}`; confidence = "A"; matchedDown = true; }
  else if (x.sales_low_cents != null && x.sales_low_cents >= 100) { cash = x.sales_low_cents; rule = "M3"; reason = `Cheapest sale ${usd(cash)}`; confidence = "B"; }
  else if (pos(x.price10_cents) != null) { cash = x.price10_cents!; rule = "M4"; reason = `HK Price 10 ${usd(cash)}`; confidence = "B"; }
  else if (floor != null) { cash = up25(floor / 0.73); rule = "M5"; reason = "No market data — avg cost at 27% margin"; confidence = "C"; }

  if (cash == null) {
    // L.146: a regular item's vendor cost is never a selling price, so it stays NEEDS PRICE — but the reason must not say "no vendor"
    // when one exists. Measured 12-12: 5,511 of 7,969 M6 rows carried a vendor price under a reason that said there was none.
    const v = pos(x.vendor_low_cents);
    const reason = v != null && !x.is_tester
      ? `No list, Laredo, sale, Price 10 or cost — only a vendor cost ${usd(v)} (not a selling price)`
      : "No list, Laredo, sale, Price 10, vendor or cost";
    return { cash_cents: null, credit_cents: null, rule: "M6", reason, confidence: "—", flags: [...flags, "NEEDS PRICE"] };
  }
  if (floor != null && cash < floor) { flags.push(`STOPPED AT COST (market ${usd(cash)})`); cash = up25(floor); matchedDown = false; }
  if (!x.is_tester && pos(x.vendor_low_cents) != null && x.vendor_low_cents! < cash) flags.push(`VENDOR BELOW (${usd(x.vendor_low_cents!)})`);
  return { cash_cents: cash, credit_cents: creditOf(cash, L, matchedDown), rule, reason, confidence, flags };
}
