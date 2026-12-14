-- IDENTITY — a role for the perfume research engine's own login (ROUND 152.3; owner decision 12-14-2026: Option 1 of
-- docs/perfume/12-14-2026-ENGINE-NIGHT-IDENTITY-OPTIONS.md).
-- This file holds ONLY the new enum label: a label cannot be used in the transaction that adds it, and nothing else may roll it
-- back. What the role may do is in 202617840900_perfume_research_engine_identity.sql. No existing role or row changes.
-- Idempotent. CC-3 band: HH=09 (202617830900).

ALTER TYPE identity.role_enum ADD VALUE IF NOT EXISTS 'ResearchEngine';
