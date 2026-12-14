import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Redis } from "ioredis";
import { RateLimiterMemory, RateLimiterRedis, RateLimiterRes } from "rate-limiter-flexible";
import * as Sentry from "@sentry/node";
import { withLuciaBypass } from "../auth/db.js";
import { resolveClientIp, type IpResolvable } from "../config/client-ip.js";

let sharedRedis: Redis | null = null;

export function getRateLimiterRedis(): Redis | null {
  const url = process.env.REDIS_URL?.trim();
  if (!url) return null;
  if (!sharedRedis) {
    sharedRedis = new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
    // An unhandled "error" event of the client would end the process; the limiters below fall back to memory instead.
    sharedRedis.on("error", () => undefined);
  }
  return sharedRedis;
}

function hashKey(parts: string[]): string {
  return crypto.createHash("sha256").update(parts.join("|"), "utf8").digest("hex");
}

/**
 * The REAL caller (CF-Connecting-IP), the same key the per-route limits use. `req.ip` here is Render's internal proxy
 * (10.x): keyed on it, every caller in the world shared a handful of buckets (audit rows 12-14-2026, three 10.x keys).
 */
function clientIp(req: FastifyRequest): string {
  return resolveClientIp(req as unknown as IpResolvable);
}

async function auditRateLimitExceeded(payload: Record<string, unknown>) {
  try {
    await withLuciaBypass(async (client) => {
      await client.query(`SELECT audit.append_event($1, $2, $3::jsonb, NULL::uuid, $4)`, [
        "identity.rate_limit_exceeded",
        "warning",
        JSON.stringify(payload),
        "P6-T11194-rate-limit",
      ]);
    });
  } catch {
    // non-fatal
  }
}

function isSentryConfigured() {
  return Boolean(process.env.SENTRY_DSN?.trim());
}

async function send429(reply: FastifyReply, retrySeconds: number, payload: Record<string, unknown>) {
  reply.header("Retry-After", String(Math.max(1, retrySeconds)));
  if (isSentryConfigured()) {
    Sentry.captureMessage("identity.rate_limit_exceeded", {
      level: "warning",
      tags: { subsystem: "rate-limit" },
      extra: payload,
    });
  }
  await auditRateLimitExceeded(payload);
  return reply.code(429).send({ error: "rate_limited" });
}

function buildLimiter(args: { keyPrefix: string; points: number; durationSec: number; blockDurationSec?: number }) {
  const redis = getRateLimiterRedis();
  if (!redis) return null;
  const limits = { keyPrefix: args.keyPrefix, points: args.points, duration: args.durationSec, blockDuration: args.blockDurationSec ?? 0 };
  // When Redis cannot be reached the SAME limit is held in this instance's memory. Never "no limit", and never "everyone is
  // refused": before this, any Redis error was answered 429 and nobody could sign in (12-14-2026).
  return new RateLimiterRedis({ storeClient: redis, ...limits, insuranceLimiter: new RateLimiterMemory(limits) });
}

/** A limit that was reached, as opposed to a limiter that failed. Only the first is "rate limited". */
export function isLimitReached(error: unknown): error is RateLimiterRes {
  return error instanceof RateLimiterRes || (typeof error === "object" && error !== null && typeof (error as { msBeforeNext?: unknown }).msBeforeNext === "number");
}

let memoLoginIp: RateLimiterRedis | null | undefined;
let memoOtpPhoneStart: RateLimiterRedis | null | undefined;
let memoOtpEmailStart: RateLimiterRedis | null | undefined;
let memoPasswordResetEmail: RateLimiterRedis | null | undefined;
let memoPasswordResetRequestByEmail: RateLimiterRedis | null | undefined;
let memoOtpVerify: RateLimiterRedis | null | undefined;
let memoDriverPhoneVerify: RateLimiterRedis | null | undefined;
let memoOfficePasswordLoginByEmail: RateLimiterRedis | null | undefined;

function loginIpLimiter(): RateLimiterRedis | null {
  if (memoLoginIp !== undefined) return memoLoginIp;
  memoLoginIp = buildLimiter({ keyPrefix: "rl_auth_login_ip", points: 5, durationSec: 15 * 60, blockDurationSec: 60 * 60 });
  return memoLoginIp;
}

function otpPhoneStartLimiter(): RateLimiterRedis | null {
  if (memoOtpPhoneStart !== undefined) return memoOtpPhoneStart;
  memoOtpPhoneStart = buildLimiter({ keyPrefix: "rl_auth_otp_phone_start", points: 3, durationSec: 5 * 60 });
  return memoOtpPhoneStart;
}

function otpEmailStartLimiter(): RateLimiterRedis | null {
  if (memoOtpEmailStart !== undefined) return memoOtpEmailStart;
  memoOtpEmailStart = buildLimiter({ keyPrefix: "rl_auth_otp_email_start", points: 3, durationSec: 5 * 60 });
  return memoOtpEmailStart;
}

function passwordResetEmailLimiter(): RateLimiterRedis | null {
  if (memoPasswordResetEmail !== undefined) return memoPasswordResetEmail;
  memoPasswordResetEmail = buildLimiter({ keyPrefix: "rl_auth_password_reset_email", points: 3, durationSec: 60 * 60 });
  return memoPasswordResetEmail;
}

function passwordResetRequestByEmailLimiter(): RateLimiterRedis | null {
  if (memoPasswordResetRequestByEmail !== undefined) return memoPasswordResetRequestByEmail;
  memoPasswordResetRequestByEmail = buildLimiter({
    keyPrefix: "rl_office_password_reset_request_email",
    points: 1,
    durationSec: 5 * 60,
  });
  return memoPasswordResetRequestByEmail;
}

function otpVerifyLimiter(): RateLimiterRedis | null {
  if (memoOtpVerify !== undefined) return memoOtpVerify;
  memoOtpVerify = buildLimiter({ keyPrefix: "rl_auth_otp_verify_code", points: 5, durationSec: 10 * 60 });
  return memoOtpVerify;
}

function driverPhoneVerifyLimiter(): RateLimiterRedis | null {
  if (memoDriverPhoneVerify !== undefined) return memoDriverPhoneVerify;
  memoDriverPhoneVerify =
    buildLimiter({
      keyPrefix: "rl_driver_phone_login",
      points: 5,
      durationSec: 15 * 60,
      blockDurationSec: 60 * 60,
    }) ?? null;
  return memoDriverPhoneVerify;
}

function officePasswordLoginByEmailLimiter(): RateLimiterRedis | null {
  if (memoOfficePasswordLoginByEmail !== undefined) return memoOfficePasswordLoginByEmail;
  memoOfficePasswordLoginByEmail = buildLimiter({
    keyPrefix: "rl_office_password_login_email",
    points: 5,
    durationSec: 15 * 60,
    blockDurationSec: 60 * 60,
  });
  return memoOfficePasswordLoginByEmail;
}

async function consumeOr429(
  reply: FastifyReply,
  limiter: RateLimiterRedis | null,
  key: string,
  auditPayload: Record<string, unknown>
): Promise<boolean> {
  if (!limiter) return true;
  try {
    await limiter.consume(key);
    return true;
  } catch (error) {
    if (!isLimitReached(error)) {
      // The limiter itself failed (store and memory fallback both). That is an outage, not the caller's doing: say so, and
      // refuse — an auth route never runs unlimited.
      if (isSentryConfigured()) Sentry.captureException(error, { tags: { subsystem: "rate-limit" }, extra: auditPayload });
      void reply.header("Retry-After", "30").code(503).send({ error: "rate_limiter_unavailable" });
      return false;
    }
    const secs = Math.ceil((error.msBeforeNext ?? 1000) / 1000);
    await send429(reply, secs, auditPayload);
    return false;
  }
}

/** Maps legacy/spec endpoints to implemented OTP routes (IH35 uses email/* + phone/*). */
export async function enforceAuthEmailStartLimits(
  req: FastifyRequest,
  reply: FastifyReply,
  email: string
): Promise<boolean> {
  const ip = clientIp(req);
  const okOtp = await consumeOr429(reply, otpEmailStartLimiter(), email.toLowerCase(), {
    route_key: "auth.email.start≈auth/otp/request",
    limiter: "otp_email_start",
    email,
    ip,
  });
  if (!okOtp) return false;

  const okReset = await consumeOr429(reply, passwordResetEmailLimiter(), email.toLowerCase(), {
    route_key: "auth.email.start≈auth/password-reset",
    limiter: "password_reset_email",
    email,
    ip,
  });
  return okReset;
}

export async function enforceAuthEmailVerifyLimits(
  req: FastifyRequest,
  reply: FastifyReply,
  email: string,
  code: string
): Promise<boolean> {
  const ip = clientIp(req);
  const okIp = await consumeOr429(reply, loginIpLimiter(), ip, {
    route_key: "auth.email.verify≈auth/login",
    limiter: "login_ip",
    ip,
  });
  if (!okIp) return false;

  const codeKey = hashKey(["email", email.toLowerCase(), code]);
  return consumeOr429(reply, otpVerifyLimiter(), codeKey, {
    route_key: "auth.email.verify≈auth/otp/verify",
    limiter: "otp_verify_code",
    email,
    ip,
  });
}

export async function enforceAuthPhoneStartLimits(
  req: FastifyRequest,
  reply: FastifyReply,
  phone: string
): Promise<boolean> {
  const ip = clientIp(req);
  return consumeOr429(reply, otpPhoneStartLimiter(), phone, {
    route_key: "auth.phone.start≈auth/otp/request",
    limiter: "otp_phone_start",
    phone,
    ip,
  });
}

export async function enforceAuthPhoneVerifyLimits(
  req: FastifyRequest,
  reply: FastifyReply,
  phone: string,
  code: string
): Promise<boolean> {
  const ip = clientIp(req);

  const okIp = await consumeOr429(reply, loginIpLimiter(), ip, {
    route_key: "auth.phone.verify≈auth/login",
    limiter: "login_ip",
    ip,
  });
  if (!okIp) return false;

  const okDriver = await consumeOr429(reply, driverPhoneVerifyLimiter(), phone, {
    route_key: "auth.phone.verify≈driver/login",
    limiter: "driver_phone_login",
    phone,
    ip,
  });
  if (!okDriver) return false;

  const codeKey = hashKey(["phone", phone, code]);
  return consumeOr429(reply, otpVerifyLimiter(), codeKey, {
    route_key: "auth.phone.verify≈auth/otp/verify",
    limiter: "otp_verify_code",
    phone,
    ip,
  });
}

export async function enforceOfficePasswordResetRequestLimits(
  req: FastifyRequest,
  reply: FastifyReply,
  email: string
): Promise<boolean> {
  const ip = clientIp(req);
  const okIp = await consumeOr429(reply, loginIpLimiter(), ip, {
    route_key: "identity/password-reset/request",
    limiter: "login_ip",
    email,
    ip,
  });
  if (!okIp) return false;
  return consumeOr429(reply, passwordResetRequestByEmailLimiter(), email.toLowerCase(), {
    route_key: "identity/password-reset/request",
    limiter: "password_reset_request_email_5m",
    email,
    ip,
  });
}

export async function enforceOfficePasswordLoginIpLimits(req: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  const ip = clientIp(req);
  return consumeOr429(reply, loginIpLimiter(), ip, {
    route_key: "auth/office/email-login",
    limiter: "login_ip",
    ip,
  });
}

export async function enforceOfficePasswordLoginLimits(
  req: FastifyRequest,
  reply: FastifyReply,
  email: string
): Promise<boolean> {
  const ip = clientIp(req);
  const okIp = await consumeOr429(reply, loginIpLimiter(), ip, {
    route_key: "auth/office/email-login",
    limiter: "login_ip",
    ip,
  });
  if (!okIp) return false;
  return consumeOr429(reply, officePasswordLoginByEmailLimiter(), email.toLowerCase(), {
    route_key: "auth/office/email-login",
    limiter: "office_password_login_email",
    email,
    ip,
  });
}
