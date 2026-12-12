/**
 * L.133 — "Apply suggested price to my list" (engine design 12-10 step 4).
 * Pure plan: for each item, the market engine's cash price vs my list price. Only items already on my offer list change;
 * the engine never raises my list (M1 = min(my list, lowest Laredo, HK Price 10), never below avg cost), so a change is a lowering
 * to a stated rule. The write goes through setMyPrice (price_edits history on the row).
 */
import { suggestPrice, type MarketInputs } from "./market-price.js";

export type ApplyDecision =
  | { item_id: string; action: "change"; from: number; to: number; rule: string; reason: string }
  | { item_id: string; action: "unchanged"; price: number }
  | { item_id: string; action: "not_on_my_list"; suggested: number | null }
  | { item_id: string; action: "no_price"; reason: string };

export function planApply(inputs: Map<string, MarketInputs>, itemIds: string[]): ApplyDecision[] {
  const out: ApplyDecision[] = [];
  for (const id of [...new Set(itemIds)]) {
    const inp = inputs.get(id);
    if (!inp) { out.push({ item_id: id, action: "no_price", reason: "item not found" }); continue; }
    const s = suggestPrice(inp);
    if (s.cash_cents == null) { out.push({ item_id: id, action: "no_price", reason: s.reason }); continue; }
    if (inp.my_list_cents == null) { out.push({ item_id: id, action: "not_on_my_list", suggested: s.cash_cents }); continue; }
    if (inp.my_list_cents === s.cash_cents) { out.push({ item_id: id, action: "unchanged", price: s.cash_cents }); continue; }
    // L.137 hard guard: Apply never raises my list (only a stop at average cost could ask for it — that stays a flag on screen).
    if (s.cash_cents > inp.my_list_cents) { out.push({ item_id: id, action: "unchanged", price: inp.my_list_cents }); continue; }
    out.push({ item_id: id, action: "change", from: inp.my_list_cents, to: s.cash_cents, rule: s.rule, reason: s.reason });
  }
  return out;
}
