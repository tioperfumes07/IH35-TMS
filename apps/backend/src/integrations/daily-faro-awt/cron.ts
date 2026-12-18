/**
 * Daily Faro + Always Track pull. Same clock as Relay fuel ingest: 07:00 America/Chicago.
 * Registered from the server bootstrap next to initializeRelayFuelIngestCron. Any operator
 * runs the same function through POST /api/v1/integrations/faro-awt-daily/run.
 */
import cron from "node-cron";
import type { FastifyInstance } from "fastify";
import { withLuciaBypass } from "../../auth/db.js";
import { JOB_LEASE_SECONDS, recordBackgroundJobDisabled, recordBackgroundJobRun, withJobLease } from "../../lib/background-jobs.js";
import { FARO_AWT_DAILY_PULL_JOB_NAME, runFaroAwtDailyPull, type FaroAwtDailyPullResult } from "./run.js";

export const FARO_AWT_DAILY_PULL_CRON = "0 7 * * *";
export const FARO_AWT_DAILY_PULL_TIMEZONE = "America/Chicago";
export const FARO_AWT_DAILY_SYNC_KIND = "faro_awt_daily_pull";

let initialized = false;

function sourceError(result: FaroAwtDailyPullResult): string | null {
  const parts = [result.faro, result.alwaystrack]
    .filter((s) => s.status === "login_missing" || s.status === "pull_failed")
    .map((s) => `${s.source}: ${s.status}${s.missing?.length ? ` missing ${s.missing.join(",")}` : ""}`);
  return parts.length ? parts.join("; ") : null;
}

export async function recordFaroAwtDailyPull(result: FaroAwtDailyPullResult): Promise<void> {
  const error = sourceError(result);
  const rows = [result.faro, result.alwaystrack].reduce((n, s) => n + (s.wrote ? s.wrote.posted : 0), 0);
  const payload = {
    day: result.day,
    faro: { status: result.faro.status, missing: result.faro.missing ?? [], wrote: result.faro.wrote },
    alwaystrack: { status: result.alwaystrack.status, missing: result.alwaystrack.missing ?? [], wrote: result.alwaystrack.wrote },
  };
  await withLuciaBypass(async (client) => {
    await client.query(
      `INSERT INTO integrations.integration_sync_log
         (operating_company_id, integration, sync_kind, finished_at, success, rows_added, error_message, payload)
       VALUES ($1::uuid, 'faro_awt', $2, now(), $3, $4, $5, $6::jsonb)`,
      [result.operating_company_id, FARO_AWT_DAILY_SYNC_KIND, error === null, rows, error, JSON.stringify(payload)],
    );
  });
  await recordBackgroundJobRun(FARO_AWT_DAILY_PULL_JOB_NAME, error === null, error);
}

export async function runFaroAwtDailyPullTick(app?: Pick<FastifyInstance, "log">): Promise<FaroAwtDailyPullResult> {
  const result = await runFaroAwtDailyPull();
  try {
    await recordFaroAwtDailyPull(result);
  } catch (err) {
    app?.log.error({ err }, "[FARO_AWT_DAILY_PULL] sync-log write failed");
  }
  const error = sourceError(result);
  if (error) app?.log.warn({ day: result.day, error }, "[FARO_AWT_DAILY_PULL] source stopped before a money write");
  else app?.log.info({ day: result.day, faro: result.faro.wrote, alwaystrack: result.alwaystrack.wrote }, "[FARO_AWT_DAILY_PULL] run complete");
  return result;
}

export function initializeFaroAwtDailyPullCron(app: FastifyInstance): void {
  if (initialized) return;
  initialized = true;
  if ((process.env.FARO_AWT_DAILY_PULL_CRON_ENABLED ?? "true").trim() === "false") {
    void recordBackgroundJobDisabled(FARO_AWT_DAILY_PULL_JOB_NAME);
    app.log.info("Faro / Always Track daily pull cron disabled via FARO_AWT_DAILY_PULL_CRON_ENABLED=false");
    return;
  }
  cron.schedule(
    FARO_AWT_DAILY_PULL_CRON,
    async () => {
      const lease = await withJobLease(FARO_AWT_DAILY_PULL_JOB_NAME, JOB_LEASE_SECONDS, () => runFaroAwtDailyPullTick(app));
      if (lease === "skipped") app.log.info("[FARO_AWT_DAILY_PULL] lease held by another instance");
    },
    { maxRandomDelay: 20000, timezone: FARO_AWT_DAILY_PULL_TIMEZONE },
  );
  app.log.info("Faro / Always Track daily pull cron scheduled (daily 07:00 America/Chicago)");
}
