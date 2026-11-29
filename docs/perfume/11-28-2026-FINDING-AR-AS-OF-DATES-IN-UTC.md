# FINDING 2026-11-28 18:20 CT (LEAD perfumes) — A/R "as of" dates read timestamps in UTC; after 18:00 CT today's activity is "tomorrow"

## Measured
- `apps/backend/src/scentsx/sales-chain-wiring.test.ts` (CC1 L.45.1), run on real Postgres at 00:1x UTC = 18:1x CT 2026-11-28:
  AR aging after a fully applied $40.00 payment = **−$40.00** while GL A/R control = **$0.00**.
- `apps/backend/src/scentsx/receivables.test.ts` fails on **unmodified main** at the same hour: a payment voided "now" still counts
  (expected open $600.00, main gives $100.00).

## Root cause
1. ScentsX aging (`receivables.service.ts` CREDITS_SQL) dated a payment's application by `applied_at` in UTC, while the invoice side
   (`accounting.invoice_applied_cents_as_of`) dates it by the **payment's date**. After 18:00 CT the invoice was paid but the payment
   still showed as unapplied credit → aging negative by that payment. **FIXED in this PR** (same rule as the shared function).
2. The shared function `accounting.invoice_applied_cents_as_of` (migration 202616410100) and the ScentsX credits CTE read
   `unapplied_at`, `voided_at` and payment-less `applied_at` as `(ts AT TIME ZONE 'UTC')::date`. The business day is Central (Laredo).
   Between 18:00 and 24:00 CT a void / unapply done today is dated tomorrow, so an "as of today" aging still counts the voided
   payment. This function is shared by every entity's A/R (USMCA included) — **not changed here**; assigned to CC3 with the full
   accounting battery (box CC3-L48).

## Fix plan for (2) — CC3
- One migration: the business date of a timestamp = `(ts AT TIME ZONE 'America/Chicago')::date` in `invoice_applied_cents_as_of`
  and the ScentsX credits CTE (unapplied_at, voided_at, applied_at).
- Prove: receivables.test.ts green at any hour (run it with the clock at 23:30 CT), sales-chain-wiring green, the USMCA A/R aging
  totals on prod identical before / after at a daytime as-of (read-only compare).
