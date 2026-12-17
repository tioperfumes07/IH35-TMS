/** Test fakes only: the identity read (none on file) and the three reads of own-page-gate.service.ts, answered as "the page is on the company's own e-mail domain". */
export function ownPageProofAnswer(sql: string, domain: string, params: unknown[] = []): { rows: unknown[]; rowCount: number } | null {
  const s = sql.replace(/\s+/g, " ").trim();
  if (/^SELECT rules->'our_identity' AS v FROM perfume\.settings/.test(s)) return { rows: [], rowCount: 0 };   // ROUND 180.3c: no identity on file
  if (/CROSS JOIN LATERAL unnest\(ARRAY\[p\.email\] \|\| p\.other_emails\)/.test(s)) return { rows: [{ company_id: String((params[0] as string[] | undefined)?.[0] ?? "c1"), emails: [`office@${domain}`] }], rowCount: 1 };
  if (/kind = 'company_name' AND source_type IN \('own_site', 'own_social'\)/.test(s)) return { rows: [], rowCount: 0 };
  if (/^SELECT name, legal_name FROM perfume\.contact_companies WHERE id = \$1::uuid$/.test(s)) return { rows: [{ name: "Company", legal_name: null }], rowCount: 1 };
  return null;
}
