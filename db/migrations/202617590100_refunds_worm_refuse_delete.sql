-- 202617590100 — WORM: a customer refund (accounting.customer_refunds, #30052 / 202617280100) and a vendor refund
-- (accounting.vendor_refunds, 202617290100) carry a server-generated display id (MAX+1). A hard DELETE would free that number for
-- reuse and erase the refund's audit trail; a refund is undone by VOID (voided_at + void_reason + reversing JE), never deleted.
-- Same trigger every other document-number table carries (GO-18 Gap 5, verify-worm-delete-trigger-coverage).
BEGIN;

DROP TRIGGER IF EXISTS trg_worm_refuse_delete ON accounting.customer_refunds;
CREATE TRIGGER trg_worm_refuse_delete BEFORE DELETE ON accounting.customer_refunds
  FOR EACH ROW EXECUTE FUNCTION accounting.refuse_financial_row_delete();

DROP TRIGGER IF EXISTS trg_worm_refuse_delete ON accounting.vendor_refunds;
CREATE TRIGGER trg_worm_refuse_delete BEFORE DELETE ON accounting.vendor_refunds
  FOR EACH ROW EXECUTE FUNCTION accounting.refuse_financial_row_delete();

COMMIT;
