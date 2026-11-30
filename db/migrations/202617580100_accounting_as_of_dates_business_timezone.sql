-- 202617580100 — ACCOUNTING as-of dates are the company's BUSINESS date (America/Chicago, lib/company-business-date.ts
-- COMPANY_TIME_ZONE), not the UTC date. Defect (measured 2026-11-29 22:20 CT): an as-of report for "today" (Central date) took a
-- payment voided at 22:00 CT as voided on the NEXT day (its UTC date), so the bounced payment still relieved the invoice until
-- midnight CT — every evening 18:00–24:00 CT the A/R aging was short by every payment voided / unapplied that day
-- (ScentsX receivables test: 35,000 instead of 60,000). Same rule now in the TS helpers (invoice-applied-cents.ts) and the aging /
-- statement services; guard verify-books-date-is-business-timezone keeps it.
BEGIN;

CREATE OR REPLACE FUNCTION accounting.invoice_applied_cents_as_of(p_invoice_id uuid, p_as_of date)
 RETURNS bigint
 LANGUAGE sql
 STABLE
AS $function$
  SELECT COALESCE(SUM(pa.amount_cents), 0)::bigint
    FROM accounting.invoices i
    JOIN accounting.payment_applications pa
      ON pa.invoice_id = i.id
     AND pa.operating_company_id = i.operating_company_id
    LEFT JOIN accounting.payments p
      ON p.id = pa.payment_id
     AND p.operating_company_id = pa.operating_company_id
   WHERE i.id = p_invoice_id
     -- dated by the payment's date when the application has a payment, by the application's own business date when it has none
     AND COALESCE(p.payment_date, (pa.applied_at AT TIME ZONE 'America/Chicago')::date) <= p_as_of
     -- an application unapplied on/before the business date applies nothing
     AND (pa.unapplied_at IS NULL OR (pa.unapplied_at AT TIME ZONE 'America/Chicago')::date > p_as_of)
     AND CASE
           -- payment-backed: the payment exists and is not voided on/before the business date
           WHEN pa.payment_id IS NOT NULL
             THEN p.id IS NOT NULL AND (p.voided_at IS NULL OR (p.voided_at AT TIME ZONE 'America/Chicago')::date > p_as_of)
           -- payment-less: only the live JE that credited A/R relieves the invoice — no source, no relief
           ELSE pa.source_journal_entry_id IS NOT NULL
                AND accounting.journal_entry_live_as_of(pa.source_journal_entry_id, p_as_of)
         END;
$function$;

CREATE OR REPLACE FUNCTION accounting.journal_entry_live_as_of(p_je_id uuid, p_as_of date)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
  SELECT EXISTS (
    SELECT 1
      FROM accounting.journal_entries je
      LEFT JOIN accounting.journal_entries rv ON rv.id = je.reversed_by_je_id
     WHERE je.id = p_je_id
       AND je.status = 'posted'
       AND je.entry_date <= p_as_of
       AND (je.voided_at IS NULL OR (je.voided_at AT TIME ZONE 'America/Chicago')::date > p_as_of)
       AND (je.reversed_by_je_id IS NULL OR rv.entry_date > p_as_of)
  );
$function$;

COMMIT;
