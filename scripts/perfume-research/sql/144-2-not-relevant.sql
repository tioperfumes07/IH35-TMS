-- ROUND 144.2 -- what is inside "Not relevant" on Perfume > Leads > Sort contacts. READ ONLY: every statement is a SELECT.
-- Run in an OWNER session (RLS respected: perfume.is_owner()). As ih35_app without an owner session every query returns 0 rows.
-- "Not relevant" on the screen = contactCounts().deleted (apps/backend/src/perfume/contacts.service.ts:89):
--   perfume.contact_companies WHERE archived_at IS NOT NULL AND merged_into_id IS NULL.

-- Q1. The number on the screen, and what it leaves out (archived phone contacts, removed people on live companies).
SELECT (SELECT count(*) FROM perfume.contact_companies WHERE archived_at IS NOT NULL AND merged_into_id IS NULL) AS not_relevant_companies,
       (SELECT count(*) FROM perfume.phone_contacts WHERE archived_at IS NOT NULL) AS archived_phone_contacts_not_in_the_number,
       (SELECT count(*) FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
         WHERE p.archived_at IS NOT NULL AND co.archived_at IS NULL) AS removed_people_on_live_companies_not_in_the_number;

-- Q2. By source_kind.
SELECT coalesce(co.source_kind, '(none)') AS source_kind, count(*) AS companies
  FROM perfume.contact_companies co
 WHERE co.archived_at IS NOT NULL AND co.merged_into_id IS NULL
 GROUP BY 1 ORDER BY 2 DESC;

-- Q3. By what set it and when. The last archive event of each company says the route:
--   deleted + how "owner deleted from the list ..."            -> POST /contacts/delete  OR  Sort contacts "Not relevant" (same writer, same text)
--   deleted + how "owner deleted from emails without a ..."    -> POST /contacts/no-company-name/delete
--   archived_in_excel / archived_removed_check                 -> an Excel upload applied (bulk, upload_id set)
--   (no event)                                                 -> archived by something that wrote no audit row
SELECT (co.archived_at AT TIME ZONE 'America/Chicago')::date AS day_ct,
       coalesce(ev.action, '(no audit event)') AS action, coalesce(ev.how, '') AS how,
       (ev.upload_id IS NOT NULL) AS from_an_upload, coalesce(ev.created_by::text, '(nobody)') AS set_by_user, count(*) AS companies
  FROM perfume.contact_companies co
  LEFT JOIN LATERAL (
    SELECT e.action, e.detail->>'how' AS how, e.upload_id, e.created_by
      FROM perfume.lead_events e
     WHERE e.entity = 'company' AND e.entity_id = co.id AND e.action IN ('deleted', 'archived_in_excel', 'archived_removed_check')
     ORDER BY e.created_at DESC LIMIT 1) ev ON true
 WHERE co.archived_at IS NOT NULL AND co.merged_into_id IS NULL
 GROUP BY 1, 2, 3, 4, 5 ORDER BY 1 DESC, 6 DESC;

-- Q3b. Person or bulk: how many companies were archived in the same minute. One click on "Not relevant" for a selection
-- (max 500 rows a call) or one Excel upload lands in one minute; a person going one by one does not.
SELECT date_trunc('minute', co.archived_at AT TIME ZONE 'America/Chicago') AS minute_ct, count(*) AS companies
  FROM perfume.contact_companies co
 WHERE co.archived_at IS NOT NULL AND co.merged_into_id IS NULL
 GROUP BY 1 HAVING count(*) >= 10 ORDER BY 2 DESC LIMIT 60;

-- Q4. What they carry. (There is no QuickBooks customer / vendor link in the perfume schema; ScentsX links are the nearest.)
SELECT count(*) AS companies,
       count(*) FILTER (WHERE NOT (co.phone IS NULL OR btrim(co.phone) = '' OR lower(btrim(co.phone)) = 'not verified')) AS has_phone,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.contact_people p WHERE p.company_id = co.id AND p.email IS NOT NULL)) AS has_email,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.quotes q WHERE q.company_id = co.id)) AS has_quote,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.sales_orders o WHERE o.company_id = co.id)) AS has_sales_order,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.vendors v JOIN perfume.purchase_orders po ON po.vendor_id = v.id WHERE v.company_id = co.id)) AS has_purchase_order,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.contact_people p JOIN perfume.mail_sends s ON s.to_email = lower(p.email) AND s.status = 'sent' WHERE p.company_id = co.id)) AS was_sent_a_mailing,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM scentsx.customer_links l WHERE l.contact_company_id = co.id AND l.voided_at IS NULL)) AS scentsx_customer,
       count(*) FILTER (WHERE co.approved_at IS NOT NULL) AS was_approved,
       count(*) FILTER (WHERE co.name LIKE '%@%') AS named_after_an_email
  FROM perfume.contact_companies co
 WHERE co.archived_at IS NOT NULL AND co.merged_into_id IS NULL;

-- Q5. The export the review list is built from: one row per "not relevant" company. Save the result as JSON
-- (applists/144-2-archived-companies.json) and run scripts/perfume-research/set_aside_review.py on it.
SELECT co.id::text AS company_id, co.name, co.phone, co.source_kind, co.role, co.archived_at, (co.approved_at IS NOT NULL) AS was_approved,
       coalesce((SELECT array_agg(DISTINCT lower(p.email)) FROM perfume.contact_people p WHERE p.company_id = co.id AND p.email IS NOT NULL), '{}') AS emails,
       coalesce((SELECT array_agg(DISTINCT p.name) FROM perfume.contact_people p WHERE p.company_id = co.id AND p.name IS NOT NULL AND p.name NOT LIKE '%@%'), '{}') AS people,
       EXISTS (SELECT 1 FROM perfume.quotes q WHERE q.company_id = co.id) AS has_quote,
       EXISTS (SELECT 1 FROM perfume.sales_orders o WHERE o.company_id = co.id) AS has_sales_order,
       EXISTS (SELECT 1 FROM perfume.vendors v JOIN perfume.purchase_orders po ON po.vendor_id = v.id WHERE v.company_id = co.id) AS has_purchase_order,
       EXISTS (SELECT 1 FROM perfume.contact_people p JOIN perfume.mail_sends s ON s.to_email = lower(p.email) AND s.status = 'sent' WHERE p.company_id = co.id) AS was_sent_a_mailing,
       EXISTS (SELECT 1 FROM perfume.research_candidates rc WHERE rc.company_id = co.id AND rc.decision = 'applied' AND rc.decided_at >= now() - interval '36 hours') AS research_applied_last_36h,
       EXISTS (SELECT 1 FROM perfume.contact_origins o WHERE o.company_id = co.id AND o.source_kind IN ('Leaked email', 'Shared list (Kumar)')) AS in_leaked_list,
       EXISTS (SELECT 1 FROM perfume.phone_contacts pc JOIN perfume.contact_people p ON p.id = pc.assigned_person_id WHERE p.company_id = co.id) AS from_owner_phone_contact
  FROM perfume.contact_companies co
 WHERE co.archived_at IS NOT NULL AND co.merged_into_id IS NULL
 ORDER BY co.archived_at DESC;
