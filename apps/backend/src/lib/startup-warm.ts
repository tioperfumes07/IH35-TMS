import type pg from "pg";

interface WarmLogger {
  info: (msg: string) => void;
  error: (obj: { err?: unknown }, msg: string) => void;
}

/**
 * Pre-open all pool slots (SET ROLE done by the connect handler on each) and
 * touch the hot perfume tables so plan-cache is populated before Render starts
 * routing real traffic. Called BEFORE setAppReady(true) so healthz/readyz stays
 * 503 until the pool is ready. The 15 s hard cap ensures a slow DB never stalls
 * the deploy indefinitely.
 */
export async function warmupPoolBeforeReady(
  pool: pg.Pool,
  logger: WarmLogger,
  timeoutMs = 15_000,
): Promise<void> {
  const max = (pool as unknown as { options?: { max?: number } }).options?.max ?? 5;
  const t0 = Date.now();
  const conns: pg.PoolClient[] = [];

  const hotReads = [
    "SELECT 1 FROM perfume.price_list_rows LIMIT 0",
    "SELECT 1 FROM perfume.items LIMIT 0",
    "SELECT 1 FROM perfume.price_lists LIMIT 0",
    "SELECT 1 FROM perfume.vendors LIMIT 0",
  ];

  async function run() {
    for (let i = 0; i < max; i++) {
      conns.push(await pool.connect());
    }
    for (let i = 0; i < hotReads.length && i < conns.length; i++) {
      await conns[i].query(hotReads[i]);
    }
  }

  try {
    await Promise.race([
      run(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("warmup_timeout")), timeoutMs),
      ),
    ]);
    logger.info(
      `[STARTUP] pool warmup complete: ${max} conns opened, ${hotReads.length} plan-cache reads in ${Date.now() - t0}ms`,
    );
  } catch (err) {
    logger.error({ err }, "[STARTUP] pool warmup failed or timed out — proceeding with cold pool");
  } finally {
    for (const c of conns) {
      try {
        c.release();
      } catch {
        // ignore release errors
      }
    }
  }
}
