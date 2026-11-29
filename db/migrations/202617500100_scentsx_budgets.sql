-- 202617500100 — SCENTSX budgets (CC1 L.60.1). QBO Advanced parity: one budget per fiscal year per company.
-- scentsx.budgets: fiscal year header (void-only, never deleted).
-- scentsx.budget_lines: account × month × amount (12 rows per account per budget).
-- FORCE RLS: same owner-only policy as aml_declarations / party_kyc (202617430100 / 202616960100).
BEGIN;

CREATE TABLE IF NOT EXISTS scentsx.budgets (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  operating_company_id uuid        NOT NULL REFERENCES org.companies(id),
  fiscal_year          integer     NOT NULL CHECK (fiscal_year BETWEEN 2000 AND 2100),
  name                 text        NOT NULL CHECK (length(btrim(name)) > 0) DEFAULT 'Annual Budget',
  description          text,
  voided_at            timestamptz,
  voided_by_user_id    uuid        REFERENCES identity.users(id),
  voided_reason        text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  created_by_user_id   uuid        REFERENCES identity.users(id),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT budgets_void_reason CHECK (voided_at IS NULL OR length(btrim(COALESCE(voided_reason, ''))) > 0)
);
COMMENT ON TABLE scentsx.budgets IS 'One budget per fiscal year per company (QBO Advanced parity). Void-only; never deleted.';

-- One LIVE budget per fiscal year per company; a voided budget frees the year (void-not-delete).
CREATE UNIQUE INDEX IF NOT EXISTS budgets_one_live_per_year ON scentsx.budgets (operating_company_id, fiscal_year) WHERE voided_at IS NULL;

ALTER TABLE scentsx.budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE scentsx.budgets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS budgets_owner_only ON scentsx.budgets;
CREATE POLICY budgets_owner_only ON scentsx.budgets FOR ALL
  USING (identity.is_lucia_bypass() OR (
    operating_company_id::text = current_setting('app.operating_company_id', true)
    AND identity.current_user_role() = 'Owner'::identity.role_enum
  ))
  WITH CHECK (identity.is_lucia_bypass() OR (
    operating_company_id::text = current_setting('app.operating_company_id', true)
    AND identity.current_user_role() = 'Owner'::identity.role_enum
  ));
GRANT SELECT, INSERT, UPDATE ON scentsx.budgets TO ih35_app;

-- budget_lines: one row per (budget, account, month). amount_cents can be negative (for accounts that run as reductions).
CREATE TABLE IF NOT EXISTS scentsx.budget_lines (
  id          uuid     PRIMARY KEY DEFAULT gen_random_uuid(),
  budget_id   uuid     NOT NULL REFERENCES scentsx.budgets(id),
  account_id  uuid     NOT NULL REFERENCES catalogs.accounts(id),
  month       smallint NOT NULL CHECK (month BETWEEN 1 AND 12),
  amount_cents bigint  NOT NULL DEFAULT 0,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT budget_lines_unique UNIQUE (budget_id, account_id, month)
);
COMMENT ON TABLE scentsx.budget_lines IS 'Monthly budget amounts per account. 12 rows per account per budget. Upsert-safe.';

CREATE INDEX IF NOT EXISTS budget_lines_budget_idx ON scentsx.budget_lines (budget_id);
CREATE INDEX IF NOT EXISTS budget_lines_account_idx ON scentsx.budget_lines (account_id);

ALTER TABLE scentsx.budget_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE scentsx.budget_lines FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS budget_lines_owner_only ON scentsx.budget_lines;
CREATE POLICY budget_lines_owner_only ON scentsx.budget_lines FOR ALL
  USING (identity.is_lucia_bypass() OR EXISTS (
    SELECT 1 FROM scentsx.budgets b
     WHERE b.id = budget_id
       AND (b.operating_company_id::text = current_setting('app.operating_company_id', true)
            AND identity.current_user_role() = 'Owner'::identity.role_enum)
  ))
  WITH CHECK (identity.is_lucia_bypass() OR EXISTS (
    SELECT 1 FROM scentsx.budgets b
     WHERE b.id = budget_id
       AND (b.operating_company_id::text = current_setting('app.operating_company_id', true)
            AND identity.current_user_role() = 'Owner'::identity.role_enum)
  ));
GRANT SELECT, INSERT, UPDATE ON scentsx.budget_lines TO ih35_app;

COMMIT;
