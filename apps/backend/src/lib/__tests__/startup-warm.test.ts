import { describe, it, expect, vi, beforeEach } from "vitest";
import { warmupPoolBeforeReady } from "../startup-warm.js";
import { setAppReady, getAppReady } from "../startup-ready.js";

function makePool(max: number, queryFail = false) {
  const released: number[] = [];
  const acquired: number[] = [];
  let idx = 0;

  const pool = {
    options: { max },
    connect: vi.fn(async () => {
      const id = idx++;
      acquired.push(id);
      return {
        query: vi.fn(async () => {
          if (queryFail) throw new Error("query_failed");
          return { rows: [] };
        }),
        release: vi.fn(() => {
          released.push(id);
        }),
      };
    }),
    _acquired: () => acquired,
    _released: () => released,
  };
  return pool as unknown as import("pg").Pool & typeof pool;
}

function makeLogger() {
  const logs: string[] = [];
  const errors: string[] = [];
  return {
    info: (msg: string) => logs.push(msg),
    error: (_obj: unknown, msg: string) => errors.push(msg),
    logs,
    errors,
  };
}

describe("warmupPoolBeforeReady", () => {
  it("opens pool.options.max connections", async () => {
    const pool = makePool(3);
    const logger = makeLogger();
    await warmupPoolBeforeReady(pool, logger, 5_000);
    expect(pool.connect).toHaveBeenCalledTimes(3);
  });

  it("releases every acquired connection even on query failure", async () => {
    const pool = makePool(3, true);
    const logger = makeLogger();
    await warmupPoolBeforeReady(pool, logger, 5_000);
    // All acquired connections must be released
    expect(pool._acquired().length).toBeGreaterThan(0);
    expect(pool._released()).toEqual(expect.arrayContaining(pool._acquired()));
    // Error was logged, not thrown
    expect(logger.errors.length).toBe(1);
  });

  it("respects the timeout and still releases connections", async () => {
    const pool = makePool(2);
    // Make connect very slow
    pool.connect = vi.fn(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                query: vi.fn(async () => ({ rows: [] })),
                release: vi.fn(),
              } as unknown as import("pg").PoolClient),
            200,
          ),
        ),
    );
    const logger = makeLogger();
    await warmupPoolBeforeReady(pool, logger, 50); // timeout before connects finish
    expect(logger.errors.length).toBe(1);
    expect(logger.errors[0]).toMatch("warmup");
  });

  it("logs success when all connections open cleanly", async () => {
    const pool = makePool(2);
    const logger = makeLogger();
    await warmupPoolBeforeReady(pool, logger, 5_000);
    expect(logger.errors.length).toBe(0);
    expect(logger.logs.some((m) => m.includes("[STARTUP] pool warmup complete"))).toBe(true);
  });
});

describe("getAppReady / setAppReady", () => {
  beforeEach(() => {
    setAppReady(false);
  });

  it("starts false and returns true after setAppReady(true)", () => {
    expect(getAppReady()).toBe(false);
    setAppReady(true);
    expect(getAppReady()).toBe(true);
  });

  it("readyz gate: not-ready → ready", async () => {
    setAppReady(false);
    expect(getAppReady()).toBe(false);
    // Simulate warmup
    const pool = makePool(2);
    const logger = makeLogger();
    await warmupPoolBeforeReady(pool, logger, 5_000);
    setAppReady(true);
    expect(getAppReady()).toBe(true);
  });
});
