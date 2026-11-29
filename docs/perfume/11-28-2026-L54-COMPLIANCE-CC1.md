# L.54 Compliance Module Finish — CC-1 Trail
**Date:** 2026-11-28  
**Deadline:** 2026-11-29 08:00 UTC  
**Branch:** claude/perfume-l54-compliance  

## Scope (owner 2026-11-28 21:58 CT)

> "compliance module is still not built, the fincen 105, the 8300, the wben8, the no association to money launder document, the fed tax id, sales tax id, rfc, visa, passport, pagares, and link them to profiles for vendors or customers, and that should appear in profile etc. this is only half assed built, no planning,"

## Changes shipped

### DB migration: `202617430100-scentsx-aml-declarations.sql`
- New `scentsx.aml_declarations` table
- Columns: `id`, `contact_company_id` (nullable → `perfume.contact_companies`), `perfume_vendor_id` (nullable → `perfume.vendors`), `signed_by_name`, `signed_by_title`, `signed_on`, `expires_on` (default +1 year), `file_id` (→ `docs.files`), `voided_at`, `voided_reason`, `operating_company_id`, `created_at`, `created_by_user_id`
- XOR constraint: exactly one of `contact_company_id` / `perfume_vendor_id` must be non-null
- RLS: `identity.is_lucia_bypass() OR operating_company_id = GUC`
- Two partial indexes for party lookups
- GRANT SELECT, INSERT, UPDATE to `ih35_app`

### Backend: `aml.service.ts` (NEW)
- `AmlDecl` type, `AmlStatus = "complete" | "expiring" | "expired" | "none"`
- `amlDeclStatus(decls, today)`: pure function — expired < today, expiring ≤ today+60d
- `listAmlDeclarations(c, party)`: by contact_company_id or perfume_vendor_id
- `addAmlDeclaration(c, uid, input)`: inserts, auto-sets expires_on (+1yr if null)
- `voidAmlDeclaration(c, uid, id, reason)`: requires ≥10 char reason, `rowCount=0` → 404
- `amlDesk(c)`: full list joining contact_companies and vendors for the AML tab

### Backend: `kyc.service.ts` (Modified)
- `requirements()` signature extended with optional 5th param `amlDecls[]`
- AML check: live (not voided) AML required; expired → `aml_declaration_expired`; ≤60d → warning `aml_declaration_expires_<date>`
- `loadAmlDecls()` private helper, called from `partyKyc()` and `kycDesk()`
- `partyKyc()` returns `aml_declarations: AmlDecl[]`
- `kycDesk()` passes AML to requirements()

### Backend: `compliance.routes.ts` (Modified)
- `GET /api/v1/scentsx/compliance/aml` → `amlDesk(c)` — full desk list
- `POST /api/v1/scentsx/compliance/aml` → `addAmlDeclaration` — zod validates contact_company_id|perfume_vendor_id, signed_by_name, signed_on (date), expires_on (opt date), file_id (uuid)
- `POST /api/v1/scentsx/compliance/aml/:id/void` → `voidAmlDeclaration` with reason

### Frontend: `scentsx.ts` API (Modified)
- `ScentsxAmlDecl` type, `ScentsxAmlInput` type
- `getScentsxAmlDeclarations()`, `addScentsxAmlDeclaration()`, `voidScentsxAmlDeclaration()`
- `ScentsxPartyKyc` now includes `aml_declarations: ScentsxAmlDecl[]`

### Frontend: `ScentsxKycBlock.tsx` (Modified)
- Added `aml_declaration` and `aml_declaration_expired` to the LABEL map

### Frontend: `ScentsxComplianceProfileTab.tsx` (NEW)
- `AmlSection` component: shows AML status, history, void, inline add form with date + document upload
- `ComplianceTab` component: shown on company profile "Compliance" tab
  - For customer role: ScentsxKycBlock + AmlSection
  - For vendor role: ScentsxKycBlock + AmlSection (requires live vendor link)
  - For neither role: guidance message

### Frontend: `PerfumeCompanyProfile.tsx` (Modified)
- Added `"compliance"` to Tab type
- Added "Compliance" tab button in nav
- Renders `<ComplianceTab contactId={id} role={role} name={...} />`

### Frontend: `ScentsxCompliancePanel.tsx` (Modified — 8-tab structure)
- Added `ComplianceTab` state type, 8-tab nav
- **Home tab**: KPI tiles (Form 8300, overdue, alerts, unlogged) + about-compliance card
- **KYC & documents tab**: existing `KycDeskBlock` (all customers + vendors, inline expand)
- **Tax forms tab** (`TaxFormsTab`): filtered to parties missing W-9/W-8/EIN/RFC/Constancia/sales tax
- **AML declarations tab** (`AmlDeskTab`): KPI tiles + ParityTable of all declarations; uses `getScentsxAmlDeclarations`
- **Pagarés tab** (`PagaresTab`): dedicated view of `kyc-desk` pagares_held
- **Cash & Form 8300 tab**: existing full content (8300 cases, structuring alerts, unlogged, cash log, receipt form)
- **FinCEN 105 tab** (`FinCen105Tab`): filter of 8300 cases where `cmir_required=true` + explanatory card
- **Sanctions tab**: existing `SanctionsBlock`

### Frontend: `PerfumeContactsPanel.tsx` (Modified)
- Loads `getScentsxKycDesk` with `staleTime: 60s`
- Builds `kycByContactId` map for O(1) join
- Added "Compliance" column: Complete (green) / Expiring (amber) / N missing (red) / — (not linked)

## Ratchet status
- `verify-go26-consolidation-ratchet`: PASS
- `verify-ui-design-system-ratchet`: PASS
- `tsc -b apps/frontend`: 0 errors
- `tsc --noEmit apps/backend`: 0 errors

## Migration claim
- Number `202617430100` claimed in `CLAIMED-MIGRATION-NUMBERS.json` on branch `chore/claim-reserve-202617430100` (merged to main first per claim-before-write law)
