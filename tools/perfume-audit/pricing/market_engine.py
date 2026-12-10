"""TIO market price engine — owner rules (11-23, 11-25, 12-03, 12-07, 12-09) + owner decisions 12-10-2026.
Design: project doc claude/12-10-2026-LEAD-MARKET-PRICE-ENGINE-DESIGN.md. Same ladder is ported to the app (market-price.ts).
  REGULAR  M1 my list P → lower only: min(P, lowest Laredo L, HK Price 10); L > P → keep P, flag LAREDO HIGHER (12-10 D3: never raise)
           M2 no P → match L      M3 no P/L → cheapest real sale (>= $1)      M4 → HK Price 10
           M5 → avg cost at 27% gross margin, up to next $0.25              M6 → no price, NEEDS PRICE
  TESTER   T1 its sale price → T2 lowest vendor list → T3 regular's list × 70% (override) → T5 HK Price 10 (same as M4) → if L <= result: 90% of L (up $0.25)
  FLOOR    never below average cost (12-10 D1); free goods ($0 cost) have no floor
  VENDOR   never a regular's price (rule 5) — only flagged when cheaper than our suggestion
  CREDIT   cash + $0.50 (< $20) / $0.75 ($20–$40) / $1.00 (>= $40) when cash is below the Laredo price or there is none;
           an item matched DOWN to Laredo keeps credit = cash (12-03)
  ROUND    only calculated prices round UP to $0.25; typed / matched / sold / Price 10 prices are kept exact (11-27)
"""
import math

def up25(x):
    return None if x is None else math.ceil(round(x * 4, 6)) / 4

def credit_of(cash, lar, matched_down):
    if cash is None: return None
    if matched_down or (lar is not None and cash >= lar): return cash
    return round(cash + (0.50 if cash < 20 else 0.75 if cash < 40 else 1.00), 2)

def suggest(*, avg_cost, my_list, laredo, sales_low, sales_last, price10, vendor_low, is_tester, regular_list=None, tester_pct=70):
    """laredo: list of (price, store). Returns dict: cash, credit, rule, reason, conf, flags(list)."""
    flags = []
    lar = [(p, s) for p, s in laredo if p and p > 0]
    L, Ls = min(lar) if lar else (None, None)
    floor = avg_cost if avg_cost and avg_cost > 0 else None
    if floor is None: flags.append("FREE GOODS ($0 cost)")
    matched_down = False
    cash = rule = reason = None; conf = "C"

    if is_tester:
        if sales_last and sales_last >= 1:
            cash, rule, reason, conf = sales_last, "T1", f"Our sale price ${sales_last:.2f}", "B"
        elif vendor_low:
            cash, rule, reason, conf = vendor_low, "T2", f"Lowest vendor list ${vendor_low:.2f}", "B"
        elif regular_list:
            cash, rule, reason, conf = up25(regular_list * tester_pct / 100), "T3", f"Regular ${regular_list:.2f} × {tester_pct:g}%", "B"
        elif price10:
            cash, rule, reason, conf = price10, "T5", f"HK Price 10 ${price10:.2f}", "B"
        if L is not None and (cash is None or L <= cash):
            under = up25(L * 0.90)
            if cash is None or under < cash:
                cash, rule, reason, conf = under, "T4", f"10% under {Ls} ${L:.2f}", "A"
                matched_down = True
    else:
        if my_list:
            cands = [(my_list, "M1", f"My list ${my_list:.2f}")]
            if L is not None and L < my_list: cands.append((L, "M1-L", f"Lowered to {Ls} ${L:.2f}"))
            if price10 and price10 < my_list: cands.append((price10, "M1-P10", f"Lowered to HK Price 10 ${price10:.2f}"))
            cash, rule, reason = min(cands)
            conf = "A" if L is not None else "B"
            matched_down = rule != "M1"
            if L is not None and L > my_list: flags.append(f"LAREDO HIGHER ({Ls} ${L:.2f}) — not raising")
        elif L is not None:
            cash, rule, reason, conf, matched_down = L, "M2", f"Match {Ls} ${L:.2f}", "A", True
        elif sales_low and sales_low >= 1:
            cash, rule, reason, conf = sales_low, "M3", f"Cheapest sale ${sales_low:.2f}", "B"
        elif price10:
            cash, rule, reason, conf = price10, "M4", f"HK Price 10 ${price10:.2f}", "B"
        elif floor:
            cash, rule, reason, conf = up25(floor / 0.73), "M5", "No market data — avg cost at 27% margin", "C"

    if cash is None:
        return dict(cash=None, credit=None, rule="M6", reason="No list, Laredo, sale, Price 10, vendor or cost", conf="—", flags=flags + ["NEEDS PRICE"])
    if floor and cash < floor:
        flags.append(f"STOPPED AT COST (market ${cash:.2f})")
        cash, matched_down = up25(floor), False
    if not is_tester and vendor_low and vendor_low < cash:
        flags.append(f"VENDOR BELOW (${vendor_low:.2f})")
    return dict(cash=cash, credit=credit_of(cash, L, matched_down), rule=rule, reason=reason, conf=conf, flags=flags)
