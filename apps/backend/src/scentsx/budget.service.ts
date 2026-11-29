/**
 * SCENTSX Budgets — QBO Advanced parity (L.60.1).
 * One budget per fiscal year per company; rows = P&L accounts + chosen BS accounts.
 * Void-only (never deleted). Read-only: computes actuals from journal_entry_postings.
 */
import type pg from "pg";
import { scopeToScentsx } from "./links.service.js";

type Q = Pick<pg.PoolClient, "query">;

export type BudgetHeader = {
  id: string;
  fiscal_year: number;
  name: string;
  description: string | null;
  voided_at: string | null;
  created_at: string;
};

export type BudgetLine = {
  id: string;
  budget_id: string;
  account_id: string;
  account_number: string;
  account_name: string;
  account_type: string;
  month: number;
  amount_cents: number;
  note: string | null;
};

export type BudgetVsActualRow = {
  account_id: string;
  account_number: string;
  account_name: string;
  account_type: string;
  /** budget[month] in cents (1-indexed, 12 elements) */
  budget_by_month: number[];
  /** actual[month] in cents from posted JEs */
  actual_by_month: number[];
  /** variance = actual - budget (positive = over budget for revenue; negative = under budget) */
  variance_by_month: number[];
  budget_ytd: number;
  actual_ytd: number;
  variance_ytd: number;
  variance_pct: number | null; // null when budget = 0
};

export type BudgetVsActual = {
  budget_id: string;
  fiscal_year: number;
  name: string;
  as_of: string;
  rows: BudgetVsActualRow[];
};

/** List all budgets for the scentsx company (non-voided first, then voided). */
export async function listBudgets(c: Q): Promise<BudgetHeader[]> {
  const co = await scopeToScentsx(c);
  const r = await c.query<BudgetHeader>(
    `SELECT id::text, fiscal_year, name, description,
            voided_at::text, created_at::text
       FROM scentsx.budgets
      WHERE operating_company_id = $1::uuid
      ORDER BY voided_at IS NOT NULL, fiscal_year DESC`,
    [co]
  );
  return r.rows;
}

/** Get budget header + all lines (with account metadata). */
export async function getBudget(c: Q, id: string): Promise<{ header: BudgetHeader; lines: BudgetLine[] } | null> {
  const co = await scopeToScentsx(c);
  const hdr = await c.query<BudgetHeader>(
    `SELECT id::text, fiscal_year, name, description, voided_at::text, created_at::text
       FROM scentsx.budgets WHERE id = $1::uuid AND operating_company_id = $2::uuid`,
    [id, co]
  );
  if (!hdr.rows[0]) return null;
  const lines = await c.query<BudgetLine>(
    `SELECT l.id::text, l.budget_id::text, l.account_id::text,
            a.account_number, a.account_name, a.account_type,
            l.month, l.amount_cents, l.note
       FROM scentsx.budget_lines l
       JOIN catalogs.accounts a ON a.id = l.account_id
      WHERE l.budget_id = $1::uuid
      ORDER BY a.account_type, a.account_number, l.month`,
    [id]
  );
  return { header: hdr.rows[0], lines: lines.rows };
}

/** Create or update budget header. Returns the budget id. */
export async function upsertBudget(c: Q, data: {
  fiscal_year: number; name: string; description?: string | null; created_by?: string;
}): Promise<string> {
  const co = await scopeToScentsx(c);
  const r = await c.query<{ id: string }>(
    `INSERT INTO scentsx.budgets (operating_company_id, fiscal_year, name, description, created_by_user_id, updated_at)
       VALUES ($1::uuid, $2, $3, $4, $5::uuid, now())
       ON CONFLICT (operating_company_id, fiscal_year) WHERE voided_at IS NULL
       DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, updated_at = now()
       RETURNING id::text`,
    [co, data.fiscal_year, data.name, data.description ?? null, data.created_by ?? null]
  );
  return r.rows[0]!.id;
}

/** Batch-upsert budget lines. Existing rows are overwritten; months not in the list are untouched. */
export async function setBudgetLines(c: Q, budgetId: string, lines: { account_id: string; month: number; amount_cents: number; note?: string | null }[]): Promise<void> {
  if (!lines.length) return;
  const co = await scopeToScentsx(c);
  const b = await c.query<{ voided_at: string | null }>(
    `SELECT voided_at::text FROM scentsx.budgets WHERE id = $1::uuid AND operating_company_id = $2::uuid`, [budgetId, co]);
  if (!b.rows[0]) throw new Error("Budget not found");
  if (b.rows[0].voided_at) throw new Error("Budget is voided");
  const ids = [...new Set(lines.map((l) => l.account_id))];
  const ok = await c.query<{ id: string }>(
    `SELECT id::text FROM catalogs.accounts WHERE id = ANY($1::uuid[]) AND operating_company_id = $2::uuid`, [ids, co]);
  if (ok.rows.length !== ids.length) throw new Error("Every budget account must be a ScentsX chart-of-accounts account");
  for (const l of lines) {
    if (!Number.isInteger(l.month) || l.month < 1 || l.month > 12) throw new Error("Month must be 1–12");
    if (!Number.isSafeInteger(l.amount_cents)) throw new Error("Amount must be whole cents");
    await c.query(
      `INSERT INTO scentsx.budget_lines (budget_id, account_id, month, amount_cents, note, updated_at)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, now())
         ON CONFLICT (budget_id, account_id, month)
         DO UPDATE SET amount_cents = EXCLUDED.amount_cents, note = EXCLUDED.note, updated_at = now()`,
      [budgetId, l.account_id, l.month, l.amount_cents, l.note ?? null]
    );
  }
}

/** Void a budget (void-not-delete). */
export async function voidBudget(c: Q, budgetId: string, reason: string, userId: string): Promise<void> {
  const co = await scopeToScentsx(c);
  const r = await c.query(
    `UPDATE scentsx.budgets
        SET voided_at = now(), voided_by_user_id = $3::uuid, voided_reason = $4
      WHERE id = $1::uuid AND operating_company_id = $2::uuid AND voided_at IS NULL`,
    [budgetId, co, userId, reason]
  );
  if (!r.rowCount) throw new Error("Budget not found or already voided");
}

/**
 * Copy actuals from the given source fiscal year into this budget's lines.
 * Populates one line per (account, month) using net posted amounts (debit-normal for assets/expenses,
 * credit-normal for liabilities/revenue). Existing lines are OVERWRITTEN.
 */
export async function copyFromActuals(c: Q, budgetId: string, sourceYear?: number): Promise<{ copied: number }> {
  const co = await scopeToScentsx(c);
  // Get the budget fiscal year
  const hdr = await c.query<{ fiscal_year: number }>(
    `SELECT fiscal_year FROM scentsx.budgets WHERE id = $1::uuid AND operating_company_id = $2::uuid`,
    [budgetId, co]
  );
  if (!hdr.rows[0]) throw new Error("Budget not found");
  const targetYear = hdr.rows[0].fiscal_year;
  const yr = sourceYear ?? (targetYear - 1);

  // Compute actual net amounts per account per month for the source year (P&L + BS accounts active in that year)
  const actuals = await c.query<{ account_id: string; month: number; amount_cents: string; account_type: string }>(
    `SELECT p.account_id::text,
            EXTRACT(MONTH FROM j.entry_date)::integer AS month,
            SUM(CASE
              WHEN a.account_type IN ('Asset','Expense','CostOfGoodsSold','OtherExpense')
              THEN CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE -p.amount_cents END
              ELSE CASE WHEN p.debit_or_credit = 'credit' THEN p.amount_cents ELSE -p.amount_cents END
            END)::text AS amount_cents,
            a.account_type
       FROM accounting.journal_entry_postings p
       JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
       JOIN catalogs.accounts a ON a.id = p.account_id
      WHERE j.operating_company_id = $1::uuid
        AND j.status = 'posted' AND j.voided_at IS NULL
        AND EXTRACT(YEAR FROM j.entry_date) = $2
      GROUP BY p.account_id, EXTRACT(MONTH FROM j.entry_date), a.account_type
     HAVING SUM(CASE
              WHEN a.account_type IN ('Asset','Expense','CostOfGoodsSold','OtherExpense')
              THEN CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE -p.amount_cents END
              ELSE CASE WHEN p.debit_or_credit = 'credit' THEN p.amount_cents ELSE -p.amount_cents END
            END) <> 0`,
    [co, yr]
  );

  if (!actuals.rows.length) return { copied: 0 };
  await setBudgetLines(c, budgetId, actuals.rows.map((r) => ({
    account_id: r.account_id,
    month: r.month,
    amount_cents: Number(r.amount_cents),
  })));
  return { copied: actuals.rows.length };
}

/**
 * Spread an annual amount evenly across all 12 months for one account.
 * Remainder cents go to month 1.
 */
export async function spreadEvenly(c: Q, budgetId: string, accountId: string, annualCents: number): Promise<void> {
  const base = Math.trunc(annualCents / 12);
  const rem = annualCents - base * 12;
  const lines = Array.from({ length: 12 }, (_, i) => ({
    account_id: accountId,
    month: i + 1,
    amount_cents: i === 0 ? base + rem : base,
  }));
  await setBudgetLines(c, budgetId, lines);
}

export type BudgetYtdKpi = {
  budget_id: string;
  fiscal_year: number;
  budget_name: string;
  budget_ytd_cents: number;
  actual_ytd_cents: number;
  variance_ytd_cents: number;
  variance_pct: number | null;
};

/** YTD budget vs actual totals for the current fiscal year's active budget — for the Books home KPI tile. */
export async function getBudgetYtdKpi(c: Q): Promise<BudgetYtdKpi | null> {
  const co = await scopeToScentsx(c);
  const yr = Number((await c.query<{ y: string }>(`SELECT EXTRACT(YEAR FROM now() AT TIME ZONE 'America/Chicago')::text y`)).rows[0]!.y);
  const hdr = await c.query<{ id: string; name: string }>(
    `SELECT id::text, name FROM scentsx.budgets WHERE operating_company_id = $1::uuid AND fiscal_year = $2 AND voided_at IS NULL LIMIT 1`,
    [co, yr]
  );
  if (!hdr.rows[0]) return null;
  const { id: budget_id, name: budget_name } = hdr.rows[0];

  const lines = await c.query<{ account_id: string; account_type: string; month: number; amount_cents: string }>(
    `SELECT l.account_id::text, a.account_type, l.month, l.amount_cents::text
       FROM scentsx.budget_lines l
       JOIN catalogs.accounts a ON a.id = l.account_id
      WHERE l.budget_id = $1::uuid`,
    [budget_id]
  );

  const curMonth = Number((await c.query<{ m: string }>(`SELECT EXTRACT(MONTH FROM now() AT TIME ZONE 'America/Chicago')::text m`)).rows[0]!.m);

  let budget_ytd_cents = 0;
  for (const l of lines.rows) {
    if (l.month <= curMonth) budget_ytd_cents += Number(l.amount_cents);
  }

  const accountIds = [...new Set(lines.rows.map((l) => l.account_id))];
  let actual_ytd_cents = 0;
  if (accountIds.length) {
    const actuals = await c.query<{ amount_cents: string }>(
      `SELECT SUM(CASE
                WHEN a.account_type IN ('Asset','Expense','CostOfGoodsSold','OtherExpense')
                THEN CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE -p.amount_cents END
                ELSE CASE WHEN p.debit_or_credit = 'credit' THEN p.amount_cents ELSE -p.amount_cents END
              END)::text AS amount_cents
         FROM accounting.journal_entry_postings p
         JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
         JOIN catalogs.accounts a ON a.id = p.account_id
        WHERE j.operating_company_id = $1::uuid
          AND j.status = 'posted' AND j.voided_at IS NULL
          AND EXTRACT(YEAR FROM j.entry_date) = $2
          AND EXTRACT(MONTH FROM j.entry_date) <= $3
          AND p.account_id = ANY($4::uuid[])`,
      [co, yr, curMonth, accountIds]
    );
    actual_ytd_cents = Number(actuals.rows[0]?.amount_cents ?? 0);
  }

  const variance_ytd_cents = actual_ytd_cents - budget_ytd_cents;
  const variance_pct = budget_ytd_cents !== 0 ? Math.round((variance_ytd_cents / budget_ytd_cents) * 10000) / 100 : null;
  return { budget_id, fiscal_year: yr, budget_name, budget_ytd_cents, actual_ytd_cents, variance_ytd_cents, variance_pct };
}

/** Budget vs Actual comparison for the entire budget year. */
export async function budgetVsActual(c: Q, budgetId: string): Promise<BudgetVsActual> {
  const co = await scopeToScentsx(c);
  const as_of = (await c.query<{ d: string }>(`SELECT (now() AT TIME ZONE 'America/Chicago')::date::text d`)).rows[0]!.d;

  const hdr = await c.query<{ fiscal_year: number; name: string }>(
    `SELECT fiscal_year, name FROM scentsx.budgets WHERE id = $1::uuid AND operating_company_id = $2::uuid`,
    [budgetId, co]
  );
  if (!hdr.rows[0]) throw new Error("Budget not found");
  const { fiscal_year, name } = hdr.rows[0];

  // All budgeted accounts with their monthly amounts
  const lines = await c.query<{ account_id: string; account_number: string; account_name: string; account_type: string; month: number; amount_cents: string }>(
    `SELECT l.account_id::text, a.account_number, a.account_name, a.account_type, l.month, l.amount_cents::text
       FROM scentsx.budget_lines l
       JOIN catalogs.accounts a ON a.id = l.account_id
      WHERE l.budget_id = $1::uuid`,
    [budgetId]
  );

  // Actual postings for this fiscal year, same accounts
  const actuals = await c.query<{ account_id: string; month: number; amount_cents: string }>(
    `SELECT p.account_id::text,
            EXTRACT(MONTH FROM j.entry_date)::integer AS month,
            SUM(CASE
              WHEN a.account_type IN ('Asset','Expense','CostOfGoodsSold','OtherExpense')
              THEN CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE -p.amount_cents END
              ELSE CASE WHEN p.debit_or_credit = 'credit' THEN p.amount_cents ELSE -p.amount_cents END
            END)::text AS amount_cents
       FROM accounting.journal_entry_postings p
       JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
       JOIN catalogs.accounts a ON a.id = p.account_id
      WHERE j.operating_company_id = $1::uuid
        AND j.status = 'posted' AND j.voided_at IS NULL
        AND EXTRACT(YEAR FROM j.entry_date) = $2
        AND p.account_id = ANY($3::uuid[])
      GROUP BY p.account_id, EXTRACT(MONTH FROM j.entry_date), a.account_type`,
    [co, fiscal_year, [...new Set(lines.rows.map((l) => l.account_id))]]
  );

  // Build lookup maps
  const actualMap = new Map<string, number>();
  for (const a of actuals.rows) actualMap.set(`${a.account_id}:${a.month}`, Number(a.amount_cents));

  // Group lines by account
  type AcctKey = { account_number: string; account_name: string; account_type: string };
  const acctMeta = new Map<string, AcctKey>();
  const budgetMap = new Map<string, number>();
  for (const l of lines.rows) {
    acctMeta.set(l.account_id, { account_number: l.account_number, account_name: l.account_name, account_type: l.account_type });
    budgetMap.set(`${l.account_id}:${l.month}`, Number(l.amount_cents));
  }

  const rows: BudgetVsActualRow[] = [];
  for (const [accountId, meta] of acctMeta.entries()) {
    const budget_by_month = Array.from({ length: 12 }, (_, i) => budgetMap.get(`${accountId}:${i + 1}`) ?? 0);
    const actual_by_month = Array.from({ length: 12 }, (_, i) => actualMap.get(`${accountId}:${i + 1}`) ?? 0);
    const variance_by_month = actual_by_month.map((a, i) => a - budget_by_month[i]!);
    const budget_ytd = budget_by_month.reduce((s, v) => s + v, 0);
    const actual_ytd = actual_by_month.reduce((s, v) => s + v, 0);
    const variance_ytd = actual_ytd - budget_ytd;
    const variance_pct = budget_ytd !== 0 ? Math.round((variance_ytd / budget_ytd) * 10000) / 100 : null;
    rows.push({ account_id: accountId, ...meta, budget_by_month, actual_by_month, variance_by_month, budget_ytd, actual_ytd, variance_ytd, variance_pct });
  }

  // Sort: account_type then account_number
  rows.sort((a, b) => a.account_type.localeCompare(b.account_type) || a.account_number.localeCompare(b.account_number));
  return { budget_id: budgetId, fiscal_year, name, as_of, rows };
}
