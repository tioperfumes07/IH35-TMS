/**
 * SCENTSX L.57.1 — Compliance module home aggregation.
 * SQL verified on Neon prod br-fancy-credit-akjnd07a 2026-11-29.
 * Tables: scentsx.form_8300_cases (NOT cash_8300_cases), cmir_declarations,
 * cash_payers, sanctions_screenings, customer_links, vendor_links.
 */
import type pg from "pg";
import { scopeToScentsx } from "./links.service.js";
import { kycDesk } from "./kyc.service.js";

type Q = Pick<pg.PoolClient, "query">;

export type ComplianceHomeRow = {
  party_id: string;
  name: string;
  kind: "customer" | "vendor";
  kyc_status: "none" | "incomplete" | "complete";
  missing: string[];
  warnings: string[];
};

export type ComplianceHome = {
  kpis: {
    customers_linked: number;
    vendors_linked: number;
    kyc_complete: number;
    kyc_incomplete: number;
    kyc_none: number;
    missing_aml: number;
    docs_expiring: number;
    open_8300_cases: number;
    days_to_closest_8300_due: number | null;
    fincen105_pending: number;
    sanctions_possible_matches: number;
  };
  missing_by_doc_type: Array<{ doc_type: string; count: number }>;
  parties_with_missing: ComplianceHomeRow[];
};

export async function complianceHome(c: Q): Promise<ComplianceHome> {
  await scopeToScentsx(c);

  // Form 8300 open cases + closest due date
  // Verified: SELECT count(*)::int AS n, min(due_on)::text AS closest_due FROM scentsx.form_8300_cases WHERE status = 'open' → 1 row
  const cases8300 = await c.query<{ n: number; closest_due: string | null }>(
    `SELECT count(*)::int AS n, min(due_on)::text AS closest_due FROM scentsx.form_8300_cases WHERE status = 'open'`
  );
  const { n: open8300, closest_due } = cases8300.rows[0]!;
  let days8300: number | null = null;
  if (closest_due) {
    const ms = new Date(closest_due).getTime() - Date.now();
    days8300 = Math.ceil(ms / 86_400_000);
  }

  // FinCEN 105 pending: open Form 8300 case with Mexico payer that has no CMIR on file
  // Verified: → 1 row (0 pending)
  const fincen105Q = await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM scentsx.form_8300_cases c
       WHERE c.status = 'open'
         AND EXISTS (
           SELECT 1 FROM scentsx.cash_payers p WHERE p.id = c.payer_id
             AND upper(coalesce(p.country, '')) IN ('MX', 'MEX', 'MEXICO')
         )
         AND NOT EXISTS (
           SELECT 1 FROM scentsx.cmir_declarations d WHERE d.case_id = c.id AND d.voided_at IS NULL
         )`
  );
  const fincen105Pending = fincen105Q.rows[0]!.n;

  // Sanctions possible matches not yet cleared or confirmed
  // Verified: → 1 row (n >= 0)
  const sanctionsQ = await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM scentsx.sanctions_screenings
       WHERE result = 'possible_match' AND cleared_at IS NULL AND confirmed_match_at IS NULL`
  );
  const sanctionsMatches = sanctionsQ.rows[0]!.n;

  // Party KYC desk (customers + vendors, full detail via kycDesk — calls scopeToScentsx again, harmless)
  const desk = await kycDesk(c);
  type DeskRow = { kind: "customer" | "vendor"; party_id: string; name: string; status: "none" | "incomplete" | "complete"; missing: string[]; warnings: string[] };
  const rows = desk.parties as DeskRow[];

  const customersLinked = rows.filter((r) => r.kind === "customer").length;
  const vendorsLinked = rows.filter((r) => r.kind === "vendor").length;
  const missingAml = rows.filter((r) => r.missing.some((m) => m === "aml_declaration" || m === "aml_declaration_expired")).length;
  const docsExpiring = rows.filter((r) => r.warnings.length > 0).length;

  // Flatten missing arrays → count per doc type (for bar chart)
  const docCounts = new Map<string, number>();
  for (const r of rows) {
    for (const m of r.missing) docCounts.set(m, (docCounts.get(m) ?? 0) + 1);
  }
  const missingByDocType = Array.from(docCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([doc_type, count]) => ({ doc_type, count }));

  const partiesWithMissing: ComplianceHomeRow[] = rows
    .filter((r) => r.missing.length > 0)
    .map((r) => ({ party_id: r.party_id, name: r.name, kind: r.kind, kyc_status: r.status, missing: r.missing, warnings: r.warnings }))
    .sort((a, b) => b.missing.length - a.missing.length);

  return {
    kpis: {
      customers_linked: customersLinked,
      vendors_linked: vendorsLinked,
      kyc_complete: desk.counts.complete,
      kyc_incomplete: desk.counts.incomplete,
      kyc_none: desk.counts.none,
      missing_aml: missingAml,
      docs_expiring: docsExpiring,
      open_8300_cases: open8300,
      days_to_closest_8300_due: days8300,
      fincen105_pending: fincen105Pending,
      sanctions_possible_matches: sanctionsMatches,
    },
    missing_by_doc_type: missingByDocType,
    parties_with_missing: partiesWithMissing,
  };
}
