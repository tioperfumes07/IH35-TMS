/**
 * PERFUME customer ranking + sales history reports — L.43.1.
 *
 * Import: the old systems' purchase history into perfume.customer_purchase_history (migration 202617160100) — what each customer
 * BOUGHT per month (USA store) / per year (Mexico, MXN). Never a balance (owner law 14:12 CT). Each row is matched to its contact company
 * by the shared match key (perfume.name_key); unmatched rows keep the source name and are listed as "not linked".
 *
 * Rank: ABC (Pareto) per currency on lifetime purchases — A = the customers that together make the first 80 % of the purchases,
 * B = the next 15 %, C = the rest — with 12-month purchases, invoices, months bought and the last month beside it. ScentsX's own
 * issued invoices (when there are any) count in USD for the same customer.
 *
 * Sales by month / by year: USD and MXN always kept in separate rows; never summed.
 */
import type pg from "pg";
import { z } from "zod";

type Q = Pick<pg.PoolClient, "query">;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const historyImportSchema = z.object({
  rows: z.array(z.object({
    source: z.enum(["usa_store", "mexico_file"]),
    customer_no: z.string().trim().min(1).max(60),
    customer_name: z.string().trim().min(1).max(300),
    period_kind: z.enum(["month", "year"]),
    period_start: isoDate,
    invoices: z.number().int().min(0).max(100000).nullable().optional(),
    amount_cents: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000),
    currency: z.enum(["USD", "MXN"]),
  })).min(1).max(5000),
});

/** Upserts the rows (same source + customer no. + period replaces) and links each to its contact company by name. */
export async function importPurchaseHistory(c: Q, uid: string, rows: z.infer<typeof historyImportSchema>["rows"]) {
  const r = await c.query<{ inserted: boolean }>(
    `INSERT INTO perfume.customer_purchase_history (source, customer_no, customer_name, company_id, period_kind, period_start, invoices, amount_cents, currency, imported_by)
     SELECT x.source, x.customer_no, x.customer_name,
            (SELECT cc.id FROM perfume.contact_companies cc WHERE cc.archived_at IS NULL AND cc.name_key = perfume.name_key(x.customer_name)
              ORDER BY cc.role = 'customer' DESC, cc.role = 'both' DESC, cc.created_at LIMIT 1),
            x.period_kind, x.period_start, x.invoices, x.amount_cents, x.currency, $2::uuid
       FROM jsonb_to_recordset($1::jsonb) AS x(source text, customer_no text, customer_name text, period_kind text, period_start date, invoices int, amount_cents bigint, currency text)
     ON CONFLICT (source, customer_no, period_start) DO UPDATE SET customer_name = EXCLUDED.customer_name, company_id = EXCLUDED.company_id,
       invoices = EXCLUDED.invoices, amount_cents = EXCLUDED.amount_cents, currency = EXCLUDED.currency, imported_by = EXCLUDED.imported_by, imported_at = now()
     RETURNING (xmax = 0) AS inserted`,
    [JSON.stringify(rows.map((x) => ({ ...x, invoices: x.invoices ?? null }))), uid]);
  // A company that bought from TIO is a customer, not a lead (owner 2026-11-28 14:30 CT, migration 202617320100): approve the companies
  // this history links to that are still leads, with one 'approved' history row each.
  const ap = await c.query<{ id: string }>(
    `UPDATE perfume.contact_companies co SET approved_at = now(), approved_by = $2::uuid, role = coalesce(co.role, 'customer'), updated_at = now()
      WHERE co.approved_at IS NULL AND co.archived_at IS NULL
        AND co.id IN (SELECT h.company_id FROM perfume.customer_purchase_history h WHERE h.company_id IS NOT NULL
                        AND (h.source, h.customer_no) IN (SELECT x.source, x.customer_no FROM jsonb_to_recordset($1::jsonb) AS x(source text, customer_no text)))
      RETURNING co.id::text`, [JSON.stringify(rows.map((x) => ({ source: x.source, customer_no: x.customer_no }))), uid]);
  if (ap.rows.length) {
    await c.query(`INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by)
                   SELECT 'company', x, x, 'approved', '{"how":"bought from TIO (purchase history import)"}'::jsonb, $2::uuid FROM unnest($1::uuid[]) AS x`,
      [ap.rows.map((x) => x.id), uid]);
  }
  return { rows: r.rowCount ?? 0, inserted: r.rows.filter((x) => x.inserted).length, updated: r.rows.filter((x) => !x.inserted).length, approved: ap.rows.length };
}

export type Tier = "A" | "B" | "C";
/** ABC on a list already sorted by amount (desc): A while the running share before the row is < 80 %, B < 95 %, else C. */
export function abcTiers(amounts: number[]): Tier[] {
  const total = amounts.reduce((s, a) => s + Math.max(0, a), 0);
  let run = 0;
  return amounts.map((a) => {
    const before = total > 0 ? run / total : 1;
    run += Math.max(0, a);
    return before < 0.8 ? "A" : before < 0.95 ? "B" : "C";
  });
}

export const rankingQuery = z.object({ currency: z.enum(["USD", "MXN"]).default("USD") });

export type RankRow = { key: string; company_id: string | null; customer: string; role: string | null; linked: boolean; sources: string[];
  lifetime_cents: number; last12_cents: number; invoices: number; months: number; first_period: string | null; last_period: string | null; units: number; tier: Tier; rank: number; share: number };

/** Every customer with purchases in the currency, ranked, with its ABC tier. */
export async function customerRanking(c: Q, f: z.infer<typeof rankingQuery>) {
  const rows = (await c.query<{ key: string; company_id: string | null; customer: string; role: string | null; sources: string[]; lifetime: string; last12: string;
    invoices: number; months: number; first_period: string | null; last_period: string | null; units: number }>(
    `WITH hist AS (
       SELECT coalesce(h.company_id::text, h.source || ':' || h.customer_no) AS key, h.company_id, h.customer_name, h.source, h.period_start, h.period_kind,
              h.invoices, h.amount_cents
         FROM perfume.customer_purchase_history h WHERE h.currency = $1
       UNION ALL
       -- ScentsX's own issued invoices, by the contact company linked to the ScentsX customer (USD).
       SELECT l.contact_company_id::text, l.contact_company_id, cu.customer_name, 'scentsx', date_trunc('month', i.issue_date)::date, 'month', 1, i.total_cents
         FROM accounting.invoices i JOIN mdata.customers cu ON cu.id = i.customer_id
         JOIN scentsx.customer_links l ON l.customer_id = i.customer_id AND l.voided_at IS NULL
        WHERE $1 = 'USD' AND i.operating_company_id = (SELECT id FROM org.companies WHERE code = 'SCENTSX')
          AND i.status NOT IN ('void', 'voided', 'draft', 'proforma') AND i.voided_at IS NULL AND i.is_sample_data = false),
     su AS (
       SELECT l.contact_company_id::text AS company_key, coalesce(sum(sl.qty), 0)::int AS units
         FROM scentsx.sales_order_invoice_lines sl
         JOIN accounting.invoices i ON i.id = sl.invoice_id AND i.voided_at IS NULL AND i.archived_at IS NULL
         JOIN scentsx.customer_links l ON l.customer_id = i.customer_id AND l.voided_at IS NULL
        WHERE $1 = 'USD'
          AND i.operating_company_id = (SELECT id FROM org.companies WHERE code = 'SCENTSX')
          AND i.status NOT IN ('void', 'voided', 'draft', 'proforma') AND i.is_sample_data = false
        GROUP BY l.contact_company_id::text)
     SELECT hist.key, (array_agg(hist.company_id) FILTER (WHERE hist.company_id IS NOT NULL))[1]::text AS company_id,
            coalesce(max(cc.name), (array_agg(hist.customer_name ORDER BY hist.period_start DESC))[1]) AS customer, max(cc.role) AS role,
            array_agg(DISTINCT hist.source) AS sources, sum(hist.amount_cents)::text AS lifetime,
            coalesce(sum(hist.amount_cents) FILTER (WHERE hist.period_start >= (date_trunc('month', now() AT TIME ZONE 'America/Chicago') - interval '12 months')::date), 0)::text AS last12,
            coalesce(sum(hist.invoices), 0)::int AS invoices, count(DISTINCT hist.period_start)::int AS months,
            min(hist.period_start)::text AS first_period, max(hist.period_start)::text AS last_period,
            coalesce(max(su.units), 0) AS units
       FROM hist LEFT JOIN perfume.contact_companies cc ON cc.id = hist.company_id
                 LEFT JOIN su ON su.company_key = hist.key
      GROUP BY hist.key
     HAVING sum(hist.amount_cents) > 0
      ORDER BY sum(hist.amount_cents) DESC, hist.key`, [f.currency])).rows;
  const amounts = rows.map((r) => Number(r.lifetime));
  const tiers = abcTiers(amounts);
  const total = amounts.reduce((s, a) => s + a, 0);
  const out: RankRow[] = rows.map((r, i) => ({ key: r.key, company_id: r.company_id, customer: r.customer, role: r.role, linked: r.company_id != null, sources: r.sources,
    lifetime_cents: Number(r.lifetime), last12_cents: Number(r.last12), invoices: r.invoices, months: r.months, first_period: r.first_period, last_period: r.last_period,
    units: r.units, tier: tiers[i]!, rank: i + 1, share: total > 0 ? Number(r.lifetime) / total : 0 }));
  const count = (t: Tier) => out.filter((r) => r.tier === t).length;
  return { currency: f.currency, total_cents: total, customers: out.length, tiers: { A: count("A"), B: count("B"), C: count("C") }, linked: out.filter((r) => r.linked).length, rows: out };
}

/** One contact company's tier in each currency (for its profile). */
export async function companyTier(c: Q, companyId: string) {
  const res: Record<string, { tier: Tier; rank: number; of: number; lifetime_cents: number; last12_cents: number } | null> = { USD: null, MXN: null };
  for (const cur of ["USD", "MXN"] as const) {
    const r = await customerRanking(c, { currency: cur });
    const row = r.rows.find((x) => x.company_id === companyId);
    res[cur] = row ? { tier: row.tier, rank: row.rank, of: r.customers, lifetime_cents: row.lifetime_cents, last12_cents: row.last12_cents } : null;
  }
  return res;
}

/**
 * LEAD item 23: re-link the imported purchase history to its contact companies — after customers are imported / merged, the rows that
 * had no company (measured 2026-11-27: 1,441 customer numbers) are matched again by the shared match key (perfume.name_key), and a row
 * whose company was merged into another follows it to the company that stayed. Rows already linked to a live company never change.
 */
export async function relinkPurchaseHistory(c: Q) {
  const merged = await c.query(
    `UPDATE perfume.customer_purchase_history h SET company_id = cc.merged_into_id
       FROM perfume.contact_companies cc WHERE cc.id = h.company_id AND cc.merged_into_id IS NOT NULL`);
  const linked = await c.query(
    `UPDATE perfume.customer_purchase_history h SET company_id = m.id
       FROM (SELECT DISTINCT ON (cc.name_key) cc.name_key, cc.id FROM perfume.contact_companies cc WHERE cc.archived_at IS NULL AND cc.name_key IS NOT NULL
              ORDER BY cc.name_key, cc.role = 'customer' DESC, cc.role = 'both' DESC, cc.created_at) m
      WHERE h.company_id IS NULL AND m.name_key = perfume.name_key(h.customer_name)`);
  const left = (await c.query<{ n: number }>(`SELECT count(DISTINCT (source, customer_no))::int n FROM perfume.customer_purchase_history WHERE company_id IS NULL`)).rows[0]!.n;
  return { followed_merge: merged.rowCount ?? 0, linked: linked.rowCount ?? 0, unlinked_customers: left };
}

/* ── Sales by month / by year (L.43.1) ─────────────────────────────────────── */

export const byMonthQuery = z.object({
  year: z.coerce.number().int().min(2000).max(2099).default(() => new Date().getFullYear()),
  currency: z.enum(["USD", "MXN"]).default("USD"),
});

export type ByMonthRow = {
  key: string; company_id: string | null; customer: string;
  amounts: Record<string, number>;
  books: Record<string, number>;
  total: number; total_books: number; last_period?: string | null;
};

/** Sales by customer by month for a year. USD and MXN are always separate queries — never mixed. */
export async function salesByCustomerByMonth(c: Q, f: z.infer<typeof byMonthQuery>) {
  const rows = (await c.query<{ key: string; company_id: string | null; customer: string; month: string; amount: string }>(
    `SELECT coalesce(h.company_id::text, h.source || ':' || h.customer_no) AS key,
            (array_agg(h.company_id::text ORDER BY h.company_id IS NOT NULL DESC))[1] AS company_id,
            (array_agg(h.customer_name ORDER BY h.period_start DESC))[1] AS customer,
            to_char(h.period_start, 'YYYY-MM') AS month,
            sum(h.amount_cents)::text AS amount
       FROM perfume.customer_purchase_history h
      WHERE h.period_kind = 'month' AND h.currency = $1 AND extract(year FROM h.period_start) = $2
      GROUP BY 1, to_char(h.period_start, 'YYYY-MM')
      ORDER BY sum(h.amount_cents) DESC, 1`, [f.currency, f.year])).rows;

  const bookRows = f.currency === "USD" ? (await c.query<{ company_id: string; month: string; amount: string }>(
    `SELECT l.contact_company_id::text AS company_id, to_char(i.issue_date, 'YYYY-MM') AS month, sum(i.total_cents)::text AS amount
       FROM accounting.invoices i JOIN scentsx.customer_links l ON l.customer_id = i.customer_id AND l.voided_at IS NULL
      WHERE i.operating_company_id = (SELECT id FROM org.companies WHERE code = 'SCENTSX')
        AND extract(year FROM i.issue_date) = $1
        AND i.status NOT IN ('void', 'voided', 'draft') AND i.voided_at IS NULL AND coalesce(i.is_sample_data, false) = false
      GROUP BY l.contact_company_id, to_char(i.issue_date, 'YYYY-MM')`, [f.year])).rows : [];

  const months = Array.from({ length: 12 }, (_, i) => `${f.year}-${String(i + 1).padStart(2, "0")}`);
  const byKey = new Map<string, ByMonthRow>();
  for (const r of rows) {
    if (!byKey.has(r.key)) byKey.set(r.key, { key: r.key, company_id: r.company_id, customer: r.customer, amounts: {}, books: {}, total: 0, total_books: 0 });
    const row = byKey.get(r.key)!;
    if (r.company_id && !row.company_id) row.company_id = r.company_id;
    const amt = Number(r.amount);
    row.amounts[r.month] = (row.amounts[r.month] ?? 0) + amt; row.total += amt;
  }
  const byCompany = new Map([...byKey.values()].filter((r) => r.company_id).map((r) => [r.company_id!, r]));
  for (const b of bookRows) {
    const row = byCompany.get(b.company_id);
    if (!row) continue;
    const amt = Number(b.amount);
    row.books[b.month] = (row.books[b.month] ?? 0) + amt; row.total_books += amt;
  }
  const sorted = [...byKey.values()].sort((a, b) => b.total - a.total);
  for (const r of sorted) r.last_period = Object.keys(r.amounts).filter((m) => r.amounts[m]).sort().pop() ?? null;
  const grand: ByMonthRow = { key: "TOTAL", company_id: null, customer: "TOTAL", amounts: {}, books: {}, total: 0, total_books: 0 };
  for (const r of sorted) {
    grand.total += r.total; grand.total_books += r.total_books;
    for (const m of months) { grand.amounts[m] = (grand.amounts[m] ?? 0) + (r.amounts[m] ?? 0); grand.books[m] = (grand.books[m] ?? 0) + (r.books[m] ?? 0); }
  }
  return { year: f.year, currency: f.currency, months, rows: sorted, grand_totals: grand };
}

export const byYearQuery = z.object({ currency: z.enum(["USD", "MXN"]).default("USD") });

export type ByYearRow = {
  key: string; company_id: string | null; customer: string;
  years: Record<string, number>;
  total: number; growth_pct: number | null; last_period?: string | null;
};

/** Sales by customer by year — last 5 calendar years side by side + growth %. USD and MXN never mixed. */
export async function salesByCustomerByYear(c: Q, f: z.infer<typeof byYearQuery>) {
  const thisYear = new Date().getFullYear();
  const startYear = thisYear - 4;
  const rows = (await c.query<{ key: string; company_id: string | null; customer: string; yr: string; amount: string }>(
    `SELECT coalesce(h.company_id::text, h.source || ':' || h.customer_no) AS key,
            (array_agg(h.company_id::text ORDER BY h.company_id IS NOT NULL DESC))[1] AS company_id,
            (array_agg(h.customer_name ORDER BY h.period_start DESC))[1] AS customer,
            extract(year FROM h.period_start)::int::text AS yr,
            sum(h.amount_cents)::text AS amount
       FROM perfume.customer_purchase_history h
      WHERE h.currency = $1 AND extract(year FROM h.period_start) >= $2
      GROUP BY 1, extract(year FROM h.period_start)
      ORDER BY sum(h.amount_cents) DESC, 1`, [f.currency, startYear])).rows;

  const years = Array.from({ length: 5 }, (_, i) => String(startYear + i));
  const byKey = new Map<string, ByYearRow>();
  for (const r of rows) {
    if (!byKey.has(r.key)) byKey.set(r.key, { key: r.key, company_id: r.company_id, customer: r.customer, years: {}, total: 0, growth_pct: null });
    const row = byKey.get(r.key)!;
    if (r.company_id && !row.company_id) row.company_id = r.company_id;
    const amt = Number(r.amount);
    row.years[r.yr] = (row.years[r.yr] ?? 0) + amt; row.total += amt;
  }
  const prevYear = String(thisYear - 1), curYear = String(thisYear);
  const sorted = [...byKey.values()].sort((a, b) => b.total - a.total);
  for (const r of sorted) {
    r.last_period = Object.keys(r.years).filter((y) => r.years[y]).sort().pop() ?? null;
    const prev = r.years[prevYear] ?? 0, cur = r.years[curYear] ?? 0;
    r.growth_pct = prev > 0 ? Math.round(((cur - prev) / prev) * 1000) / 10 : null;
  }
  const grand: ByYearRow = { key: "TOTAL", company_id: null, customer: "TOTAL", years: {}, total: 0, growth_pct: null };
  for (const r of sorted) {
    grand.total += r.total;
    for (const y of years) grand.years[y] = (grand.years[y] ?? 0) + (r.years[y] ?? 0);
  }
  const pt = grand.years[prevYear] ?? 0, ct = grand.years[curYear] ?? 0;
  grand.growth_pct = pt > 0 ? Math.round(((ct - pt) / pt) * 1000) / 10 : null;
  return { currency: f.currency, years, rows: sorted, grand_totals: grand };
}

/** Per-company purchase history rows for the customer profile Transactions tab. */
export async function companyPurchaseHistory(c: Q, companyId: string) {
  return (await c.query<{ period_start: string; period_kind: string; invoices: number | null; amount_cents: string; currency: string; source: string }>(
    `SELECT period_start::text, period_kind, invoices, amount_cents::text, currency, source
       FROM perfume.customer_purchase_history
      WHERE company_id = $1::uuid
      ORDER BY period_start DESC, currency`, [companyId])).rows.map((r) => ({
    period_start: r.period_start, period_kind: r.period_kind,
    invoices: r.invoices, amount_cents: Number(r.amount_cents), currency: r.currency, source: r.source,
  }));
}
