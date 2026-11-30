/**
 * ScentsX journal entry page (owner 2026-11-29 22:52 CT: "… the linkage"). The perfume workspace had no page for a journal entry, so every
 * "JE" link (Books register, stock moves, bills) left the TIO app for /accounting/journal-entries/:id. This reads ONE ScentsX entry with
 * every line (account → its register), its void / reversal state, and every source document that created it, each resolved to the page
 * that shows it INSIDE the perfume workspace. Read only — entries are posted / voided / reversed by the posting engine.
 */
import type pg from "pg";
import { scopeToScentsx, ScentsxLinkNotFound } from "./links.service.js";

type Q = Pick<pg.PoolClient, "query">;

export type JeSource = { type: string; id: string; label: string; path: string | null };

/** The perfume page for a posting's source document (null = no perfume page yet; the entry itself is still shown). */
async function sourcePath(c: Q, co: string, type: string, id: string): Promise<{ label: string; path: string | null }> {
  const enc = encodeURIComponent;
  switch (type) {
    case "bill": {
      const b = (await c.query<{ d: string | null }>(`SELECT display_id AS d FROM accounting.bills WHERE id::text = $1 AND operating_company_id = $2::uuid`, [id, co])).rows[0];
      return { label: `Bill ${b?.d ?? ""}`.trim(), path: `/perfume?tab=bills&open=${enc(id)}` };
    }
    case "bill_payment": {
      const p = (await c.query<{ bill_id: string | null; d: string | null }>(
        `SELECT bp.bill_id::text, b.display_id AS d FROM accounting.bill_payments bp LEFT JOIN accounting.bills b ON b.id = bp.bill_id
          WHERE bp.id::text = $1 AND bp.operating_company_id = $2::uuid`, [id, co])).rows[0];
      return { label: `Payment of bill ${p?.d ?? ""}`.trim(), path: p?.bill_id ? `/perfume?tab=bills&open=${enc(p.bill_id)}` : null };
    }
    case "perfume_stock_move":
      return { label: "Stock move", path: `/perfume?tab=moves` };
    case "invoice": {
      const i = (await c.query<{ d: string | null }>(`SELECT display_id AS d FROM accounting.invoices WHERE id::text = $1 AND operating_company_id = $2::uuid`, [id, co])).rows[0];
      return { label: `Invoice ${i?.d ?? ""}`.trim(), path: `/perfume?tab=receivables` };
    }
    case "customer_payment":
      return { label: "Payment received", path: `/perfume?tab=receivables` };
    case "credit_memo":
      return { label: "Credit memo", path: `/perfume?tab=receivables` };
    case "vendor_credit":
      return { label: "Vendor credit", path: `/perfume?tab=payables` };
    case "expense":
      return { label: "Expense / check", path: `/perfume?tab=expenses` };
    case "manual_je":
      return { label: "Manual journal entry", path: null };
    case "loan_payment":
      return { label: "Loan payment", path: `/perfume?tab=loans` };
    case "fixed_asset_depreciation":
      return { label: "Depreciation", path: `/perfume?tab=assets` };
    default:
      return { label: type.replace(/_/g, " "), path: null };
  }
}

export async function getScentsxJournalEntry(c: Q, id: string) {
  const co = await scopeToScentsx(c);
  const h = (await c.query<{ id: string; entry_date: string; memo: string | null; status: string; source: string | null; created_at: string;
    created_by: string | null; voided: boolean; void_reason: string | null; reversed_by_je_id: string | null; reverses_je_id: string | null }>(
    `SELECT j.id::text, j.entry_date::text, j.memo, j.status, j.source, (j.created_at AT TIME ZONE 'America/Chicago')::text AS created_at,
            coalesce(nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''), u.email) AS created_by, (j.voided_at IS NOT NULL) AS voided, j.void_reason, j.reversed_by_je_id::text, j.reverses_je_id::text
       FROM accounting.journal_entries j LEFT JOIN identity.users u ON u.id = j.created_by_user_id
      WHERE j.id::text = $1 AND j.operating_company_id = $2::uuid`, [id, co])).rows[0];
  if (!h) throw new ScentsxLinkNotFound();
  const lines = (await c.query<{ line_sequence: number; account_id: string | null; account_number: string | null; account_name: string | null;
    debit_cents: string; credit_cents: string; description: string | null; source_transaction_type: string | null; source_transaction_id: string | null }>(
    `SELECT p.line_sequence, p.account_id::text, a.account_number, a.account_name,
            CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE 0 END::text AS debit_cents,
            CASE WHEN p.debit_or_credit = 'credit' THEN p.amount_cents ELSE 0 END::text AS credit_cents,
            p.description, p.source_transaction_type, p.source_transaction_id::text
       FROM accounting.journal_entry_postings p LEFT JOIN catalogs.accounts a ON a.id = p.account_id
      WHERE p.journal_entry_uuid = $1::uuid ORDER BY p.line_sequence`, [id])).rows
    .map((l) => ({ ...l, debit_cents: Number(l.debit_cents), credit_cents: Number(l.credit_cents) }));
  const seen = new Map<string, { type: string; id: string }>();
  for (const l of lines) if (l.source_transaction_type && l.source_transaction_id) seen.set(`${l.source_transaction_type}:${l.source_transaction_id}`, { type: l.source_transaction_type, id: l.source_transaction_id });
  const sources: JeSource[] = [];
  for (const s of seen.values()) sources.push({ ...s, ...(await sourcePath(c, co, s.type, s.id)) });
  const debit = lines.reduce((t, l) => t + l.debit_cents, 0), credit = lines.reduce((t, l) => t + l.credit_cents, 0);
  return { entry: { ...h, debit_cents: debit, credit_cents: credit, balanced: debit === credit }, lines, sources };
}
