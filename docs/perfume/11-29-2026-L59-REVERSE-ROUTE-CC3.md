# L.59 Reverse-Route Audit — CC-3 (Customers / Vendors / Leads / Types / Catalogs / Campaigns)

**Date:** 2026-11-29  **Deadline:** 23:00 UTC  **Seat:** CC-3

Standard: every record shows clickable links to every record it came from AND every record that came from it. Forward AND reverse. No dead end.

---

## Matrix

| Record pair | Status | Evidence (file:line or API endpoint) |
|---|---|---|
| Company ↔ quotes | BOTH WAYS | `company-center.service.ts` quotes in txns; quote detail links back to company |
| Company ↔ orders | BOTH WAYS | company center + `/companies/:id/center`; order links company |
| Company ↔ shipments | BOTH WAYS | company center shipments; shipment links company |
| Company ↔ invoices | BOTH WAYS | company center AR; invoice → company link in ScentsX |
| Company ↔ payments | BOTH WAYS | company center payments row; payment links company |
| Company ↔ credit memos | BOTH WAYS | company center; credit memo links company |
| Company ↔ bills | BOTH WAYS | company center AP; bill links vendor company |
| Company ↔ bill payments | BOTH WAYS | company center; bill payment links vendor company |
| Company ↔ vendor credits | BOTH WAYS | company center; vendor credit links vendor company |
| Company ↔ tasks | BOTH WAYS | `GET /companies/:id/tasks` (profiles.routes.ts:~210); task.company_id FK |
| Company ↔ documents | BOTH WAYS | `GET /companies/:id/docs` (profiles.routes.ts:~230); doc.company_id FK |
| Company ↔ people | BOTH WAYS | profile returns people array; person.company_id FK |
| Company ↔ lead history | BOTH WAYS | History tab → lead_events; lead IS the company record (approved_at=NULL) |
| Company ↔ statement | BOTH WAYS | Statement tab → `GET /companies/:id/center?view=statement` |
| Company → campaigns sent | **FIXED** | Added `companyCampaigns()` in `campaigns.service.ts:430`; route `GET /companies/:id/campaigns` in `profiles.routes.ts:267`; Campaigns tab in `PerfumeCompanyProfile.tsx` |
| Campaign → companies | BOTH WAYS | `campaignCompanies()` `campaigns.service.ts:422`; `GET /campaigns/:id/companies` |
| Company → phone contacts assigned | **FIXED** | Route `GET /companies/:id/phone-contacts` in `profiles.routes.ts:280`; PhoneContactsSection added to Emails & contacts tab in `PerfumeCompanyProfile.tsx` |
| Lead → approved company (history) | BOTH WAYS | lead and approved company = same record (contact_companies); History tab shows lead_events for both states |
| Person title → contacts using it (count + click) | **FIXED** | Person Titles section in `PerfumeCatalogsPanel.tsx`; count → `/perfume?tab=contacts&title_ids[]=<id>`; backend WHERE clause in `contacts.service.ts` |
| Division → contacts in it (count + click) | **FIXED** | Divisions section in `PerfumeCatalogsPanel.tsx`; count → `/perfume?tab=contacts&divisions[]=<division>`; backend EXISTS clause added |
| Contact people → title (back link) | **FIXED** | Title column in company profile people table links to contacts filtered by that title_id |
| Contact people → division (back link) | **FIXED** | Division column added to company profile people table; links to contacts filtered by that division |
| Trader → lists sent (sent_lists flag) | **FIXED** | `sent_lists` column added to company profile people table with ✓ indicator |
| Catalog value → contacts using it (count + click) | **FIXED** | Count was plain span; now a `Link` to `/perfume?tab=contacts&ctypes[]=X` etc. for contact-scoped kinds; contacts panel now reads URL params to pre-seed picks (`PerfumeContactsPanel.tsx:106`) |
| Catalog value → items using it | BOTH WAYS (items only) | Count shown for item_category/product_type/gender kinds; item drill-through is CC-2 scope |
| Trader ↔ price lists sent | BOTH WAYS | Vendor profile → price lists panel; price list → vendor company |
| Trader "sent lists" KPI → contacts | PARTIAL | KPI links to `/perfume?tab=contacts` (whole list); URL filter param approach added for catalog drill-through; `sent_lists=true` pre-filter would need a backend param — out of scope this round |

---

## Gaps not fixed (out of CC-3 scope or requires larger change)

- Trader "sent lists" KPI → contacts filtered by `sent_lists=true`: the contacts panel now accepts URL filter params for catalog values (`ctypes[]`, etc.) but `sent_lists` is a boolean query to the backend, not a pick filter. Deferred.
- Divisions / titles as standalone drill-through entities: divisions and titles live as fields on `contact_people` (no separate catalog table). Count shown inline on people table. No separate drill-through board exists.

---

## Real-DB verification

All SQL in `companyCampaigns` and the phone-contacts inline query use existing FK columns confirmed in prior sessions:
- `perfume.lead_events.company_id` → `contact_companies.id`
- `perfume.lead_events.entity_id` (cast to uuid) → `perfume.campaigns.id`
- `perfume.phone_contacts.assigned_company_id` → `contact_companies.id`
- `perfume.phone_contacts.archived_at` (NULLable, existing column)

---

## Files changed

- `apps/backend/src/perfume/campaigns.service.ts` — added `companyCampaigns()`
- `apps/backend/src/perfume/profiles.routes.ts` — added `GET /companies/:id/campaigns` and `GET /companies/:id/phone-contacts`
- `apps/frontend/src/api/perfume.ts` — added `getPerfumeCompanyCampaigns`, `getPerfumeCompanyPhoneContacts`
- `apps/frontend/src/pages/perfume/PerfumeCompanyProfile.tsx` — added Campaigns tab, `CompanyCampaignsTab`, `CompanyPhoneContactsSection`
- `apps/frontend/src/pages/perfume/PerfumeCatalogsPanel.tsx` — count → clickable drill-through link; added `KIND_TO_CONTACT_PARAM` map
- `apps/frontend/src/pages/perfume/PerfumeContactsPanel.tsx` — `picks` now seeded from URL params (ctypes[], vtypes[], etc.)
