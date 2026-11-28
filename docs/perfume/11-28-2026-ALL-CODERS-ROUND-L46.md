# ROUND L.46 — 11-28-2026 17:35 CT (23:35 UTC) — LEAD → CC1, CC2 (CC3 stays on L.45.3)
Owner 17:17 / 17:20 / 17:24 CT (register rows 29–35). Finish your L.45 box first, then this one. Same law: FAST MERGE when local
tests + touched guards pass; backend tests on your own local migrated Postgres; never a test row on production.

```
CC1 — ROUND L.46.1 — "ON THE BOOKS" AUTOMATICALLY, NO BULK CARD
MEASURED: Customers page "Make ScentsX customer" card: 918 eligible (every company with an email, leads included), loads 500.
  scentsx.customer_links 2 · vendor_links 33 of 49 approved vendors. Owner: "i dont know what that is supposed to do".
REQUIRED:
 1. Remove BulkMakeScentsxCustomerCard from the Customers page (keep the engine).
 2. First quote / sales order / ScentsX invoice for an APPROVED customer creates its ScentsX customer link in the same
    transaction (existing link writer); a lead (approved_at NULL) is refused with "Approve this company as a customer first".
 3. Same for vendors: first PO / bill for an APPROVED vendor creates the ScentsX vendor link; a lead is refused.
 4. Profile header shows "On the books since <date>" (or "Not on the books yet — created with the first quote / PO").
GUARD: backend test on-the-books.test.ts (approved customer → quote → link exists; lead → refused; second quote → still one link;
  same three for a vendor PO) + vitest + the guard list. DEADLINE 03:00 UTC 11-29. Missed → LEAD takes it.
PATCH: ~/TIO-Email-Export/_stage/CC1-L46-on-the-books.patch
```

```
CC2 — ROUND L.46.2 — PRICE DESK: EVERY FILE'S DATA WIRED (inventory, costs, avg cost, items, descriptions)
MEASURED: perfume.items 31,397, internal_code filled on 0; Purchase › My inventory 3,854 rows (descriptions fixed by #30110);
  inventory file 008 = 204,210 units on 1,547 lines (11-27); item_costs ~4,305; price_list_rows ~497,003; perfume.item_stock 0 rows.
REQUIRED — one audit table in the patch notes (file → table → desk column → live count), then fix every gap:
 1. Inventory file: qty by site (loc:008 etc.), last cost, avg cost, purchase date, qty purchased / sold, SKU → each desk column.
    Avg cost today comes only from costs typed on the desk — wire the file's avg cost when the file has it.
 2. Item cost history (perfume.item_costs) → item profile Cost history + desk last / avg cost agree for the same item.
 3. Internal code: 0 of 31,397 items carry one — read the owner's inventory file column (SKU / internal code) into
    perfume.items.internal_code where it is one item ⇄ one code; list conflicts for the owner, never guess.
 4. P1 pending item 11: "confirm new prices from a comparison into my lists" — a selection on Purchase / Wholesale → Confirm →
    writes my offer price for those items (history row each).
GUARD: desk.*.test.ts on local Postgres (each wired column asserted from a seeded file) + the guard list.
DEADLINE: 03:00 UTC 11-29. Missed → LEAD takes it.
PATCH: ~/TIO-Email-Export/_stage/CC2-L46-desk-wiring.patch
```

LEAD L.46.0 (LEAD codes it): Leads review tabs (My contacts › Phone contacts to assign with select / assign / delete, Emails
without company, Similar names one pair at a time), Customers / Vendors pages show only their list, creator search boxes over
unassigned records, names left + clickable + proper format.
