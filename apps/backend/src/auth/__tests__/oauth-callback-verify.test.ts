/**
 * The OAuth callback check (LEAD 2026-11-30): the state cookie holds the WHOLE packed state sent to Google; the callback is
 * accepted only when the echoed state is byte-identical to it, and returnTo / purpose come from that verified cookie value —
 * never from the query string. Proves the login route now stores the packed state, and a full callback round trip.
 */
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ORIGINAL_ENV = { ...process.env };
const pack = (o: Record<string, unknown>) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");

describe("verifyOAuthCallback", () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV, DATABASE_URL: "postgres://x:x@localhost:5432/x", DATABASE_DIRECT_URL: "postgres://x:x@localhost:5432/x",
      CORS_ALLOWED_ORIGINS: "https://app.ih35dispatch.com,https://ih35-tms-web.onrender.com", FRONTEND_BASE_URL: "https://ih35-tms-web.onrender.com" };
    vi.resetModules();
  });
  afterEach(() => { process.env = { ...ORIGINAL_ENV }; });

  it("accepts only a state byte-identical to the cookie, and reads returnTo + purpose from the verified cookie", async () => {
    const { verifyOAuthCallback } = await import("../routes.js");
    const stored = pack({ state: "s1", returnTo: "https://app.ih35dispatch.com", purpose: "perfume_mail" });
    const ok = verifyOAuthCallback({ code: "c", state: stored }, { ih35_oauth_state: stored, ih35_oauth_verifier: "v" });
    expect(ok).toEqual({ code: "c", codeVerifier: "v", returnTo: "https://app.ih35dispatch.com", purpose: "perfume_mail" });
    const signIn = pack({ state: "s2", returnTo: "https://app.ih35dispatch.com" });
    expect(verifyOAuthCallback({ code: "c", state: signIn }, { ih35_oauth_state: signIn, ih35_oauth_verifier: "v" }).purpose).toBeNull();
  });

  it("refuses a query state whose random part matches but whose purpose / returnTo were changed (was accepted before)", async () => {
    const { verifyOAuthCallback, OAuthCallbackRefused } = await import("../routes.js");
    const stored = pack({ state: "s1", returnTo: "https://app.ih35dispatch.com" });
    for (const tampered of [
      pack({ state: "s1", returnTo: "https://app.ih35dispatch.com", purpose: "perfume_mail" }),
      pack({ state: "s1", returnTo: "https://ih35-tms-web.onrender.com" }),
    ]) {
      expect(() => verifyOAuthCallback({ code: "c", state: tampered }, { ih35_oauth_state: stored, ih35_oauth_verifier: "v" })).toThrow(OAuthCallbackRefused);
    }
  });

  it("refuses a missing code, state, cookie or verifier, a non-string value, and an unreadable state", async () => {
    const { verifyOAuthCallback, OAuthCallbackRefused } = await import("../routes.js");
    const s = pack({ state: "s1", returnTo: "https://app.ih35dispatch.com" });
    const cases: Array<[Record<string, unknown>, Record<string, string | undefined>]> = [
      [{ state: s }, { ih35_oauth_state: s, ih35_oauth_verifier: "v" }],
      [{ code: "c" }, { ih35_oauth_state: s, ih35_oauth_verifier: "v" }],
      [{ code: "c", state: s }, { ih35_oauth_verifier: "v" }],
      [{ code: "c", state: s }, { ih35_oauth_state: s }],
      [{ code: ["c"], state: s }, { ih35_oauth_state: s, ih35_oauth_verifier: "v" }],
      [{ code: "c", state: "not-json" }, { ih35_oauth_state: "not-json", ih35_oauth_verifier: "v" }],
    ];
    for (const [q, c] of cases) expect(() => verifyOAuthCallback(q, c)).toThrow(OAuthCallbackRefused);
  });

  it("an unlisted returnTo in the verified state still falls back to the frontend base (open-redirect guard kept)", async () => {
    const { verifyOAuthCallback } = await import("../routes.js");
    const s = pack({ state: "s1", returnTo: "https://evil.example" });
    expect(verifyOAuthCallback({ code: "c", state: s }, { ih35_oauth_state: s, ih35_oauth_verifier: "v" }).returnTo).toBe("https://ih35-tms-web.onrender.com");
  });

  it("login stores the WHOLE packed state in the HttpOnly cookie; the callback with a mismatched state answers 400 and exchanges nothing", async () => {
    const validate = vi.fn();
    vi.doMock("../lucia.js", () => ({ getGoogleOAuthClient: () => ({
      createAuthorizationURL: async (state: string) => new URL(`https://accounts.google.com/o/oauth2/v2/auth?state=${state}`),
      validateAuthorizationCode: validate,
    }) }));
    const { registerAuthRoutes } = await import("../routes.js");
    const app = Fastify({ logger: false });
    await app.register(cookie);
    await registerAuthRoutes(app);
    await app.ready();
    const login = await app.inject({ method: "GET", url: "/api/v1/auth/google/login?returnTo=https://app.ih35dispatch.com" });
    expect(login.statusCode).toBe(302);
    const sentState = new URL(String(login.headers.location)).searchParams.get("state");
    const stateCookie = login.cookies.find((c) => c.name === "ih35_oauth_state");
    expect(stateCookie?.value).toBe(sentState);
    expect(stateCookie?.httpOnly).toBe(true);
    const bad = await app.inject({ method: "GET", url: `/api/v1/auth/google/callback?code=c&state=${pack({ state: "other", returnTo: "x" })}`,
      cookies: { ih35_oauth_state: stateCookie!.value, ih35_oauth_verifier: "v" } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({ error: "invalid_oauth_state" });
    expect(validate).not.toHaveBeenCalled();
    await app.close();
  });
});
