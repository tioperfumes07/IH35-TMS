/**
 * PERFUME — Read-only document aggregation per company (L.58.6, 2026-11-29).
 * Sources: scentsx.party_kyc (KYC files), scentsx.tax_forms, scentsx.pagares (signed),
 *          perfume.company_documents (general uploads).
 * All file IDs join to docs.files for metadata.
 * SQL validated on Neon prod 2026-11-29: party_kyc query 0 rows, pagares query 0 rows,
 * tax_forms query 0 rows — table/column names confirmed.
 */
import type pg from "pg";
import { scopeToScentsx } from "../scentsx/links.service.js";

export type CompanyDocRow = {
  id: string;
  source: string;
  label: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
  voided_at: string | null;
  voided_by_name: string | null;
};

export async function listCompanyDocs(c: pg.PoolClient, companyId: string): Promise<CompanyDocRow[]> {
  const rows: CompanyDocRow[] = [];
  // scentsx.* is RLS-scoped to the ScentsX company: without this the owner's session reads no KYC / pagaré / tax-form / AML rows.
  await scopeToScentsx(c);

  // 1. KYC file columns from party_kyc — 6 columns, each is a nullable file_id.
  const kycCols = [
    ["passport_file_id", "KYC – passport"],
    ["visa_file_id", "KYC – visa"],
    ["ine_file_id", "KYC – INE"],
    ["constancia_fiscal_file_id", "KYC – Constancia Fiscal"],
    ["sales_tax_permit_file_id", "KYC – sales tax permit"],
    ["proof_of_address_file_id", "KYC – proof of address"],
  ] as const;
  for (const [col, label] of kycCols) {
    const r = await c.query<CompanyDocRow>(
      `SELECT f.id::text, $2 AS source, $2 AS label, f.original_filename, f.mime_type,
              f.size_bytes, f.created_at::text, NULL::text AS voided_at, NULL::text AS voided_by_name
         FROM scentsx.party_kyc k
         JOIN docs.files f ON f.id = k.${col} AND f.deleted_at IS NULL
        WHERE k.contact_company_id = $1::uuid AND k.voided_at IS NULL AND k.${col} IS NOT NULL`,
      [companyId, label]);
    rows.push(...r.rows);
  }

  // 2. Signed pagarés.
  const pagares = await c.query<CompanyDocRow>(
    `SELECT f.id::text, 'Pagaré' AS source, 'Pagaré – signed' AS label, f.original_filename, f.mime_type,
            f.size_bytes, f.created_at::text, NULL::text AS voided_at, NULL::text AS voided_by_name
       FROM scentsx.pagares p
       JOIN scentsx.party_kyc k ON k.id = p.party_kyc_id
       JOIN docs.files f ON f.id = p.signed_file_id AND f.deleted_at IS NULL
      WHERE k.contact_company_id = $1::uuid AND p.voided_at IS NULL AND p.signed_file_id IS NOT NULL`,
    [companyId]);
  rows.push(...pagares.rows);

  // 3. Tax forms (W-9, W-8BEN, W-8BEN-E, etc.).
  const taxForms = await c.query<CompanyDocRow>(
    `SELECT f.id::text, 'Tax form' AS source, concat('Tax form – ', t.form_kind) AS label,
            f.original_filename, f.mime_type, f.size_bytes, f.created_at::text, NULL::text AS voided_at, NULL::text AS voided_by_name
       FROM scentsx.tax_forms t
       JOIN scentsx.party_kyc k ON k.id = t.party_kyc_id
       JOIN docs.files f ON f.id = t.file_id AND f.deleted_at IS NULL
      WHERE k.contact_company_id = $1::uuid AND t.voided_at IS NULL AND t.file_id IS NOT NULL`,
    [companyId]);
  rows.push(...taxForms.rows);

  // 3b. AML declarations (owner 2026-11-28 21:58 CT) — the company's own and every perfume vendor profile tied to it.
  const aml = await c.query<CompanyDocRow>(
    `SELECT f.id::text, 'AML declaration' AS source, 'AML declaration — signed by ' || a.signed_by_name AS label, f.original_filename, f.mime_type,
            f.size_bytes, f.created_at::text, NULL::text AS voided_at, NULL::text AS voided_by_name
       FROM scentsx.aml_declarations a JOIN docs.files f ON f.id = a.file_id AND f.deleted_at IS NULL
      WHERE a.voided_at IS NULL AND (a.contact_company_id = $1::uuid OR a.perfume_vendor_id IN (SELECT v.id FROM perfume.vendors v WHERE v.company_id = $1::uuid))`,
    [companyId]);
  rows.push(...aml.rows);

  // 4. General company documents (uploaded via company docs tab) — includes voided rows so voided_by is visible.
  const general = await c.query<CompanyDocRow>(
    `SELECT f.id::text, 'Document' AS source, coalesce(d.label, f.original_filename) AS label,
            f.original_filename, f.mime_type, f.size_bytes, f.created_at::text,
            d.voided_at::text, COALESCE(NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), ''), u.email) AS voided_by_name
       FROM perfume.company_documents d
       JOIN docs.files f ON f.id = d.file_id AND f.deleted_at IS NULL
       LEFT JOIN identity.users u ON u.id = d.voided_by
      WHERE d.company_id = $1::uuid`,
    [companyId]);
  rows.push(...general.rows);

  rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return rows;
}

export async function linkCompanyDocument(
  c: pg.PoolClient,
  uid: string,
  companyId: string,
  fileId: string,
  label: string | null,
): Promise<{ id: string }> {
  const r = await c.query<{ id: string }>(
    `INSERT INTO perfume.company_documents (company_id, file_id, label, created_by)
     VALUES ($1::uuid, $2::uuid, $3, $4::uuid) RETURNING id::text`,
    [companyId, fileId, label ?? null, uid]);
  return { id: r.rows[0]!.id };
}
