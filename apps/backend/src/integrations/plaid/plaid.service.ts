// C6-MONEY-JE-EXEMPT: inserts Plaid FEED rows into banking.bank_transactions — bank evidence, not a booked transaction.
// Owner Law B (LEAD 443.168 H, 2db6387ae3): Plaid rules only SUGGEST; the GL posts when the operator accepts a categorize
// or match (banking categorize / match accept -> the bank-feed GL poster). 2db6387ae3 removed the suggestion-time poster
// on purpose, which is why this file no longer carries one (heavy CI peel, step 1503).
import { CountryCode } from "plaid";
import { appendCrudAudit } from "../../audit/crud-audit.js";
import { withCurrentUser, withLuciaBypass } from "../../auth/db.js";
import type { BankTransaction, TransactionCategoryRule } from "../../banking/types.js";
import {
  computeBankTransactionDedupHash,
  mergeManualBankTransactionStub,
  normalizeBankTransactionDescription,
  retirePlaidPendingPredecessor,
  retireOlderPendingGenerationOnReissue,
} from "../../banking/bank-tx-dedup.js";
import { suggestForBankTransaction } from "../../banking/banking-rules.engine.js";
import { dispatchNotification, listCompanyUserIdsByRoles } from "../../notifications/dispatcher.js";
import { sendEmail } from "../../notifications/email.service.js";
import {
  buildLinkTokenCreateCore,
  buildLinkTokenCreateRequestBase,
  resolvePlaidLinkAccountType,
  type PlaidLinkAccountType,
} from "./link-token-config.js";
import { withCircuitBreaker } from "../../lib/circuit-breaker/index.js";
import { getPlaidClient, getPlaidEnvForAudit } from "./plaid-client.js";
import { markPlaidItemSyncSucceeded } from "./plaid-sync-state.js";
import { decryptPlaidAccessToken, encryptPlaidAccessToken } from "./plaid-token-crypto.js";
import { plaidMaskOwnershipViolation } from "../../banking/plaid-mask-ownership.js";
import { scoreRuleMatch } from "../../banking/category-scoring.js";
import { clearedBankLine } from "../../banking/cleared-bank-line.sql.js";

type SyncCounts = {
  added: number;
  modified: number;
  removed: number;
  rowErrors: number;
  autoCategorizeTotal: number;
  autoCategorizeMatched: number;
  autoCategorizeUnmatched: number;
};

async function withPlaidCircuit<T>(fn: () => Promise<T>) {
  return withCircuitBreaker("plaid", fn);
}

function toCents(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return 0;
  return Math.round(value * 100);
}

/**
 * REG-028/030 (owner BofA statement, Claude recon 2026-09-11e): the register and the real bank
 * statement use money-in POSITIVE / money-out NEGATIVE. Plaid's Transaction.amount is the opposite
 * (positive = money leaving the account). Storing Plaid's signed cents verbatim inverted every
 * USMCA FREIGHT row vs the statement while is_credit (amount < 0) stayed correct.
 * Store the statement-signed cents. is_credit stays the direction flag from Plaid's sign.
 */
export function plaidAmountToStatementCents(plaidAmount: number): { amount_cents: number; is_credit: boolean } {
  const plaidCents = toCents(plaidAmount);
  return { amount_cents: -plaidCents, is_credit: plaidAmount < 0 };
}

/** REG-030: header/register current = SUM of posted (non-pending, non-void) statement-signed cents.
 * Plaid's accounts.balance.current is a different snapshot and overwrote USMCA FREIGHT (~$2,089)
 * while the BofA statement ended at $6,389.72. Never clobber a real posted walk with that snapshot
 * once the account has posted rows. */
export async function applyPostedSignedCurrentBalance(
  client: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  bankAccountId: string,
): Promise<void> {
  await client.query(
    `
      UPDATE banking.bank_accounts a
      SET
        current_balance_cents = posted.sum_cents,
        updated_at = now()
      FROM (
        SELECT COALESCE(SUM(t.amount_cents), 0)::bigint AS sum_cents
        FROM banking.bank_transactions t
        WHERE t.bank_account_id = $1::uuid
          AND ${clearedBankLine("t")}
      ) posted
      WHERE a.id = $1::uuid
        AND EXISTS (
          SELECT 1
          FROM banking.bank_transactions t
          WHERE t.bank_account_id = a.id
            AND ${clearedBankLine("t")}
        )
    `,
    [bankAccountId],
  );
}

function mapPlaidTypeToAccountType(input: string | null | undefined) {
  const normalized = (input ?? "").toLowerCase();
  if (normalized.includes("checking")) return "checking";
  if (normalized.includes("savings")) return "savings";
  if (normalized.includes("credit")) return "credit";
  return normalized || "checking";
}

export function mapPlaidAccountClass(plaidAccountType: string | null | undefined): "depository" | "credit" | "investment" | "other" {
  const t = String(plaidAccountType ?? "").toLowerCase();
  if (t === "depository") return "depository";
  if (t === "credit") return "credit";
  if (t === "investment") return "investment";
  return "other";
}

async function appendSystemAudit(
  eventClass: string,
  payload: Record<string, unknown>,
  severity: "info" | "warning" = "info"
) {
  await withLuciaBypass(async (client) => {
    await client.query(`SELECT audit.append_event($1, $2, $3::jsonb, NULL, $4)`, [
      eventClass,
      severity,
      JSON.stringify(payload),
      "P5-T1.2-PLAID",
    ]);
  });
}

async function lookupOwnerEmails() {
  return withLuciaBypass(async (client) => {
    const res = await client.query<{ email: string | null }>(
      `
        SELECT DISTINCT lower(u.email) AS email
        FROM identity.users u
        WHERE u.role = 'Owner'
          AND u.deactivated_at IS NULL
          AND u.email IS NOT NULL
      `
    );
    return res.rows.map((row) => row.email).filter((value): value is string => Boolean(value));
  });
}

async function loadCategoryRules(operatingCompanyId: string) {
  return withLuciaBypass(async (client) => {
    await client.query(`SELECT set_config('app.operating_company_id', $1::text, true)`, [operatingCompanyId]);
    const res = await client.query<TransactionCategoryRule>(
      `
        SELECT
          id,
          operating_company_id,
          plaid_category_pattern,
          description_pattern,
          coa_account_id,
          priority,
          is_active,
          created_at::text,
          updated_at::text
        FROM banking.transaction_categories
        WHERE operating_company_id = $1::uuid
          AND is_active = true
        ORDER BY priority ASC, created_at ASC
      `,
      [operatingCompanyId]
    );
    return res.rows;
  });
}

// BANK-F02 specificity scorer moved to the dependency-free ../../banking/category-scoring.ts so the
// For-Review suggestion path (suggestion-engine.ts) can reuse the SAME canonical scorer without
// importing this side-effectful sync service. Imported above for autoCategorize; re-exported here so
// existing importers (and the bank-rule-specificity test) keep resolving it from plaid.service.
export { scoreRuleMatch };

export async function createLinkToken(
  userId: string,
  operatingCompanyId: string,
  accountTypeInput: string | undefined = "bank"
) {
  const plaid = getPlaidClient();
  const webhookUrl =
    process.env.PLAID_WEBHOOK_URL?.trim() || "https://api.ih35dispatch.com/api/v1/banking/plaid/webhook";

  const accountType: PlaidLinkAccountType = resolvePlaidLinkAccountType(accountTypeInput);
  const core = buildLinkTokenCreateCore(accountType);

  const response = await withPlaidCircuit(() =>
    plaid.linkTokenCreate({
      user: { client_user_id: userId },
      ...buildLinkTokenCreateRequestBase(webhookUrl),
      products: core.products,
      ...(core.account_filters ? { account_filters: core.account_filters } : {}),
    })
  );

  await withCurrentUser(userId, async (client) => {
    await appendCrudAudit(
      client,
      userId,
      "banking.plaid.link_token_created",
      {
        operating_company_id: operatingCompanyId,
        plaid_env: getPlaidEnvForAudit(),
        token_expires_at: response.data.expiration,
        link_account_type: accountType,
        plaid_products: core.products,
        plaid_account_filters: core.account_filters ?? null,
      },
      "info",
      "P5-T1.2-PLAID"
    );
  });

  return {
    link_token: response.data.link_token,
    expiration: response.data.expiration,
    accountType,
    products: core.products,
    account_filters: core.account_filters ?? null,
  };
}

export async function createUpdateModeLinkToken(userId: string, operatingCompanyId: string, plaidItemId: string) {
  const accessToken = await withLuciaBypass(async (client) => {
    const res = await client.query<{ t: string | null }>(
      `
        SELECT plaid_access_token AS t
        FROM banking.bank_accounts
        WHERE operating_company_id = $1::uuid
          AND plaid_item_id = $2
          AND plaid_access_token IS NOT NULL
        LIMIT 1
      `,
      [operatingCompanyId, plaidItemId]
    );
    // G10-H5: decrypt at rest (backward-compatible with legacy plaintext rows).
    return decryptPlaidAccessToken(res.rows[0]?.t ?? null);
  });

  if (!accessToken) {
    throw new Error("E_PLAID_UPDATE_TOKEN: Plaid item not found or missing access token for this company");
  }

  const plaid = getPlaidClient();
  const webhookUrl =
    process.env.PLAID_WEBHOOK_URL?.trim() || "https://api.ih35dispatch.com/api/v1/banking/plaid/webhook";

  const response = await withPlaidCircuit(() =>
    plaid.linkTokenCreate({
      user: { client_user_id: userId },
      ...buildLinkTokenCreateRequestBase(webhookUrl),
      access_token: accessToken,
    })
  );

  await withCurrentUser(userId, async (client) => {
    await appendCrudAudit(
      client,
      userId,
      "banking.plaid.update_link_token_created",
      {
        operating_company_id: operatingCompanyId,
        plaid_item_id: plaidItemId,
        plaid_env: getPlaidEnvForAudit(),
        token_expires_at: response.data.expiration,
      },
      "info",
      "P5-T1.2-PLAID"
    );
  });

  return {
    link_token: response.data.link_token,
    expiration: response.data.expiration,
  };
}

export async function exchangePublicToken(publicToken: string, operatingCompanyId: string, actorUserId: string) {
  const plaid = getPlaidClient();
  const exchange = await withPlaidCircuit(() => plaid.itemPublicTokenExchange({ public_token: publicToken }));
  const accessToken = exchange.data.access_token;
  // G10-H5: never persist the raw token. Encrypt at rest (AES-256-GCM via lib/encryption.ts);
  // the plaintext `accessToken` is used ONLY for the in-memory Plaid API calls below.
  const accessTokenEncrypted = encryptPlaidAccessToken(accessToken);
  const itemId = exchange.data.item_id;
  const accountsResponse = await withPlaidCircuit(() => plaid.accountsGet({ access_token: accessToken }));

  let institutionName = "Unknown Institution";
  const institutionId = accountsResponse.data.item?.institution_id;
  if (institutionId) {
    try {
      const institution = await withPlaidCircuit(() =>
        plaid.institutionsGetById({
          institution_id: institutionId,
          country_codes: [CountryCode.Us],
        })
      );
      institutionName = institution.data.institution.name || institutionName;
    } catch {
      institutionName = "Unknown Institution";
    }
  }

  const createdIds: string[] = [];
  await withCurrentUser(actorUserId, async (client) => {
    // DS-AUDIT (USMCA Plaid connect fix): withCurrentUser sets app.current_user_id but NOT
    // app.operating_company_id. The banking.bank_accounts RLS WITH CHECK is
    // `is_lucia_bypass() OR operating_company_id = app.operating_company_id`, so with the opco GUC
    // unset every INSERT/UPDATE here is RLS-rejected and the whole exchange rolls back (0 accounts
    // persisted; only link_token_created in the audit). SUPPLY the target scope (mirrors the
    // withCompanyScope pattern every read route uses) — this does NOT bypass RLS: the writes can
    // still only touch the scoped opco, so a USMCA connect can never write a TRANSP/TRK row.
    await client.query(`SELECT set_config('app.operating_company_id', $1::text, true)`, [operatingCompanyId]);
    const companyCodeRes = await client.query<{ code: string }>(
      `SELECT code FROM org.companies WHERE id = $1::uuid LIMIT 1`,
      [operatingCompanyId]
    );
    const companyCode = companyCodeRes.rows[0]?.code ?? "";
    for (const account of accountsResponse.data.accounts) {
      const accountName = account.name || account.official_name || "Bank Account";
      const accountType = mapPlaidTypeToAccountType(account.subtype || account.type);
      const accountClass = mapPlaidAccountClass(account.type);
      const accountMask = account.mask ?? null;
      const currentBalance = toCents(account.balances.current);
      const availableBalance = toCents(account.balances.available ?? account.balances.current);

      // Owner 2026-07-23: shared WF login — refuse wrong-entity bank rows by last-4.
      const ownershipFail = plaidMaskOwnershipViolation(companyCode, accountMask);
      if (ownershipFail) {
        await appendCrudAudit(
          client,
          actorUserId,
          "banking.plaid.mask_ownership_rejected",
          {
            resource_type: "banking.bank_accounts",
            operating_company_id: operatingCompanyId,
            account_mask: ownershipFail.mask,
            owner_company_code: ownershipFail.owner,
            attempted_company_code: ownershipFail.attempted,
            plaid_account_id: account.account_id,
          },
          "warning",
          "PLAID-MASK-OWNERSHIP-2026-07-23"
        );
        continue;
      }

      const existing = await client.query<{ id: string }>(
        `
          SELECT id
          FROM banking.bank_accounts
          WHERE plaid_account_id = $1
            AND operating_company_id = $2::uuid
          LIMIT 1
        `,
        [account.account_id, operatingCompanyId]
      );

      let accountId = existing.rows[0]?.id ?? null;
      if (accountId) {
        await client.query(
          `
            UPDATE banking.bank_accounts
            SET
              plaid_item_id = $2,
              plaid_access_token = $3,
              institution_name = $4,
              account_name = $5,
              account_type = $6,
              account_class = $7,
              account_mask = $8,
              current_balance_cents = $9,
              available_balance_cents = $10,
              sync_status = 'active',
              is_active = true,
              updated_at = now(),
              deactivated_at = NULL
            WHERE id = $1
          `,
          [
            accountId,
            itemId,
            accessTokenEncrypted,
            institutionName,
            accountName,
            accountType,
            accountClass,
            accountMask,
            currentBalance,
            availableBalance,
          ]
        );
        await appendCrudAudit(
          client,
          actorUserId,
          "banking.bank_account.updated",
          {
            resource_type: "banking.bank_accounts",
            resource_id: accountId,
            plaid_item_id: itemId,
          },
          "info",
          "P5-T1.2-PLAID"
        );
        await applyPostedSignedCurrentBalance(client, accountId);
      } else {
        const inserted = await client.query<{ id: string }>(
          `
            INSERT INTO banking.bank_accounts (
              operating_company_id,
              plaid_item_id,
              plaid_access_token,
              plaid_account_id,
              institution_name,
              account_name,
              account_type,
              account_class,
              account_mask,
              current_balance_cents,
              available_balance_cents,
              currency_code,
              is_active,
              sync_status,
              created_at,
              updated_at
            )
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'USD',true,'active',now(),now())
            RETURNING id
          `,
          [
            operatingCompanyId,
            itemId,
            accessTokenEncrypted,
            account.account_id,
            institutionName,
            accountName,
            accountType,
            accountClass,
            accountMask,
            currentBalance,
            availableBalance,
          ]
        );
        accountId = inserted.rows[0]?.id ?? null;
        if (accountId) {
          await appendCrudAudit(
            client,
            actorUserId,
            "banking.bank_account.created",
            {
              resource_type: "banking.bank_accounts",
              resource_id: accountId,
              plaid_item_id: itemId,
            },
            "info",
            "P5-T1.2-PLAID"
          );
        }
      }

      if (accountId) createdIds.push(accountId);
    }

    await appendCrudAudit(
      client,
      actorUserId,
      "banking.plaid.token_exchanged",
      {
        operating_company_id: operatingCompanyId,
        plaid_item_id: itemId,
        account_count: createdIds.length,
      },
      "info",
      "P5-T1.2-PLAID"
    );
  });

  return { bankAccountIds: createdIds, item_id: itemId };
}

/**
 * LEAD 443.168 H — SUPERSEDES ACCT-LINK-06 / ACCT-F05 (which applied the rule as a categorization + GL post): owner Law B
 * (2026-09-12) — a Plaid category rule only SUGGESTS (suggested_account_id + source plaid_rule:<id> + confidence); the
 * owner's accept on the line (categorize route) is the one writer of the categorization and its posting.
 */
export async function autoCategorize(
  transaction: Pick<BankTransaction, "operating_company_id" | "id" | "plaid_category"> & {
    description?: string | null;
    // LINK4-PR3 (owner precedence, 2026-09-12): "money-in excluded from auto-categorization." A
    // deposit/refund/customer-payment is a business event a human should categorize deliberately,
    // never an auto-applied guess. Optional so a caller that genuinely cannot know direction yet
    // (none exist today — both real callers already have is_credit in scope, see
    // scripts/verify-money-in-excluded-from-auto-categorization.mjs) fails safe: undefined is
    // treated as "unknown, do not guess", not as "assume debit".
    is_credit?: boolean;
  },
  opts?: { actorUserUuid?: string; dryRun?: boolean }
) {
  if (transaction.is_credit !== false) return null;

  const rules = await loadCategoryRules(transaction.operating_company_id);
  if (rules.length === 0) return null;

  const categories = transaction.plaid_category ?? [];
  // MOST SPECIFIC WINS, then priority. `rules` arrives ordered priority ASC, created_at ASC, so a
  // strict `>` keeps the first (lowest-priority-number) rule among equal specificity — the previous
  // tie-break is preserved exactly, only the ranking above it is new.
  let matched: (typeof rules)[number] | undefined;
  let bestScore = 0;
  for (const rule of rules) {
    if (!rule.coa_account_id) continue;
    const score = scoreRuleMatch(
      rule.plaid_category_pattern,
      categories,
      rule.description_pattern ?? null,
      transaction.description ?? null
    );
    if (score > bestScore) {
      bestScore = score;
      matched = rule;
    }
  }
  if (!matched?.coa_account_id) return null;
  if (opts?.dryRun) return matched;

  let applied = false;
  await withLuciaBypass(async (client) => {
    await client.query(`SELECT set_config('app.operating_company_id', $1::text, true)`, [transaction.operating_company_id]);
    // BANK-F30022 (2026-09-09): this UPDATE previously carried a JS-style // comment block INSIDE
    // the SQL template literal (GO-23's own note, below) -- // is not valid SQL syntax, so every
    // non-dry-run call to autoCategorize() threw a live Postgres syntax error the moment it reached
    // this statement. Confirmed live via EXPLAIN: "syntax error at or near //". Because the
    // Plaid-sync caller (syncPlaidTransactionsForAccount) runs each row inside its own SAVEPOINT
    // and rolls the WHOLE row back on any thrown error (not just the categorization), a newly
    // ingested transaction that matched one of USMCA's 4 active banking.transaction_categories
    // rules was silently dropped from banking.bank_transactions entirely, counted only as a
    // generic rowError -- never surfaced as a categorization-specific failure. Fixed below by
    // converting the note to a real SQL line comment; also added voided_at IS NULL to the WHERE
    // clause (BANK-F30012 through F30021's class) since a voided row reaching this far should
    // never be (re)categorized either.
    // LEAD 443.168 H — OWNER LAW B (2026-09-12, permanent): "it should never automatch, it suggests and we accept it or
    // change the transactions". A Plaid category rule is a SUGGESTION: it writes the suggested_* fields only — never
    // status 'categorized', never categorization_gl_account_id / coa_account_id, never a GL posting. The human's accept
    // (categorize route) is the only writer of categorization and the posting. Runs on sync (webhook / cron) and on
    // "Apply to historical" alike. A line already categorized or matched, or carrying a human/bank-rule suggestion, is left.
    const updated = await client.query(
      `
        UPDATE banking.bank_transactions
        SET
          suggested_account_id = $2::uuid,
          suggested_confidence = 'high',
          suggested_source = $4,
          suggested_at = now(),
          updated_at = now()
        WHERE id = $1::uuid
          AND operating_company_id = $3::uuid
          AND matched_journal_entry_id IS NULL
          AND categorization_gl_account_id IS NULL
          AND voided_at IS NULL
          AND COALESCE(status, 'pending_categorization') IN ('pending_categorization', 'uncategorized')
          AND (suggested_account_id IS NULL OR suggested_source LIKE 'plaid_rule:%')
      `,
      [transaction.id, matched.coa_account_id, transaction.operating_company_id, `plaid_rule:${matched.id}`]
    );
    applied = (updated.rowCount ?? 0) > 0;
    if (!applied) return;
    console.info("[PLAID_CATEGORIZE_RULE_MATCH]", {
      operatingCompanyId: transaction.operating_company_id,
      transactionId: transaction.id,
      ruleId: matched.id,
      matchedPattern: matched.plaid_category_pattern,
      coaAccountId: matched.coa_account_id,
      suggestion_only: true,
    });
  });

  if (!applied) return null;

  // LEAD 443.168 H (Law B): no GL posting from a suggestion — the categorize accept posts.
  return matched;
}

export async function syncTransactions(itemId: string, opts?: { actorUserUuid?: string }) {
  const plaid = getPlaidClient();
  const accountRows = await withLuciaBypass(async (client) => {
    const res = await client.query<{
      id: string;
      operating_company_id: string;
      plaid_account_id: string | null;
      plaid_access_token: string | null;
    }>(
      `
        SELECT id, operating_company_id, plaid_account_id, plaid_access_token
        FROM banking.bank_accounts
        WHERE plaid_item_id = $1
          AND is_active = true
      `,
      [itemId]
    );
    return res.rows;
  });

  if (accountRows.length === 0) {
    return {
      added: 0,
      modified: 0,
      removed: 0,
      rowErrors: 0,
      autoCategorizeTotal: 0,
      autoCategorizeMatched: 0,
      autoCategorizeUnmatched: 0,
    } satisfies SyncCounts;
  }
  // G10-H5: decrypt at rest (backward-compatible with legacy plaintext rows).
  const accessToken = decryptPlaidAccessToken(
    accountRows.find((row) => row.plaid_access_token)?.plaid_access_token ?? null
  );
  if (!accessToken) throw new Error("plaid_access_token_missing_for_item");

  const accountByPlaidId = new Map<string, { id: string; operating_company_id: string }>();
  for (const account of accountRows) {
    if (account.plaid_account_id) {
      accountByPlaidId.set(account.plaid_account_id, { id: account.id, operating_company_id: account.operating_company_id });
    }
  }

  let hasMore = true;
  let cursor: string | undefined;
  const counts: SyncCounts = {
    added: 0,
    modified: 0,
    removed: 0,
    rowErrors: 0,
    autoCategorizeTotal: 0,
    autoCategorizeMatched: 0,
    autoCategorizeUnmatched: 0,
  };

  while (hasMore) {
    const syncRes = await withPlaidCircuit(() =>
      plaid.transactionsSync({
        access_token: accessToken,
        cursor,
        count: 200,
      })
    );
    hasMore = syncRes.data.has_more;
    cursor = syncRes.data.next_cursor;

    await withLuciaBypass(async (client) => {
      // Per-row isolation: each row runs inside its own SAVEPOINT so a single bad row (a 'modified'
      // UPDATE that collides on the dedup index, malformed data, or any FUTURE constraint) rolls back
      // ONLY that row — tallied in counts.rowErrors — and can never abort the whole sync batch (the
      // all-or-nothing failure class that produced the 0-transactions / 500).
      const runRow = async (work: () => Promise<void>) => {
        await client.query("SAVEPOINT plaid_row");
        try {
          await work();
          await client.query("RELEASE SAVEPOINT plaid_row");
        } catch {
          await client.query("ROLLBACK TO SAVEPOINT plaid_row");
          counts.rowErrors += 1;
        }
      };

      for (const transaction of syncRes.data.added) {
       await runRow(async () => {
        const bankAccount = accountByPlaidId.get(transaction.account_id);
        if (!bankAccount) return;
        const descParts = [transaction.name, transaction.merchant_name].filter(Boolean).join(" ");
        const normalizedDescription = normalizeBankTransactionDescription(descParts);
        const signed = plaidAmountToStatementCents(transaction.amount);
        const dedupHash = computeBankTransactionDedupHash({
          bank_account_id: bankAccount.id,
          transaction_date: transaction.date,
          amount_cents: Math.abs(signed.amount_cents),
          normalized_description: normalizedDescription,
        });
        const insert = await client.query(
          `
            INSERT INTO banking.bank_transactions (
              bank_account_id,
              operating_company_id,
              plaid_transaction_id,
              transaction_date,
              posted_date,
              amount_cents,
              description,
              merchant_name,
              plaid_category,
              pending,
              is_credit,
              normalized_description,
              dedup_hash,
              source,
              created_at,
              updated_at
            )
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::text[],$10,$11,$12,$13,'plaid',now(),now())
            -- Arbitrate on the dedup index uq_bank_transactions_account_dedup (bank_account_id, dedup_hash):
            -- a re-synced txn shares both plaid_transaction_id AND the dedup hash, and a cross-source dupe
            -- shares the dedup hash — so this single arbiter covers every collision in the 'added' batch and
            -- skips it instead of aborting the whole transaction (the 0-transactions / 500 bug). 'modified'
            -- txns (same plaid_transaction_id, changed fields) take the separate UPDATE path, not this insert.
            ON CONFLICT (bank_account_id, dedup_hash)
            WHERE dedup_hash IS NOT NULL AND voided_at IS NULL
            DO NOTHING
            RETURNING id, operating_company_id, plaid_category
          `,
          [
            bankAccount.id,
            bankAccount.operating_company_id,
            transaction.transaction_id,
            transaction.date,
            transaction.authorized_date ?? null,
            signed.amount_cents,
            transaction.name ?? null,
            transaction.merchant_name ?? null,
            transaction.personal_finance_category
              ? [
                  transaction.personal_finance_category.primary,
                  ...(transaction.personal_finance_category.detailed ? [transaction.personal_finance_category.detailed] : []),
                ]
              : [],
            Boolean(transaction.pending),
            signed.is_credit,
            normalizedDescription,
            dedupHash,
          ]
        );
        if ((insert.rowCount ?? 0) > 0) {
          counts.added += 1;
          const row = insert.rows[0] as { id: string; operating_company_id: string; plaid_category: string[] } | undefined;
          if (row) {
            const pendingRetirement = await retirePlaidPendingPredecessor(client, {
              postedRowId: row.id,
              postedPlaidTransactionId: transaction.transaction_id,
              pendingPlaidTransactionId: transaction.pending_transaction_id,
              operatingCompanyId: row.operating_company_id,
              bankAccountId: bankAccount.id,
            });
            if (!pendingRetirement.retired && pendingRetirement.reason === "financially_linked") {
              throw new Error("plaid_pending_predecessor_financially_linked");
            }
            // ROW 99+113 — a pending the bank RE-ISSUED retires its older pending generation now (one live pending per purchase).
            if (transaction.pending) {
              await retireOlderPendingGenerationOnReissue(client, {
                reissuedPendingId: row.id,
                reissuedPlaidTransactionId: transaction.transaction_id,
                operatingCompanyId: row.operating_company_id,
                bankAccountId: bankAccount.id,
              });
            }
            await suggestForBankTransaction(client, row.id, row.operating_company_id);
            await mergeManualBankTransactionStub(client, {
              plaidRowId: row.id,
              operatingCompanyId: row.operating_company_id,
              bankAccountId: bankAccount.id,
              transactionDate: transaction.date,
              amountCents: Math.abs(signed.amount_cents),
              normalizedDescription,
            });
            counts.autoCategorizeTotal += 1;
            const matched = await autoCategorize(
              {
                id: row.id,
                operating_company_id: row.operating_company_id,
                plaid_category: row.plaid_category ?? [],
                // BANK-F02 — the merchant condition needs the bank text; without it a
                // description_pattern rule can never fire.
                description: normalizedDescription,
                is_credit: signed.is_credit,
              },
              { actorUserUuid: opts?.actorUserUuid }
            );
            if (matched) counts.autoCategorizeMatched += 1;
            else counts.autoCategorizeUnmatched += 1;
          }
        }
       });
      }

      for (const transaction of syncRes.data.modified) {
       await runRow(async () => {
        const bankAccount = accountByPlaidId.get(transaction.account_id);
        if (!bankAccount) return;
        const modDescParts = [transaction.name, transaction.merchant_name].filter(Boolean).join(" ");
        const modNormalized = normalizeBankTransactionDescription(modDescParts);
        const modSigned = plaidAmountToStatementCents(transaction.amount);
        const modDedupHash = computeBankTransactionDedupHash({
          bank_account_id: bankAccount.id,
          transaction_date: transaction.date,
          amount_cents: Math.abs(modSigned.amount_cents),
          normalized_description: modNormalized,
        });
        const update = await client.query(
          `
            UPDATE banking.bank_transactions
            SET
              transaction_date = $2,
              posted_date = $3,
              amount_cents = $4,
              description = $5,
              merchant_name = $6,
              plaid_category = $7::text[],
              pending = $8,
              is_credit = $9,
              normalized_description = $10,
              dedup_hash = $11,
              updated_at = now()
            WHERE plaid_transaction_id = $1
          `,
          [
            transaction.transaction_id,
            transaction.date,
            transaction.authorized_date ?? null,
            modSigned.amount_cents,
            transaction.name ?? null,
            transaction.merchant_name ?? null,
            transaction.personal_finance_category
              ? [
                  transaction.personal_finance_category.primary,
                  ...(transaction.personal_finance_category.detailed ? [transaction.personal_finance_category.detailed] : []),
                ]
              : [],
            Boolean(transaction.pending),
            modSigned.is_credit,
            modNormalized,
            modDedupHash,
          ]
        );
        counts.modified += Number(update.rowCount ?? 0);
       });
      }

      for (const transaction of syncRes.data.removed) {
       await runRow(async () => {
        // LEAD 443.154/156 (2026-11-03): void unlinked removed rows; escalate financially-linked ones.
        const linked = await client.query<{ id: string; financially_linked: boolean }>(
          `
            SELECT
              id,
              (
                matched_journal_entry_id IS NOT NULL
                OR reconciled_obligation_id IS NOT NULL
                OR categorization_gl_account_id IS NOT NULL
              ) AS financially_linked
            FROM banking.bank_transactions
            WHERE plaid_transaction_id = $1
              AND voided_at IS NULL
            LIMIT 1
          `,
          [transaction.transaction_id]
        );
        const row = linked.rows[0];
        if (!row) return;
        if (row.financially_linked) {
          // Escalate: mark the note so an operator can review, but do not void.
          await client.query(
            `
              UPDATE banking.bank_transactions
              SET
                notes = trim(BOTH ';' FROM concat_ws(';', notes, 'removed_by_plaid_sync:financially_linked')),
                updated_at = now()
              WHERE id = $1
            `,
            [row.id]
          );
        } else {
          const update = await client.query(
            `
              UPDATE banking.bank_transactions
              SET
                voided_at = now(),
                voided_reason = 'plaid_removed',
                dedup_hash = NULL,
                updated_at = now()
              WHERE id = $1
                AND voided_at IS NULL
                AND matched_journal_entry_id IS NULL
                AND reconciled_obligation_id IS NULL
                AND categorization_gl_account_id IS NULL
              RETURNING id
            `,
            [row.id]
          );
          counts.removed += Number(update.rowCount ?? 0);
        }
       });
      }
    });
  }

  await withLuciaBypass(async (client) => {
    for (const row of accountRows) {
      await applyPostedSignedCurrentBalance(client, row.id);
    }
  });

  await markPlaidItemSyncSucceeded(itemId);

  await appendSystemAudit(
    "banking.transaction.imported",
    {
      plaid_item_id: itemId,
      counts,
    },
    "info"
  );
  console.info("[PLAID_AUTOCAT_BATCH]", {
    plaidItemId: itemId,
    total: counts.autoCategorizeTotal,
    matched: counts.autoCategorizeMatched,
    unmatched: counts.autoCategorizeUnmatched,
  });

  return counts;
}

export async function getAccountBalance(bankAccountId: string) {
  const plaid = getPlaidClient();
  const account = await withLuciaBypass(async (client) => {
    const res = await client.query<{
      id: string;
      plaid_access_token: string | null;
      plaid_account_id: string | null;
    }>(
      `
        SELECT id, plaid_access_token, plaid_account_id
        FROM banking.bank_accounts
        WHERE id = $1
        LIMIT 1
      `,
      [bankAccountId]
    );
    return res.rows[0] ?? null;
  });
  if (!account || !account.plaid_access_token || !account.plaid_account_id) {
    throw new Error("bank_account_not_linked");
  }
  // G10-H5: decrypt at rest (backward-compatible with legacy plaintext rows).
  const plaidAccessToken = decryptPlaidAccessToken(account.plaid_access_token);
  const plaidAccountId = account.plaid_account_id;
  if (!plaidAccessToken) throw new Error("bank_account_not_linked");

  const response = await withPlaidCircuit(() =>
    plaid.accountsBalanceGet({
      access_token: plaidAccessToken,
      options: { account_ids: [plaidAccountId] },
    })
  );
  const plaidAccount = response.data.accounts[0];
  if (!plaidAccount) throw new Error("plaid_account_not_found");

  const updated = await withLuciaBypass(async (client) => {
    await client.query(
      `
        UPDATE banking.bank_accounts
        SET
          current_balance_cents = $2,
          available_balance_cents = $3,
          last_synced_at = now(),
          updated_at = now()
        WHERE id = $1
      `,
      [bankAccountId, toCents(plaidAccount.balances.current), toCents(plaidAccount.balances.available ?? plaidAccount.balances.current)]
    );
    await applyPostedSignedCurrentBalance(client, bankAccountId);
    const res = await client.query(`SELECT * FROM banking.bank_accounts WHERE id = $1 LIMIT 1`, [bankAccountId]);
    return res.rows[0] ?? null;
  });

  await appendSystemAudit(
    "banking.bank_account.updated",
    {
      bank_account_id: bankAccountId,
      source: "plaid.accounts.balance.get",
    },
    "info"
  );

  return updated;
}

/** Plaid ITEM/LOGIN_REQUIRED: the bank needs the person to re-link this connection. Flags the item's active accounts
 *  sync_status = 'needs_reauth' and notifies each affected company's Owners. It authenticates no one. */
export async function markPlaidItemNeedsRelink(itemId: string) {
  const affected = await withLuciaBypass(async (client) => {
    const res = await client.query<{ id: string; operating_company_id: string; institution_name: string | null }>(
      `
        UPDATE banking.bank_accounts
        SET
          sync_status = 'needs_reauth',
          updated_at = now()
        WHERE plaid_item_id = $1
          AND is_active = true
        RETURNING id, operating_company_id, institution_name
      `,
      [itemId]
    );
    return res.rows;
  });

  const operatingCompanies = new Map<string, string>();
  for (const row of affected) {
    operatingCompanies.set(row.operating_company_id, row.institution_name ?? "Connected bank");
  }

  for (const [operatingCompanyId, institutionLabel] of operatingCompanies.entries()) {
    const owners = await listCompanyUserIdsByRoles(operatingCompanyId, ["Owner"]);
    await Promise.all(
      owners.map((userId) =>
        dispatchNotification({
          user_id: userId,
          event_type: "banking.plaid.login-required",
          actor_user_id: null,
          payload: {
            operating_company_id: operatingCompanyId,
            headline: "Plaid bank connection needs re-authentication",
            bodyText: `${institutionLabel} requires a fresh login in IH35 (Plaid item ${itemId}).`,
            sms_body: `Plaid: ${institutionLabel} needs re-auth.`,
            whatsapp_skip: true,
          },
        }).catch(() => undefined)
      )
    );
  }

  await appendSystemAudit(
    "banking.plaid.item_login_required",
    {
      plaid_item_id: itemId,
      affected_accounts: affected.length,
      operating_companies: [...operatingCompanies.keys()],
    },
    "warning"
  );
}

export async function handleItemError(itemId: string, errorCode: string) {
  const needsReauthCodes = new Set(["ITEM_LOGIN_REQUIRED", "ITEM_LOCKED", "INVALID_CREDENTIALS"]);
  const nextStatus = needsReauthCodes.has(errorCode) ? "needs_reauth" : "error";

  const affected = await withLuciaBypass(async (client) => {
    const res = await client.query<{ id: string; institution_name: string | null }>(
      `
        UPDATE banking.bank_accounts
        SET
          sync_status = $2,
          updated_at = now()
        WHERE plaid_item_id = $1
          AND is_active = true
        RETURNING id, institution_name
      `,
      [itemId, nextStatus]
    );
    return res.rows;
  });

  if (nextStatus === "needs_reauth" && affected.length > 0) {
    const recipients = await lookupOwnerEmails();
    if (recipients.length > 0) {
      const institution = affected[0]?.institution_name ?? "Connected bank";
      await sendEmail({
        to: recipients,
        subject: `[IH 35 TMS] Bank connection needs re-authentication: ${institution}`,
        html: `<p>The bank connection for ${institution} needs re-authentication.</p><p>Error code: ${errorCode}</p>`,
        text: `The bank connection for ${institution} needs re-authentication. Error code: ${errorCode}`,
        sender: "dispatch",
        eventClass: "banking.plaid.error",
        tags: [{ name: "type", value: "plaid_alert" }],
      });
    }
  }

  await appendSystemAudit(
    "banking.plaid.error",
    {
      plaid_item_id: itemId,
      error_code: errorCode,
      status_set_to: nextStatus,
      affected_accounts: affected.length,
    },
    "warning"
  );
}

/**
 * LEAD 443.154/156 (2026-11-03): void unlinked live pending bank lines older than STALE_PENDING_DAYS
 * business days. These are orphaned pendings that Plaid replaced with a second pending — the
 * pending→posted retirement (retirePlaidPendingPredecessor) only resolves ONE predecessor; the first
 * pending stays live forever. Daily sync's removed events do not fire for them.
 * Guard: live pending older than 10 days → 0.
 */
export const STALE_PENDING_BUSINESS_DAYS = 5;

export async function sweepStalePlaidPendings(): Promise<{ voided: number; escalated: number }> {
  return withLuciaBypass(async (client) => {
    // Find pending lines older than STALE_PENDING_BUSINESS_DAYS business days (approx: calendar days × 7/5).
    const calendarDays = Math.ceil(STALE_PENDING_BUSINESS_DAYS * 7 / 5);
    const candidates = await client.query<{
      id: string;
      financially_linked: boolean;
      plaid_transaction_id: string | null;
    }>(
      `
        SELECT
          id,
          plaid_transaction_id,
          (
            matched_journal_entry_id IS NOT NULL
            OR reconciled_obligation_id IS NOT NULL
            OR categorization_gl_account_id IS NOT NULL
          ) AS financially_linked
        FROM banking.bank_transactions
        WHERE pending = true
          AND voided_at IS NULL
          AND created_at < now() - ($1 || ' days')::interval
      `,
      [calendarDays]
    );

    let voided = 0;
    let escalated = 0;
    for (const row of candidates.rows) {
      if (row.financially_linked) {
        await client.query(
          `
            UPDATE banking.bank_transactions
            SET
              notes = trim(BOTH ';' FROM concat_ws(';', notes, 'stale_pending_sweep:financially_linked')),
              updated_at = now()
            WHERE id = $1
          `,
          [row.id]
        );
        escalated++;
      } else {
        const res = await client.query(
          `
            UPDATE banking.bank_transactions
            SET
              voided_at = now(),
              voided_reason = 'plaid_stale_pending_sweep',
              dedup_hash = NULL,
              updated_at = now()
            WHERE id = $1
              AND voided_at IS NULL
              AND matched_journal_entry_id IS NULL
              AND reconciled_obligation_id IS NULL
              AND categorization_gl_account_id IS NULL
            RETURNING id
          `,
          [row.id]
        );
        voided += Number(res.rowCount ?? 0);
      }
    }
    if (voided > 0 || escalated > 0) {
      await appendSystemAudit(
        "banking.plaid.stale_pending_sweep",
        { voided, escalated, threshold_calendar_days: calendarDays },
        "info"
      );
    }
    return { voided, escalated };
  });
}
