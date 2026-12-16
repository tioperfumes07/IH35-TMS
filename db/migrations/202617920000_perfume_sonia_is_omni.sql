-- 202617920000 — ROUND 179.4: SONIA IS OMNI. Owner 12-16-2026 11:53 ET: "I TOLD YOUI THAT SONIA IN THE LISTS IS OMNI, ASKED YOU TO
-- REPLACE MANY TIMES." The wholesale competition list filed under the vendor "Sonia" is Omni's list.
--
-- Live before (Lead, 12-16 16:55Z): vendor ad4d9abd-81e5-4bd3-9cfc-21a70d605b9c named "Sonia" / short_name "SONIA" holds the ONLY
-- list (12e08824-10de-44e3-8948-3f849e330251, 2026-11-23, is_current) and already points at the Omni company 713473aa; vendor
-- 88c94a78-8475-4cfc-8a17-d46c5b6c9635 "Omni (wholesale competition)" / "OMNI" holds zero lists — the empty twin.
--
-- Fold into ONE vendor, nothing deleted:
--   1. every row of any table that points at the twin is moved to the kept vendor (a table whose move is refused — a unique key
--      the kept vendor already holds, an append-only trigger — stays on the twin, and is counted);
--   2. the twin is ARCHIVED (archived_at), never deleted; its id stays in this file and in the PR so it can be put back;
--   3. the kept vendor (the one with the list) takes the Omni name and short_name OMNI.
-- Shipped with the code that names the Laredo store "Omni" (market-price.ts LAREDO_STORES, market-price.loader.ts LAREDO_NAMES,
-- desk.testers LAREDO_FOR_ENGINE, all-reports, reports export) — one change: the deploy runs this migration before the new code.
-- The customers named Sonia (contact_companies / people) are not touched. Idempotent. CC-1 HH=00, claim #30928.
-- Guard: scripts/verify-no-sonia-vendor.mjs.
DO $$
DECLARE
  kept constant uuid := 'ad4d9abd-81e5-4bd3-9cfc-21a70d605b9c';
  twin constant uuid := '88c94a78-8475-4cfc-8a17-d46c5b6c9635';
  omni_name constant text := 'Omni (wholesale competition)';
  fk record; rid tid; moved bigint; total_moved bigint := 0; kept_back int := 0; n int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM perfume.vendors WHERE id = kept) THEN
    RAISE NOTICE 'ROUND 179.4: vendor % not on file (fresh database) — nothing to fold', kept;
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM perfume.vendors WHERE id = twin) THEN
    -- 1. move every row that points at the twin (each table in its own sub-transaction)
    FOR fk IN
      SELECT c.conrelid::regclass AS tbl, a.attname AS col
        FROM pg_constraint c
        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
       WHERE c.contype = 'f' AND c.confrelid = 'perfume.vendors'::regclass AND array_length(c.conkey, 1) = 1
    LOOP
      BEGIN
        EXECUTE format('UPDATE %s SET %I = $1 WHERE %I = $2', fk.tbl, fk.col, fk.col) USING kept, twin;
        GET DIAGNOSTICS moved = ROW_COUNT;
        total_moved := total_moved + moved;
        IF moved > 0 THEN RAISE NOTICE 'ROUND 179.4: moved % row(s) of %.% from the twin to the kept vendor', moved, fk.tbl, fk.col; END IF;
      EXCEPTION WHEN OTHERS THEN
        -- the table refused the move as a whole: move it one row at a time; a row refused on its own stays on the twin
        moved := 0;
        FOR rid IN EXECUTE format('SELECT ctid FROM %s WHERE %I = $1', fk.tbl, fk.col) USING twin LOOP
          BEGIN
            EXECUTE format('UPDATE %s SET %I = $1 WHERE ctid = $2', fk.tbl, fk.col) USING kept, rid;
            moved := moved + 1;
          EXCEPTION WHEN OTHERS THEN
            kept_back := kept_back + 1;
            RAISE NOTICE 'ROUND 179.4: one %.% row not moved (%) — left on the archived twin', fk.tbl, fk.col, SQLERRM;
          END;
        END LOOP;
        total_moved := total_moved + moved;
        IF moved > 0 THEN RAISE NOTICE 'ROUND 179.4: moved % row(s) of %.% from the twin, one at a time', moved, fk.tbl, fk.col; END IF;
      END;
    END LOOP;
    -- 2. archive the twin (never deleted)
    UPDATE perfume.vendors SET archived_at = coalesce(archived_at, now()), updated_at = now() WHERE id = twin;
  END IF;

  -- 3. the vendor holding the list takes the Omni name (the twin is archived, so the live-name unique index is free)
  UPDATE perfume.vendors SET name = omni_name, short_name = 'OMNI', updated_at = now()
   WHERE id = kept AND (name IS DISTINCT FROM omni_name OR short_name IS DISTINCT FROM 'OMNI');
  GET DIAGNOSTICS n = ROW_COUNT;

  RAISE NOTICE 'ROUND 179.4: kept vendor renamed % (0 = already Omni), rows moved from twin %, rows left on twin %, live vendors named like Sonia %',
    n, total_moved, kept_back,
    (SELECT count(*) FROM perfume.vendors WHERE archived_at IS NULL AND (name ~* '\msonia\M' OR short_name ~* '\msonia\M'));
END $$;
