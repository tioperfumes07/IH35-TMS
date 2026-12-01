-- 202617660100 — LEAD 2026-11-30: one check can pay several bills (A/P), and a check number still cannot be reused.
--
-- FINDING: applyVendorBillPaymentBatch (vendor-bill-payments.routes.ts — also the engine behind Write Check in checks.routes.ts)
--   writes ONE accounting.bill_payments row per bill it pays, every row of the batch carrying the same check number. The guard
--   from 202612230000 (uq_bill_payments_tms_native_check_number: UNIQUE (company, bank, check_number) for TMS-native rows) lets
--   only ONE row hold a check number, so the 2nd bill of the same check fails with 23505 — a check paying two bills can never
--   be written. Prod: 0 rows with a payment_batch_id, so it never surfaced (local real-PG test in #30379 reproduces it).
-- RULE (QuickBooks / McLeod): one check = one check number per bank account, applied to as many bills as it pays.
-- FIX: the same guard as an exclusion constraint: two live TMS-native rows of the same company, bank and check number must
--   belong to the SAME payment batch (a row with no batch counts as its own batch). Same partial scope as the old index.
--   Reusing a check number across two payments is still refused (23P01); one check across many bills is allowed.
-- btree_gist gives the uuid / text equality and uuid <> operators the constraint needs (contrib, ships with PG16).
BEGIN;

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

ALTER TABLE accounting.bill_payments DROP CONSTRAINT IF EXISTS ex_bill_payments_tms_native_check_number;
ALTER TABLE accounting.bill_payments
  ADD CONSTRAINT ex_bill_payments_tms_native_check_number
  EXCLUDE USING gist (
    operating_company_id WITH =,
    from_bank_account_id WITH =,
    check_number WITH =,
    (coalesce(payment_batch_id, id)) WITH <>
  )
  WHERE (qbo_bill_payment_id IS NULL AND revoked_at IS NULL AND check_number IS NOT NULL AND from_bank_account_id IS NOT NULL);

DROP INDEX IF EXISTS accounting.uq_bill_payments_tms_native_check_number;

COMMIT;
