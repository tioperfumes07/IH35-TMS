/**
 * SCENTSX L.54 — AML "No Association with Money Laundering" declarations.
 * Every customer and vendor must have a live (not voided, not expired) signed declaration.
 * Void-only: no delete; replacements are new rows.
 */
import type pg from "pg";
import { scopeToScentsx, ScentsxLinkInvalid, ScentsxLinkNotFound } from "./links.service.js";

type Q = Pick<pg.PoolClient, "query">;

export type AmlDecl = {
  id: string;
  contact_company_id: string | null;
  perfume_vendor_id: string | null;
  signed_by_name: string;
  signed_by_title: string | null;
  signed_on: string;
  expires_on: string;
  file_id: string;
  voided_at: string | null;
  voided_reason: string | null;
  created_at: string;
};

/** "complete" = live unexpired; "expiring" = live but ≤60 days; "expired" = live but past; "none" = no live declaration. */
export type AmlStatus = "complete" | "expiring" | "expired" | "none";

export function amlDeclStatus(decls: AmlDecl[], today: string): { status: AmlStatus; expiring_on: string | null } {
  const live = decls.filter((d) => !d.voided_at);
  if (!live.length) return { status: "none", expiring_on: null };
  const newest = live.sort((a, b) => b.signed_on.localeCompare(a.signed_on))[0]!;
  if (newest.expires_on < today) return { status: "expired", expiring_on: newest.expires_on };
  const soon = new Date(Date.parse(`${today}T00:00:00Z`) + 60 * 86_400_000).toISOString().slice(0, 10);
  if (newest.expires_on <= soon) return { status: "expiring", expiring_on: newest.expires_on };
  return { status: "complete", expiring_on: null };
}

const SELECT_SQL = `SELECT id::text, contact_company_id::text, perfume_vendor_id::text,
  signed_by_name, signed_by_title, signed_on::text, expires_on::text, file_id::text,
  voided_at, voided_reason, created_at FROM scentsx.aml_declarations`;

export async function listAmlDeclarations(c: Q, party: { contact_company_id?: string | null; perfume_vendor_id?: string | null }): Promise<AmlDecl[]> {
  await scopeToScentsx(c);
  if (party.contact_company_id) {
    const r = await c.query<AmlDecl>(`${SELECT_SQL} WHERE contact_company_id = $1::uuid ORDER BY signed_on DESC, created_at DESC`, [party.contact_company_id]);
    return r.rows;
  }
  if (party.perfume_vendor_id) {
    const r = await c.query<AmlDecl>(`${SELECT_SQL} WHERE perfume_vendor_id = $1::uuid ORDER BY signed_on DESC, created_at DESC`, [party.perfume_vendor_id]);
    return r.rows;
  }
  return [];
}

export async function addAmlDeclaration(c: Q, uid: string, input: {
  contact_company_id?: string | null;
  perfume_vendor_id?: string | null;
  signed_by_name: string;
  signed_by_title?: string | null;
  signed_on: string;
  expires_on?: string | null;
  file_id: string;
}) {
  const co = await scopeToScentsx(c);
  if (!input.contact_company_id && !input.perfume_vendor_id) throw new ScentsxLinkInvalid("contact_company_id or perfume_vendor_id is required");
  if (input.contact_company_id && input.perfume_vendor_id) throw new ScentsxLinkInvalid("only one of contact_company_id or perfume_vendor_id may be set");
  if (!input.signed_by_name.trim()) throw new ScentsxLinkInvalid("signed_by_name is required");
  if (!input.signed_on?.match(/^\d{4}-\d{2}-\d{2}$/)) throw new ScentsxLinkInvalid("signed_on must be YYYY-MM-DD");
  const expiresOn = input.expires_on ?? null;
  const r = await c.query<{ id: string; expires_on: string }>(
    `INSERT INTO scentsx.aml_declarations
       (operating_company_id, contact_company_id, perfume_vendor_id, signed_by_name, signed_by_title,
        signed_on, expires_on, file_id, created_by_user_id)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5,
             $6::date, COALESCE($7::date, ($6::date + INTERVAL '1 year')::date), $8::uuid, $9::uuid)
     RETURNING id::text, expires_on::text`,
    [co, input.contact_company_id ?? null, input.perfume_vendor_id ?? null,
     input.signed_by_name.trim(), input.signed_by_title?.trim() ?? null,
     input.signed_on, expiresOn, input.file_id, uid]
  );
  return { id: r.rows[0]!.id, expires_on: r.rows[0]!.expires_on };
}

export async function voidAmlDeclaration(c: Q, uid: string, id: string, reason: string) {
  await scopeToScentsx(c);
  if (reason.trim().length < 10) throw new ScentsxLinkInvalid("A void reason of at least 10 characters is required");
  const r = await c.query(
    `UPDATE scentsx.aml_declarations SET voided_at = now(), voided_reason = $2 WHERE id = $1::uuid AND voided_at IS NULL`,
    [id, reason.trim()]
  );
  if (!r.rowCount) throw new ScentsxLinkNotFound();
  return { id, voided: true };
}

/** KYC desk summary: list all parties with their AML status. */
export async function amlDesk(c: Q) {
  await scopeToScentsx(c);
  const r = await c.query<{ id: string; contact_company_id: string | null; perfume_vendor_id: string | null; signed_by_name: string; signed_on: string; expires_on: string; voided_at: string | null; name: string; kind: string }>(
    `SELECT d.id::text, d.contact_company_id::text, d.perfume_vendor_id::text, d.signed_by_name, d.signed_on::text, d.expires_on::text, d.voided_at,
            COALESCE(cc.name, v.name) AS name,
            CASE WHEN d.contact_company_id IS NOT NULL THEN 'customer' ELSE 'vendor' END AS kind
       FROM scentsx.aml_declarations d
       LEFT JOIN perfume.contact_companies cc ON cc.id = d.contact_company_id
       LEFT JOIN perfume.vendors v ON v.id = d.perfume_vendor_id
      ORDER BY d.signed_on DESC, d.created_at DESC`
  );
  return r.rows;
}
