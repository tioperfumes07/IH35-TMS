-- PERFUME — a company with business on file is never a lead (owner 2026-11-28 17:49 CT: "ONCE A COMPANY OR A CONTACT IS ASSIGNED IT
-- SHOULD NOT APPEAR IN THE LEADS SECTION ANYMORE, IT MUST BE MOVED. SO I NEED GUARANTEED CORRECT WIRING").
--
-- 202617320100 approved, once, every company that already had business. Business that lands LATER (a price list linked to a vendor,
-- an imported purchase history, a quote, a sales order, a customer account, a ScentsX customer link) left the company in Leads —
-- measured 2026-11-29 00:00 UTC: 2 such companies. These triggers approve the company in the same transaction the business is
-- written, as vendor (vendor side) or customer (customer side), "both" when it already had the other role, with a lead_events
-- 'approved' row naming what moved it. A company already approved, archived or merged is left as it is.
-- No new table; no money; perfume.* / scentsx.* RLS and grants unchanged.

BEGIN;

CREATE OR REPLACE FUNCTION perfume.approve_company_on_business() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_company uuid := nullif(to_jsonb(NEW) ->> TG_ARGV[0], '')::uuid;
  v_side text := TG_ARGV[1];
BEGIN
  IF v_company IS NULL OR (to_jsonb(NEW) ? 'archived_at' AND to_jsonb(NEW) ->> 'archived_at' IS NOT NULL)
     OR (to_jsonb(NEW) ? 'voided_at' AND to_jsonb(NEW) ->> 'voided_at' IS NOT NULL) THEN
    RETURN NEW;
  END IF;
  WITH u AS (
    UPDATE perfume.contact_companies co
       SET approved_at = now(),
           role = CASE WHEN co.role IS NULL OR co.role = v_side OR co.role = 'both' THEN coalesce(co.role, v_side) ELSE 'both' END,
           updated_at = now()
     WHERE co.id = v_company AND co.approved_at IS NULL AND co.archived_at IS NULL AND co.merged_into_id IS NULL
     RETURNING co.id, co.role
  )
  INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail)
  SELECT 'company', u.id, u.id, 'approved', jsonb_build_object('role', u.role, 'how', 'business on file: ' || TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME) FROM u;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_approve_on_business ON perfume.vendors;
CREATE TRIGGER trg_approve_on_business AFTER INSERT OR UPDATE OF company_id ON perfume.vendors
  FOR EACH ROW EXECUTE FUNCTION perfume.approve_company_on_business('company_id', 'vendor');
DROP TRIGGER IF EXISTS trg_approve_on_business ON perfume.customer_purchase_history;
CREATE TRIGGER trg_approve_on_business AFTER INSERT OR UPDATE OF company_id ON perfume.customer_purchase_history
  FOR EACH ROW EXECUTE FUNCTION perfume.approve_company_on_business('company_id', 'customer');
DROP TRIGGER IF EXISTS trg_approve_on_business ON perfume.quotes;
CREATE TRIGGER trg_approve_on_business AFTER INSERT OR UPDATE OF company_id ON perfume.quotes
  FOR EACH ROW EXECUTE FUNCTION perfume.approve_company_on_business('company_id', 'customer');
DROP TRIGGER IF EXISTS trg_approve_on_business ON perfume.sales_orders;
CREATE TRIGGER trg_approve_on_business AFTER INSERT OR UPDATE OF company_id ON perfume.sales_orders
  FOR EACH ROW EXECUTE FUNCTION perfume.approve_company_on_business('company_id', 'customer');
DROP TRIGGER IF EXISTS trg_approve_on_business ON perfume.customer_accounts;
CREATE TRIGGER trg_approve_on_business AFTER INSERT OR UPDATE OF company_id ON perfume.customer_accounts
  FOR EACH ROW EXECUTE FUNCTION perfume.approve_company_on_business('company_id', 'customer');
DROP TRIGGER IF EXISTS trg_approve_on_business ON scentsx.customer_links;
CREATE TRIGGER trg_approve_on_business AFTER INSERT OR UPDATE OF contact_company_id ON scentsx.customer_links
  FOR EACH ROW EXECUTE FUNCTION perfume.approve_company_on_business('contact_company_id', 'customer');

-- Backfill the companies business already reached since 202617320100.
WITH b AS (
  SELECT DISTINCT co.id, x.side FROM perfume.contact_companies co
    JOIN (SELECT company_id AS id, 'vendor' AS side FROM perfume.vendors WHERE archived_at IS NULL AND company_id IS NOT NULL
          UNION SELECT company_id, 'customer' FROM perfume.customer_purchase_history WHERE company_id IS NOT NULL
          UNION SELECT company_id, 'customer' FROM perfume.quotes WHERE company_id IS NOT NULL
          UNION SELECT company_id, 'customer' FROM perfume.sales_orders WHERE company_id IS NOT NULL
          UNION SELECT company_id, 'customer' FROM perfume.customer_accounts WHERE company_id IS NOT NULL
          UNION SELECT contact_company_id, 'customer' FROM scentsx.customer_links WHERE contact_company_id IS NOT NULL AND voided_at IS NULL) x ON x.id = co.id
   WHERE co.approved_at IS NULL AND co.archived_at IS NULL AND co.merged_into_id IS NULL
), one AS (SELECT id, CASE WHEN count(DISTINCT side) > 1 THEN 'both' ELSE min(side) END AS side FROM b GROUP BY id),
u AS (
  UPDATE perfume.contact_companies co SET approved_at = now(),
         role = CASE WHEN co.role IS NULL OR co.role = one.side OR co.role = 'both' THEN coalesce(co.role, one.side) ELSE 'both' END, updated_at = now()
    FROM one WHERE co.id = one.id RETURNING co.id, co.role
)
INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail)
SELECT 'company', u.id, u.id, 'approved', jsonb_build_object('role', u.role, 'how', 'business on file (migration 202617370100)') FROM u;

COMMIT;
