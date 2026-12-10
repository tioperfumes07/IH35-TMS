import { readFileSync } from "node:fs";
import { suggestPrice } from "../../../apps/backend/src/perfume/market-price.ts";
const rows = JSON.parse(readFileSync(process.argv[2], "utf8")) as any[];
const c = (v: number | null) => (v == null ? null : Math.round(v * 100));
let same = 0; const diff: any[] = [];
for (const [i, me] of rows) {
  const r = suggestPrice({ avg_cost_cents: c(i.avg_cost), my_list_cents: c(i.my_list), laredo: i.laredo.map(([p, s]: any) => ({ store: s, cents: c(p) })),
    sales_low_cents: c(i.sales_low), sales_last_cents: c(i.sales_last), price10_cents: c(i.price10), vendor_low_cents: c(i.vendor_low), is_tester: i.is_tester,
    regular_list_cents: c(i.regular_list), tester_pct: i.tester_pct });
  const ok = r.cash_cents === c(me.cash) && r.credit_cents === c(me.credit) && r.rule === me.rule && r.flags.join("|") === me.flags.join("|");
  if (ok) same++; else diff.push({ i, py: me, ts: r });
}
console.log("rows", rows.length, "identical", same, "different", diff.length);
for (const d of diff.slice(0, 5)) console.log(JSON.stringify(d));
