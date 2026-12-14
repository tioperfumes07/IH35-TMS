/**
 * 12-14-2026: with the limiter's Redis unreachable, every sign-in was answered 429 "rate limited" — for everyone. The limit must
 * hold from memory instead: the first tries pass, the limit still trips, and it trips per REAL caller, not per proxy.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyReply, FastifyRequest } from "fastify";

type Sent = { code: number; body: unknown; headers: Record<string, string> };
function fakeReply(): FastifyReply & { sent: Sent } {
  const sent: Sent = { code: 200, body: null, headers: {} };
  const r = { sent, header(k: string, v: string) { sent.headers[k] = v; return r; }, code(c: number) { sent.code = c; return r; }, send(b: unknown) { sent.body = b; return r; } };
  return r as unknown as FastifyReply & { sent: Sent };
}
const req = (caller: string, proxy = "10.27.14.154") => ({ ip: proxy, headers: { "cf-connecting-ip": caller } }) as unknown as FastifyRequest;

describe("login limiter with Redis unreachable", () => {
  let mod: typeof import("./rate-limit.js");
  const before = process.env.REDIS_URL;
  beforeAll(async () => {
    process.env.REDIS_URL = "redis://127.0.0.1:6399"; // nothing listens here
    mod = await import("./rate-limit.js");
  });
  afterAll(() => { mod.getRateLimiterRedis()?.disconnect(); if (before === undefined) delete process.env.REDIS_URL; else process.env.REDIS_URL = before; });

  it("lets a sign-in through, still stops the 6th try, and counts each real caller on its own", async () => {
    for (let i = 0; i < 5; i++) {
      const reply = fakeReply();
      expect(await mod.enforceOfficePasswordLoginLimits(req("203.0.113.7"), reply, `user${i}@example.test`)).toBe(true);
      expect(reply.sent.code).toBe(200);
    }
    const sixth = fakeReply();
    expect(await mod.enforceOfficePasswordLoginLimits(req("203.0.113.7"), sixth, "user9@example.test")).toBe(false);
    expect(sixth.sent.code).toBe(429);
    expect(Number(sixth.sent.headers["Retry-After"])).toBeGreaterThan(60); // a real block, not the 1 second of a failed limiter
    // Another caller behind the SAME proxy address is not blocked with them.
    const other = fakeReply();
    expect(await mod.enforceOfficePasswordLoginLimits(req("198.51.100.9"), other, "other@example.test")).toBe(true);
  }, 30_000);

  it("a limiter failure is not a reached limit", () => {
    expect(mod.isLimitReached(new Error("Stream isn't writeable and enableOfflineQueue options is false"))).toBe(false);
    expect(mod.isLimitReached({ msBeforeNext: 1200, remainingPoints: 0 })).toBe(true);
  });
});
