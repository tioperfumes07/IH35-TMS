/**
 * L.78 Gate 3 — nightly perfume UPC integrity snapshot worker.
 * Runs at 02:00 CT each night; upserts one row into perfume.integrity_snapshots.
 */
import type { FastifyInstance } from "fastify";
import { runAndPersistIntegritySnapshot } from "../perfume/integrity-snapshot.service.js";

const WORKER_NAME = "perfume.integrity_snapshot_daily";

let cronTimer: NodeJS.Timeout | undefined;

function msUntilNext2amCT(): number {
  const now = new Date();
  const utcHour = (2 + 6) % 24;
  const next = new Date(now);
  next.setUTCHours(utcHour, 0, 0, 0);
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next.getTime() - now.getTime();
}

async function runSnapshot(app: FastifyInstance) {
  try {
    const snap = await runAndPersistIntegritySnapshot();
    const bells = (snap.verified_to_wrong_check > 0 ? 1 : 0) + (snap.multi_product_upc > 0 ? 1 : 0);
    app.log.info(
      { run_date: snap.run_date, upc_verified: snap.upc_verified, wrong_check: snap.wrong_check,
        twin: snap.twin, not_linked: snap.not_linked, bells },
      `[${WORKER_NAME}] snapshot complete`,
    );
    if (snap.verified_to_wrong_check > 0) {
      app.log.warn({ count: snap.verified_to_wrong_check }, `[${WORKER_NAME}] BELL: verified→wrong_check regression`);
    }
    if (snap.multi_product_upc > 0) {
      app.log.warn({ count: snap.multi_product_upc }, `[${WORKER_NAME}] BELL: items holding UPCs of different products`);
    }
  } catch (err) {
    app.log.error({ err }, `[${WORKER_NAME}] snapshot failed`);
  }
}

export function initializePerfumeIntegritySnapshotWorker(app: FastifyInstance) {
  const scheduleNext = () => {
    const ms = process.env.NODE_ENV === "test" ? 0 : msUntilNext2amCT();
    app.log.info({ nextRunMs: ms }, `[${WORKER_NAME}] scheduled`);
    cronTimer = setTimeout(async () => {
      await runSnapshot(app);
      scheduleNext();
    }, ms);
  };

  if (process.env.NODE_ENV !== "test") scheduleNext();
  app.log.info(`[${WORKER_NAME}] initialized`);

  return () => {
    if (cronTimer) {
      clearTimeout(cronTimer);
      cronTimer = undefined;
    }
  };
}
