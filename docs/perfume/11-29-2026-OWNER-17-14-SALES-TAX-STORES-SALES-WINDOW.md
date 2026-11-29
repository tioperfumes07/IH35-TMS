# Owner order 2026-11-29 17:14 CT — sales tax per store, duty free, store tabs, sales window, receive inventory, left-aligned labels

## Verbatim
> i want you to read all the following and also save in repo and assign. fix the issues, find the solution and implement, i want no
> patchwork, only longterm permanent fixes. for every location the sales tax might be different, and for duty free shops there should be no
> sales tax, i need you to research duty free. invoicing standards sales etc. trucking has no tax lines because trucking does not charge a
> sales tax. also, for sales, we will need a screen per store, so tab per store in my user. i am still missing my sales window view, as in
> control that looks the way the ticket or invoice will look, where we input the customer number, or name, search for it etc and its data
> comes out and the sales lines etc. you know the format. receive inventory should be in inventory module. all screens by law must have the
> descriptions, names or whatever on left side not centered i already instructed to do this app wide. now.

## Measured (prod, 2026-11-29 23:20 UTC)
- perfume.locations (12): 008 Perfume Bodega Laredo (warehouse) · 005 Hidalgo-McAllen · 011 Laredo · 012 El Paso · 018 Otay · 019 San Isidro ·
  229 Calexico (stores) · 230 Austin · 231 New Orleans · 002 · T1 · TRANSIT. No tax rate, no duty-free flag, no state on any location.
- Stores are in THREE states: Texas (Laredo, McAllen, El Paso, Austin), California (Otay, San Ysidro, Calexico), Louisiana (New Orleans).
- ScentsX tax today: one fixed 8.25 % (TX_RATE_BPS) for every sale — wrong outside Laredo-rate jurisdictions and for duty-free.
- accounting.invoice_lines: 0 tax lines and 0 invoices with tax_cents in ANY company (trucking never charges sales tax).
- Shared send check `invoice.total_equals_lines` (apps/backend/src/driver-finance/feed-gate/feed-gate.checks.ts) = Σ ALL lines + tax_cents;
  recomputeInvoiceTotals (accounting/db-scope.ts) makes tax_cents = Σ tax lines → every taxed invoice is refused at send (tax counted twice).

## Research (sources)
- Laredo combined 8.25 % = TX 6.25 + Webb County 0.50 + City of Laredo 1.25 + Laredo transit 0.25 (Avalara Laredo page; Texas Comptroller
  local rates). Rates vary by city/ZIP → rate per store, never one constant.
- Texas Tax Code §151.307 and 34 TAC §3.323: an export is tax-free only with proof — carrier bill of lading to a point outside the US, licensed
  customs-broker certification, or the destination country's entry document (Mexico: pedimento); a foreign passport is NOT proof.
- §3.323(e) / §151.307(d): a store may REFUND tax collected to the purchaser after receiving export proof; with a customs-broker certification
  the refund may not be paid before 24 hours after the stated export time in a county bordering Mexico (7 days elsewhere); refund record +
  originals kept; refunds reported on the supplemental report with the sales-tax return; early/undocumented refund = seller liable + interest.
- Duty-free: a duty-free store sells for export under customs supervision (bonded) — no state sales tax on its sales; a sale TO a duty-free
  shop is a sale for resale/export (resale certificate or export proof). Owner rule: duty-free shops = no sales tax.

## Permanent design (no constant rates)
1. Each location carries its tax: state, jurisdiction name, combined rate (bps), duty_free flag, source + verified date (Inventory › Sites).
2. taxDecision(customer, location): duty-free location → none; export proof → none; resale certificate / sales-tax ID / out-of-state /
   out-of-country customer → none; customer type "Duty free" → none; else the LOCATION's rate. No rate on the location → invoicing refused
   with "set the sales tax rate for <store> on Inventory › Sites" (never a guessed rate).
3. The tax line names its jurisdiction and rate; Sales tax report groups by jurisdiction.
4. Shared send check: total = Σ non-tax lines + tax (same formula as recomputeInvoiceTotals) — behavior-neutral for trucking (0 tax lines).
5. Shipper-export refund per §3.323(e) with the 24-hour border-county wait enforced and the refund record kept.

## Assignment
- LEAD: items 1, 2, 4 (migration + tax engine + check) · Receive inventory → Inventory module · store sale landing.
- CC1: Sales window in the CONTROL ticket/invoice layout (customer no. / name search → customer data; lines; totals) + one tab per store.
- CC2: official rate research for every store (Texas Comptroller, California CDTFA, Louisiana) with source + date → board; shipper-export
  refund flow (§3.323(e) waits) on the existing credit-memo/refund engines.
- CC3: left-aligned labels/descriptions sweep across every perfume screen (owner law) + L.63 catalogs.
